import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitBlobId } from "./compare.js";
import {
  copyDirRecursive,
  copyPath,
  ensureDir,
  mirrorFile,
  rejectLink,
  removeNestedGitDirs,
  removeRecursive,
  replaceDirAtomically,
  replaceFileAtomically,
  syncDirIncremental,
  writeIfDiffers,
} from "./fsx.js";
import { git } from "./git.js";
import { parseJsonc } from "./jsonc.js";
import { findConfigFile } from "./overrides.js";
import { AGENTS_DIR, DATA_DIR, type Roots, STATE_DIR, getRoots } from "./paths.js";
import { saveToRecovery } from "./recovery.js";
import { readStageOutMark } from "./repo.js";
import type { Reporter } from "./reporter.js";
import { restrictions } from "./scopes.js";
import type { Settings } from "./settings.js";
import { isLocalOwned, mergeLockSkills, upstreamNames } from "./upstream.js";

/**
 * Move files between their real locations and the sync repository.
 *
 * The repository is a working copy in the tool's own home. Config files are
 * moved by `configsync.ts`, following the manifest. Everything that lives
 * outside the config directory is mirrored into a prefixed folder:
 *
 *   ~/.local/share/opencode  ->  _data/
 *   ~/.local/state/opencode  ->  _state/
 *   ~/.agents/skills         ->  _agents/
 *
 * Staging in (push) is *local-consistent*: a file deleted on this machine is
 * deleted in the repository too. Staging out (pull) is conservative by default
 * and only becomes destructive with `force`, so an interrupted pull cannot wipe
 * a skill directory.
 */

/** Credential-bearing files, only staged when the user opts in. */
const CREDENTIAL_FILES = ["auth.json", "account.json"];
/** Non-credential data files that are always safe to sync. */
const DATA_FILES = ["sync-state.json"];
/**
 * Configuration metadata under the data root. `storage/project` is a directory
 * and `storage/migration` is a one-byte file — `copyPath` resolves which.
 */
const DATA_PATHS = ["storage/project", "storage/migration"];
/**
 * State files that describe this machine, not its configuration: the current
 * UI session, the autosync scheduler's own bookkeeping, and OpenCode 2's
 * background-service record (`service.json` holds its URL, pid and a
 * plaintext password) plus its per-machine prompt and file histories.
 */
export const MACHINE_STATE_FILES = new Set([
  "session.json",
  "opencode-sync-autosync.json",
  "opencode-sync-autosync.json.tmp",
  "service.json",
  "prompt-history.jsonl",
  "frecency.jsonl",
]);
/** State directories that only hold this machine's lock files. */
export const MACHINE_STATE_DIRS = new Set(["locks", "pty"]);

/**
 * Whether a path inside the state folder belongs to this machine only:
 * locks (`locks/` at any depth, any `*.lock`), the background service's
 * per-terminal records (`pty/`), and the TUI's open tabs and highlights
 * (`latest/tui/`), which change on every machine all the time (#13).
 */
export function isMachineStatePath(relPath: string, isDir: boolean): boolean {
  const rel = relPath.replace(/\\/g, "/");
  const name = rel.slice(rel.lastIndexOf("/") + 1);
  if (isDir) return MACHINE_STATE_DIRS.has(name) || rel === "latest/tui";
  return MACHINE_STATE_FILES.has(name) || name.endsWith(".lock") || rel.startsWith("latest/tui/");
}

const SKILL_LOCK = ".skill-lock.json";

export interface StageContext {
  repoRoot: string;
  roots: Roots;
  settings: Settings;
  reporter: Reporter;
  force: boolean;
}

export function createStageContext(
  repoRoot: string,
  settings: Settings,
  reporter: Reporter,
  force: boolean,
  roots: Roots = getRoots(),
): StageContext {
  return { repoRoot, roots, settings, reporter, force };
}

function dataFilesFor(settings: Settings): string[] {
  return settings.includeCredentials ? [...DATA_FILES, ...CREDENTIAL_FILES] : DATA_FILES;
}

function stateCopyOptions(ctx: StageContext) {
  return {
    exclude: isMachineStatePath,
    tolerant: true,
    onSkip: (target: string, error: Error) =>
      ctx.reporter.detail(`Skipped ${target} this run (${(error as any).code ?? error.message})`),
  };
}

/** Copy everything from the machine into the repository worktree. */
export function stageIn(ctx: StageContext): void {
  const { repoRoot, roots, settings } = ctx;
  const repoData = path.join(repoRoot, DATA_DIR);
  const repoState = path.join(repoRoot, STATE_DIR);
  const repoAgents = path.join(repoRoot, AGENTS_DIR);

  ensureDir(repoData);
  for (const file of dataFilesFor(settings)) {
    mirrorFile(path.join(roots.data, file), path.join(repoData, file));
  }
  // A credential file that was previously synced must disappear from the repo
  // the moment the user turns the option off.
  if (!settings.includeCredentials) {
    for (const file of CREDENTIAL_FILES) removeRecursive(path.join(repoData, file));
  }

  for (const rel of DATA_PATHS) {
    copyPath(path.join(roots.data, rel), path.join(repoData, rel));
  }

  if (settings.includeState) {
    // Mirrored file by file, never as a whole-directory swap: OpenCode keeps
    // files in this folder open, and a locked or vanishing file is skipped
    // for this run rather than failing the sync (#13).
    syncDirIncremental(roots.state, repoState, stateCopyOptions(ctx));
  }

  if (settings.includeSkills) {
    // Downloaded skills are installed by each machine from upstream once
    // `upstreamSkills` is on; the repository neither carries nor deletes them.
    const { upstream, hidden, excluded } = skillFilters(ctx);
    if (excluded.size && !fs.existsSync(roots.agents) && fs.existsSync(repoAgents)) {
      throw new Error("Cannot mirror a missing skills folder over scoped skills");
    }
    rejectLink(repoAgents, "target");
    const removed = new Set(
      fs.existsSync(repoAgents)
        ? fs
            .readdirSync(repoAgents, { withFileTypes: true })
            .filter(
              (entry) =>
                entry.isDirectory() &&
                !excluded.has(entry.name) &&
                !fs.existsSync(path.join(roots.agents, entry.name)),
            )
            .map((entry) => entry.name)
        : [],
    );
    syncDirIncremental(roots.agents, repoAgents, {
      excludeFiles: new Set([".git", SKILL_LOCK]),
      excludeDirs: new Set([".git"]),
      exclude: topLevel(excluded),
    });
    for (const name of upstream) removeRecursive(path.join(repoAgents, name));
    // Nested repositories would be committed as unusable gitlinks. Only the
    // staging copy is cleaned; the real skills directory is never touched.
    removeRecursive(path.join(repoAgents, ".git"));
    removeNestedGitDirs(repoAgents);
    const lock = path.join(repoAgents, SKILL_LOCK);
    protectLock(lock, hidden, () => stageSkillLockIn(ctx, repoAgents, upstream, removed));
  }

  stageExtraPathsIn(ctx);
}

/** An `exclude` callback matching top-level directories by name. */
function topLevel(names: Set<string>) {
  return (rel: string): boolean => !rel.includes("/") && names.has(rel);
}

function skillFilters(ctx: StageContext) {
  const hidden = restrictions(ctx.repoRoot, ctx.settings).skills;
  const upstream = upstreamNames(ctx.roots, ctx.repoRoot, ctx.settings);
  for (const name of hidden) upstream.delete(name);
  return { hidden, upstream, excluded: new Set([...hidden, ...upstream]) };
}

// Lock records have the same directionality as the directories they describe.
function protectLock(file: string, hidden: Set<string>, merge: () => void): void {
  rejectLink(file, "target");
  if (!hidden.size) {
    merge();
    return;
  }
  const before = fs.existsSync(file) ? parseJsonc(fs.readFileSync(file, "utf8")) : {};
  merge();
  const after = readJson(file) ?? {};
  for (const name of hidden) {
    if (before.skills && Object.hasOwn(before.skills, name)) {
      after.skills ??= {};
      after.skills[name] = before.skills[name];
    } else if (after.skills) delete after.skills[name];
  }
  if (after.skills) writeIfDiffers(file, `${JSON.stringify(after, null, 2)}\n`);
}

/**
 * The skills lock file records which skills are installed and which update
 * prompts were dismissed. Merging instead of overwriting means installing a
 * skill on one machine never un-installs one from another. A skill taken over
 * locally (`localOwned`, `sourceType: "local"`) keeps that record whichever
 * side carries it. With upstream skills on, their records stay out of the
 * repository: each machine's own lock describes what it installed.
 */
function stageSkillLockIn(
  ctx: StageContext,
  repoAgents: string,
  upstream: Set<string>,
  removed: Set<string>,
): void {
  const localLock = path.join(path.dirname(ctx.roots.agents), SKILL_LOCK);
  const repoLock = path.join(repoAgents, SKILL_LOCK);

  if (ctx.force || !fs.existsSync(localLock) || !fs.existsSync(repoLock)) {
    mirrorFile(localLock, repoLock);
  } else {
    const merged = mergeSkillLocks(readJson(repoLock), readJson(localLock));
    if (merged) writeIfDiffers(repoLock, `${JSON.stringify(merged, null, 2)}\n`);
    else mirrorFile(localLock, repoLock);
  }
  if ((!upstream.size && !removed.size) || !fs.existsSync(repoLock)) return;
  const lock = readJson(repoLock);
  if (!lock?.skills) return;
  for (const name of Object.keys(lock.skills)) {
    if (removed.has(name) || (upstream.has(name) && !isLocalOwned(lock.skills[name])))
      delete lock.skills[name];
  }
  writeIfDiffers(repoLock, `${JSON.stringify(lock, null, 2)}\n`);
}

function readJson(file: string): Record<string, any> | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function mergeSkillLocks(
  remote: Record<string, any> | undefined,
  local: Record<string, any> | undefined,
): Record<string, any> | undefined {
  if (!remote || !local) return undefined;
  return {
    ...remote,
    ...local,
    skills: mergeLockSkills(local.skills ?? {}, remote.skills ?? {}),
    dismissed: { ...(remote.dismissed ?? {}), ...(local.dismissed ?? {}) },
  };
}

/**
 * OpenCode 2 keeps its interface preferences in `cli.json`. Upgrading from
 * 1.x writes `plugins: ["file:///<home>/.config/opencode/plugins/..."]` into
 * it: absolute paths into this machine's profile that point nowhere on
 * another one. Plugins in that global folder are discovered without the
 * entry, so those entries are dropped from the shared copy; everything else
 * is shared as is. Returns the shared text, or `undefined` when nothing needs
 * to change.
 */
export function cliJsonForRepo(text: string): string | undefined {
  let config: any;
  try {
    config = parseJsonc(text);
  } catch {
    return undefined;
  }
  if (!config || !Array.isArray(config.plugins)) return undefined;
  const local = (spec: unknown): boolean => {
    if (typeof spec !== "string" || !/^file:\/\//i.test(spec)) return false;
    let decoded = spec;
    try {
      decoded = decodeURIComponent(spec);
    } catch {
      // Keep the raw text.
    }
    return /\/\.config\/opencode\/plugins?\//i.test(decoded.replace(/\\/g, "/"));
  };
  const kept = config.plugins.filter((spec: unknown) => !local(spec));
  if (kept.length === config.plugins.length) return undefined;
  if (kept.length > 0) config.plugins = kept;
  else delete config.plugins;
  return `${JSON.stringify(config, null, 2)}\n`;
}

function extraPathEntries(ctx: StageContext): { entry: string; source: string; repo: string }[] {
  const hidden = restrictions(ctx.repoRoot, ctx.settings).extraPaths;
  return ctx.settings.extraPaths
    .filter((entry) => !hidden.has(entry))
    .map((entry) => {
      const source = path.isAbsolute(entry) ? entry : path.join(homeDir(), entry);
      const repo = path.join(ctx.repoRoot, "_extra", sanitizeRelative(entry));
      return { entry, source, repo };
    });
}

function homeDir(): string {
  return process.env.SYNC_HOME || os.homedir();
}

function sanitizeRelative(entry: string): string {
  return entry
    .replace(/^[A-Za-z]:/, "")
    .replace(/[\\/]+/g, "_")
    .replace(/^[._]+/, "");
}

/**
 * Extra paths are shared files such as a CLI's config. A machine that does not
 * have the source is a machine without that tool, not a deletion: removing the
 * repository copy would wipe it for every other machine. The shared copy is
 * left as it is; deleting it is an explicit `git rm` in the sync repository.
 */
function stageExtraPathsIn(ctx: StageContext): void {
  for (const { entry, source, repo } of extraPathEntries(ctx)) {
    if (!fs.existsSync(source)) {
      ctx.reporter.detail(`Skipped extra path ${entry}: not present on this machine`);
      continue;
    }
    if (fs.statSync(source).isDirectory()) syncDirIncremental(source, repo);
    else mirrorFile(source, repo);
  }
}

/** Copy everything from the repository worktree back onto the machine. */
export function stageOut(ctx: StageContext): void {
  const { repoRoot, roots, settings, force } = ctx;
  const repoData = path.join(repoRoot, DATA_DIR);
  const repoState = path.join(repoRoot, STATE_DIR);
  const repoAgents = path.join(repoRoot, AGENTS_DIR);

  if (force) saveReplacedDirs(ctx, repoAgents);

  ensureDir(roots.data);
  for (const file of dataFilesFor(settings)) {
    // `preserveMissing` matters for credentials: a machine that syncs without
    // them must keep its own auth.json rather than have it deleted.
    replaceFileAtomically(path.join(repoData, file), path.join(roots.data, file), {
      preserveMissing: true,
    });
  }

  for (const rel of DATA_PATHS) {
    const source = path.join(repoData, rel);
    if (fs.existsSync(source)) copyPath(source, path.join(roots.data, rel));
  }

  if (settings.includeState && fs.existsSync(repoState)) {
    // The live state folder is owned by a running OpenCode. Files are written
    // one at a time, machine-local paths are never touched, and a locked file
    // is left for the next run instead of failing this one (#13).
    syncDirIncremental(repoState, roots.state, stateCopyOptions(ctx));
  }

  if (settings.includeSkills) {
    const { hidden, excluded } = skillFilters(ctx);
    reconcileRemovedSkills(ctx, repoAgents, excluded, hidden);
    if (fs.existsSync(repoAgents)) {
      if (force && excluded.size === 0) {
        replaceDirAtomically(repoAgents, roots.agents, {
          excludeFiles: new Set([SKILL_LOCK]),
        });
      } else {
        // Upstream skills are neither overwritten nor deleted here: the
        // repository no longer carries them, each machine installs its own.
        syncDirIncremental(repoAgents, roots.agents, {
          excludeFiles: new Set([SKILL_LOCK]),
          exclude: topLevel(excluded),
          deleteExtraneous: force,
        });
      }
      protectLock(path.join(path.dirname(roots.agents), SKILL_LOCK), hidden, () =>
        stageSkillLockOut(ctx, repoAgents, excluded),
      );
    }
  }

  stageExtraPathsOut(ctx);
}

// The last completed write-out is proof of ownership. A repository without
// _agents/ may have deleted its last skill. Never infer deletions from absence
// alone, and never follow a local link or remove a modified file.
function reconcileRemovedSkills(
  ctx: StageContext,
  repo: string,
  excluded: Set<string>,
  hidden: Set<string>,
) {
  const mark = readStageOutMark(ctx.repoRoot);
  if (!mark || !/^[0-9a-f]{40,64}$/.test(mark) || !fs.existsSync(ctx.roots.agents)) return;
  const tree = git(["ls-tree", "-r", "-z", mark, "--", AGENTS_DIR], { cwd: ctx.repoRoot });
  if (!tree.ok) throw new Error("Cannot read previous skills tree");
  const owned = new Map<string, string>();
  for (const entry of tree.stdout.split("\0")) {
    const match = /^100[0-7]{3} blob ([0-9a-f]+)\t_agents\/(.+)$/s.exec(entry);
    if (match) owned.set(match[2] as string, match[1] as string);
  }
  rejectLink(ctx.roots.agents, "target");
  const removed = new Set<string>();
  const plan = [];
  for (const rel of listFiles(ctx.roots.agents)) {
    const key = rel.split(path.sep).join("/");
    const name = key.split("/")[0] as string;
    if (!key.includes("/") || !owned.has(key)) continue;
    if (!hidden.has(name) && (excluded.has(name) || fs.existsSync(path.join(repo, rel)))) continue;
    const source = path.join(ctx.roots.agents, rel);
    if (gitBlobId(fs.readFileSync(source)) !== owned.get(key)) {
      ctx.reporter.detail(`Kept local edit: ${key}`);
      continue;
    }
    plan.push({ source, rel: path.join("skills", rel), name, hash: owned.get(key) });
  }
  if (!plan.length) return;
  const saved = saveToRecovery(ctx.roots, "removed-skills", plan);
  if (!saved) return;
  for (const item of plan) {
    if (
      gitBlobId(fs.readFileSync(path.join(saved, item.rel))) !== item.hash ||
      !sameBytes(item.source, path.join(saved, item.rel))
    )
      continue;
    fs.unlinkSync(item.source);
    let dir = path.dirname(path.resolve(item.source));
    while (dir !== path.resolve(ctx.roots.agents) && dir !== path.dirname(dir)) {
      if (fs.readdirSync(dir).length) break;
      fs.rmdirSync(dir);
      dir = path.dirname(dir);
    }
    if (!fs.existsSync(path.join(ctx.roots.agents, item.name))) removed.add(item.name);
  }
  const file = path.join(path.dirname(ctx.roots.agents), SKILL_LOCK);
  rejectLink(file, "target");
  const lock = readJson(file);
  if (lock?.skills && removed.size) {
    for (const name of removed) delete lock.skills[name];
    writeIfDiffers(file, `${JSON.stringify(lock, null, 2)}\n`);
  }
  ctx.reporter.detail(`Recovered removed skill files in ${saved}`);
}

/**
 * A forced stage-out makes the skills folder and directory extra paths exact
 * copies of the repository. Every local file that is about to disappear or
 * change is copied to the recovery folder first. Nested `.git` folders are
 * not copied: they are clones the `skills` CLI can recreate.
 */
function saveReplacedDirs(ctx: StageContext, repoAgents: string): void {
  const pairs: { local: string; repo: string; label: string }[] = [];
  if (ctx.settings.includeSkills && fs.existsSync(repoAgents)) {
    pairs.push({ local: ctx.roots.agents, repo: repoAgents, label: "skills" });
  }
  for (const { entry, source, repo } of extraPathEntries(ctx)) {
    if (fs.existsSync(repo) && fs.statSync(repo).isDirectory()) {
      pairs.push({ local: source, repo, label: path.join("extra", sanitizeRelative(entry)) });
    }
  }
  const entries: { source: string; rel: string }[] = [];
  for (const { local, repo, label } of pairs) {
    for (const rel of listFiles(local)) {
      if (rel === SKILL_LOCK) continue;
      const incoming = path.join(repo, rel);
      const current = path.join(local, rel);
      if (fs.existsSync(incoming) && sameBytes(current, incoming)) continue;
      entries.push({ source: current, rel: path.join(label, rel) });
    }
  }
  const dir = saveToRecovery(ctx.roots, "force-pull", entries);
  if (dir) ctx.reporter.detail(`Saved the replaced local files to ${dir}`);
}

function listFiles(root: string, rel = ""): string[] {
  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return [];
  }
  return dirents.flatMap((d) => {
    const child = rel ? path.join(rel, d.name) : d.name;
    if (d.isDirectory()) return d.name === ".git" ? [] : listFiles(root, child);
    return d.isFile() ? [child] : [];
  });
}

function sameBytes(a: string, b: string): boolean {
  try {
    const sa = fs.statSync(a);
    const sb = fs.statSync(b);
    if (!sb.isFile() || sa.size !== sb.size) return false;
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

function stageSkillLockOut(ctx: StageContext, repoAgents: string, upstream: Set<string>): void {
  const repoLock = path.join(repoAgents, SKILL_LOCK);
  const localLock = path.join(path.dirname(ctx.roots.agents), SKILL_LOCK);
  if (ctx.force || !fs.existsSync(repoLock) || !fs.existsSync(localLock)) {
    // A forced pull takes the repository's lock, but keeps this machine's
    // records of the upstream skills it has installed: losing them would read
    // as an uninstall on the next run and remove the skill everywhere.
    const kept = Object.fromEntries(
      Object.entries(readJson(localLock)?.skills ?? {}).filter(([name]) => upstream.has(name)),
    );
    replaceFileAtomically(repoLock, localLock, { preserveMissing: true });
    if (Object.keys(kept).length > 0) {
      const lock = readJson(localLock) ?? {};
      lock.skills = { ...kept, ...(lock.skills ?? {}) };
      writeIfDiffers(localLock, `${JSON.stringify(lock, null, 2)}\n`);
    }
    return;
  }
  const merged = mergeSkillLocks(readJson(localLock), readJson(repoLock));
  if (merged) writeIfDiffers(localLock, `${JSON.stringify(merged, null, 2)}\n`);
  else replaceFileAtomically(repoLock, localLock);
}

/**
 * A file entry replaces only that file, atomically. A directory entry copies
 * the shared files over without deleting anything else in it, because the
 * directory usually also holds the tool's own runtime files. Only `force`
 * makes the local directory an exact copy of the repository.
 */
function stageExtraPathsOut(ctx: StageContext): void {
  for (const { source, repo } of extraPathEntries(ctx)) {
    if (!fs.existsSync(repo)) continue;
    if (!fs.statSync(repo).isDirectory()) {
      replaceFileAtomically(repo, source);
    } else if (ctx.force || (fs.existsSync(source) && !fs.statSync(source).isDirectory())) {
      replaceDirAtomically(repo, source);
    } else {
      syncDirIncremental(repo, source, { deleteExtraneous: false });
    }
  }
}

/**
 * Drop cached plugin packages that the config no longer references.
 *
 * Only `package.json` and the stale module directories are touched; OpenCode
 * reinstalls whatever it still needs on the next start. Returns how many
 * packages were removed.
 */
export function prunePluginCache(configRoot: string, cacheRoot: string): number {
  const cachePackage = path.join(cacheRoot, "package.json");
  const configFile = findConfigFile(configRoot);
  if (!fs.existsSync(cachePackage) || !configFile) return 0;

  let config: any;
  try {
    config = parseJsonc(fs.readFileSync(configFile, "utf8"));
  } catch {
    return 0;
  }

  // OpenCode 1.x reads only `plugin`; OpenCode 2 reads `plugins` and still
  // accepts the legacy `plugin` key, loading entries from both. Keep the union.
  const entries: unknown[] = [config?.plugin, config?.plugins].flatMap((list) =>
    Array.isArray(list) ? list : [],
  );
  const enabled = new Set<string>(
    entries.flatMap((entry) => {
      const spec = pluginEntrySpec(entry);
      return spec ? [pluginSpecToName(spec)] : [];
    }),
  );
  const pkg = readJson(cachePackage);
  if (!pkg) return 0;

  const dependencies: Record<string, string> = pkg.dependencies ?? {};
  const stale = Object.keys(dependencies).filter((name) => !enabled.has(name));
  if (stale.length === 0) return 0;

  for (const name of stale) delete dependencies[name];
  pkg.dependencies = dependencies;
  fs.writeFileSync(cachePackage, `${JSON.stringify(pkg, null, 2)}\n`);

  for (const name of stale) {
    removeRecursive(path.join(cacheRoot, "node_modules", ...name.split("/")));
  }
  removeRecursive(path.join(cacheRoot, "package-lock.json"));
  removeRecursive(path.join(cacheRoot, "bun.lock"));

  return stale.length;
}

/**
 * Extract the package specifier from one plugin list entry.
 *
 * Accepts a plain string, a V1 `[spec, options]` tuple and a V2
 * `{ package }` object. V2 removal directives (`"-name"`) and anything
 * unrecognised yield `undefined`.
 */
function pluginEntrySpec(entry: unknown): string | undefined {
  let spec: unknown;
  if (typeof entry === "string") spec = entry;
  else if (Array.isArray(entry)) spec = entry[0];
  else if (entry && typeof entry === "object") spec = (entry as { package?: unknown }).package;
  if (typeof spec !== "string" || spec.length === 0 || spec.startsWith("-")) return undefined;
  return spec;
}

/**
 * Reduce a plugin specifier to its package name.
 *
 * `opencode-foo@1.2.3` -> `opencode-foo`
 * `@scope/opencode-foo@1.2.3` -> `@scope/opencode-foo`
 */
export function pluginSpecToName(spec: string): string {
  if (spec.startsWith("@")) {
    const rest = spec.slice(1);
    const slash = rest.indexOf("/");
    if (slash === -1) return spec;
    const after = rest.slice(slash + 1);
    const at = after.indexOf("@");
    if (at === -1) return spec;
    return `@${rest.slice(0, slash + 1)}${after.slice(0, at)}`;
  }
  const at = spec.indexOf("@");
  return at === -1 ? spec : spec.slice(0, at);
}
