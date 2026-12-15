import fs from "node:fs";
import path from "node:path";
import { ensureFile, writeIfDiffers } from "./fsx.js";
import { type GitResult, git, isGitRepo, toGitError } from "./git.js";
import { hostAlias } from "./host.js";
import { checkIncomingLayout, hasLegacyWriter, layoutError } from "./layout.js";
import { MACHINE_STATE_DIRS, MACHINE_STATE_FILES, retainedTuiFiles } from "./local-state.js";
import { sharedManifestLines } from "./manifest.js";
import { AGENTS_DIR, DATA_DIR, SESSIONS_DIR, STATE_DIR } from "./paths.js";
import { OVERRIDES_FILE, POLICY_FILE, SETTINGS_FILE, type Settings } from "./settings.js";

/**
 * Files the sync repository must never track.
 *
 * Three categories:
 *   - local-only settings (`opencode-sync*.jsonc`)
 *   - the SQLite database and its journals, which are gigabytes and are
 *     represented instead by the shards in `_sessions/`
 *   - caches, logs and OS junk
 */
export const DEFAULT_GITIGNORE = `# opencode-github-sync — machine-local, never committed
${SETTINGS_FILE}
${OVERRIDES_FILE}
.opencode-sync.lock

# Runtime / generated
node_modules/
bun.lock
logs/
**/__pycache__/
*.pyc

# Session storage lives in ${SESSIONS_DIR}/ as portable shards.
# The raw database is far too large for git and cannot be merged.
${DATA_DIR}/opencode.db
${DATA_DIR}/opencode.db-shm
${DATA_DIR}/opencode.db-wal
${DATA_DIR}/db-meta.json
${DATA_DIR}/bin/
${DATA_DIR}/log/
${DATA_DIR}/tool-output/
${DATA_DIR}/snapshot/
${DATA_DIR}/storage/session
${DATA_DIR}/storage/session_diff

# Machine-local UI state, service records, pasted media and maintenance
/service.json
${[...MACHINE_STATE_FILES].map((name) => `${STATE_DIR}/**/${name}`).join("\n")}
${[...MACHINE_STATE_DIRS].map((name) => `${STATE_DIR}/**/${name}/`).join("\n")}
${STATE_DIR}/**/*.lock
${STATE_DIR}/latest/tui/

# Empty directories recreated by OpenCode at runtime
plugin/

# OS files
.DS_Store
Thumbs.db
desktop.ini
`;

export const DEFAULT_GITATTRIBUTES = `# Store and check out everything with LF.
# "text=auto" alone would rewrite files to CRLF on Windows, which silently
# breaks shell scripts shipped inside skills and makes every cross-platform
# pull look like a whole-file change.
* text=auto eol=lf

# Session shards are gzipped JSON — binary, and never line-merged
${SESSIONS_DIR}/*.json.gz binary

# Skill notes grow by appended sections on several machines at once. Keep both
# sides instead of stopping the sync on a conflict; JSON and JSONC still stop.
${AGENTS_DIR}/**/references/**/*.md merge=union
${AGENTS_DIR}/**/lessons-learned.md merge=union
`;

/**
 * Files an older version could have committed that must never be tracked:
 * machine secrets and per-machine histories. They are dropped from the index
 * (never from disk) on every push, so upgrading cleans existing repositories.
 */
export const UNTRACKED_MACHINE_FILES = [
  "service.json",
  `${STATE_DIR}/service.json`,
  `${STATE_DIR}/locks`,
  `${STATE_DIR}/pty`,
  `${STATE_DIR}/latest/tui`,
  `${STATE_DIR}/prompt-history.jsonl`,
  `${STATE_DIR}/frecency.jsonl`,
];

/** Same, for machine files that need a pattern rather than a fixed path (#13). */
export const UNTRACKED_MACHINE_GLOBS = [
  ...[...MACHINE_STATE_FILES].map((name) => `${STATE_DIR}/**/${name}`),
  ...[...MACHINE_STATE_DIRS]
    .filter((name) => name !== ".git")
    .map((name) => `${STATE_DIR}/**/${name}/**`),
  `${STATE_DIR}/**/*.lock`,
];

/** Remove machine files from the index if a previous version committed them. */
export function untrackMachineFiles(
  root: string,
  preserveHistory = false,
  settings?: Settings,
): void {
  // During adoption, leave any pre-existing excluded blob exactly at HEAD.
  // Untracking a legacy peer's bytes is itself a repository-wide deletion.
  const action =
    preserveHistory && headCommit(root)
      ? ["reset", "-q", "HEAD"]
      : ["rm", "-r", "-q", "--cached", "--ignore-unmatch"];
  const retained = preserveHistory ? [...retainedTuiFiles(root, settings)] : [];
  const result = git(
    [
      ...action,
      "--",
      ...UNTRACKED_MACHINE_FILES.map((p) => `:(top,literal)${p}`),
      ...UNTRACKED_MACHINE_GLOBS.map((p) => `:(top,glob)${p}`),
      ...retained.map((name) => `:(top,exclude,literal)${STATE_DIR}/latest/tui/${name}`),
    ],
    { cwd: root },
  );
  if (!result.ok) throw toGitError("Exclude local runtime files", result);
}

/**
 * Paths that exist inside the worktree but must stay out of every commit.
 *
 * These are runtime artefacts of the machine, not configuration. They are
 * excluded from `add`, from stashing and from `clean`, so a sync can never
 * delete a user's local database or tool output.
 */
export const LOCAL_RUNTIME_PATHS = [
  `${DATA_DIR}/opencode.db`,
  `${DATA_DIR}/opencode.db-shm`,
  `${DATA_DIR}/opencode.db-wal`,
  `${DATA_DIR}/db-meta.json`,
  `${DATA_DIR}/storage/session`,
  `${DATA_DIR}/storage/session_diff`,
  `${DATA_DIR}/tool-output`,
  `${DATA_DIR}/snapshot`,
];

export function isLocalRuntimePath(candidate: string): boolean {
  const normalized = String(candidate ?? "").replace(/\\/g, "/");
  return LOCAL_RUNTIME_PATHS.some((prefix) => {
    const clean = prefix.replace(/\/$/, "");
    return normalized === clean || normalized.startsWith(`${clean}/`);
  });
}

export function excludePathspecs(): string[] {
  return LOCAL_RUNTIME_PATHS.map((p) => `:(exclude)${p}`);
}

/** Unstage runtime paths in a single git call — subprocesses are slow on Windows. */
export function unstageLocalRuntimePaths(root: string): void {
  git(["reset", "-q", "HEAD", "--", ...LOCAL_RUNTIME_PATHS], { cwd: root });
}

export interface EnsureRepoOptions {
  root: string;
  preserveMetadata?: boolean;
  agreedHead?: string;
  remote: string;
  branch: string;
  /**
   * How an existing remote history is adopted by a directory that is not yet
   * a repository. `remote` (default) checks the remote files out over the
   * local ones; `local` keeps every local file and only moves the branch, so
   * the next commit records this machine's state on top of the remote.
   */
  adopt?: "remote" | "local";
  /** Called before `remote` adoption overwrites the worktree. */
  beforeAdopt?: (root: string, ref: string) => void;
}

export type RepoState = "ready" | "adopted" | "fresh";

/** Configure identity and metadata files. Safe to call repeatedly. */
export function ensureGitIdentity(root: string): void {
  const name = git(["config", "user.name"], { cwd: root });
  if (!name.ok || !name.stdout) {
    git(["config", "user.name", "OpenCode Sync"], { cwd: root });
  }
  const email = git(["config", "user.email"], { cwd: root });
  if (!email.ok || !email.stdout) {
    git(["config", "user.email", "sync@opencode.local"], { cwd: root });
  }
}

export function writeRepoMetadata(root: string): void {
  writeIfDiffers(path.join(root, ".gitignore"), DEFAULT_GITIGNORE);
  writeIfDiffers(path.join(root, ".gitattributes"), DEFAULT_GITATTRIBUTES);
}

/**
 * Make `root` a git worktree pointing at `remote`.
 *
 * Returns `adopted` when the remote already had commits (they become the local
 * state) and `fresh` when the remote exists but is empty.
 */
export function initRepo(options: EnsureRepoOptions): RepoState {
  const { root, remote, branch } = options;

  if (!options.preserveMetadata) {
    ensureFile(path.join(root, ".gitignore"), DEFAULT_GITIGNORE);
    ensureFile(path.join(root, ".gitattributes"), DEFAULT_GITATTRIBUTES);
  }

  const init = git(["init", "-b", branch], { cwd: root });
  if (!init.ok) throw toGitError("Initialize sync checkout", init);
  const existingRemote = git(["remote", "get-url", "origin"], { cwd: root });
  if (existingRemote.ok) {
    if (existingRemote.stdout !== remote) {
      git(["remote", "set-url", "origin", remote], { cwd: root });
    }
  } else {
    git(["remote", "add", "origin", remote], { cwd: root });
  }
  ensureGitIdentity(root);

  const fetched = git(["fetch", "origin", branch], { cwd: root });
  if (fetched.ok && git(["rev-parse", `origin/${branch}`], { cwd: root }).ok) {
    checkIncomingLayout(root, `origin/${branch}`, options.agreedHead);
    if (options.adopt === "local") {
      git(["reset", "-q", `origin/${branch}`], { cwd: root });
    } else {
      options.beforeAdopt?.(root, `origin/${branch}`);
      const reset = git(["reset", "--hard", `origin/${branch}`], { cwd: root });
      if (!reset.ok) throw toGitError("Initial checkout", reset);
    }
    git(["branch", `--set-upstream-to=origin/${branch}`, branch], { cwd: root });
    return "adopted";
  }

  if (!fetched.ok && !isMissingBranch(fetched)) throw toGitError("Initial fetch", fetched);
  return "fresh";
}

function isMissingBranch(result: GitResult): boolean {
  return /couldn't find remote ref|remote branch .* not found/i.test(
    `${result.stderr}\n${result.stdout}`,
  );
}

export function ensureRepo(options: EnsureRepoOptions): RepoState {
  if (!options.agreedHead && hasLegacyWriter(options.root)) throw new Error(layoutError);
  if (!isGitRepo(options.root)) {
    if (fs.existsSync(path.join(options.root, ".git")))
      throw new Error("Cannot verify sync checkout");
    return initRepo(options);
  }
  if (options.agreedHead) checkIncomingLayout(options.root, "HEAD", options.agreedHead);
  const branch = git(["symbolic-ref", "--short", "HEAD"], { cwd: options.root });
  if (!branch.ok || branch.stdout !== options.branch)
    throw new Error("Configured branch does not match the sync checkout");
  ensureGitIdentity(options.root);
  const remote = git(["remote", "get-url", "origin"], { cwd: options.root });
  if (!remote.ok) {
    git(["remote", "add", "origin", options.remote], { cwd: options.root });
  } else if (remote.stdout !== options.remote) {
    // A changed destination must get a separate checkout and a fresh baseline;
    // a previous clone's deletion evidence is invalid against the new remote.
    throw new Error("Configured remote does not match the linked sync checkout");
  }
  return "ready";
}

/** Fail fast when the remote is unreachable, distinguishing auth from network. */
export function assertRemoteReachable(
  root: string,
  branch: string,
  operation: string,
  allowMissingBranch = false,
): string | undefined {
  const result = git(["ls-remote", "--exit-code", "origin", `refs/heads/${branch}`], { cwd: root });
  if (result.ok) {
    const [id, ref] = result.stdout.split(/\s+/);
    if (id && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id) && ref === `refs/heads/${branch}`)
      return id;
    throw new Error(`${operation}: invalid remote branch response`);
  }
  if (allowMissingBranch && result.code === 2) return undefined;
  throw toGitError(operation, result);
}

/**
 * Verify the commit really landed on the remote.
 *
 * `git push` can exit zero against a misconfigured proxy or a stale credential
 * helper without the remote actually moving, so success is confirmed by reading
 * the remote head back.
 */
export function assertPushLanded(root: string, branch: string, operation: string): void {
  const local = git(["rev-parse", "HEAD"], { cwd: root });
  const remote = git(["ls-remote", "origin", `refs/heads/${branch}`], { cwd: root });
  if (!remote.ok) throw toGitError(operation, remote);
  if (!local.ok) throw toGitError(operation, local);
  const remoteHead = remote.stdout.split(/\s+/)[0] ?? "";
  if (remoteHead === local.stdout) return;
  throw new Error(
    `${operation} reported success but the remote did not move.\n` +
      `  local:  ${local.stdout}\n  remote: ${remoteHead || "(empty)"}`,
  );
}

export const REPO_DIRS = { DATA_DIR, STATE_DIR, AGENTS_DIR, SESSIONS_DIR };

/**
 * The commit whose content was last written out to the machine's real
 * directories (`~/.agents/skills`, state, data, extra paths).
 *
 * A push that rebases onto other machines' work moves HEAD past what is on
 * disk. If that gap goes unnoticed, the next push stages the stale local tree
 * and mirrors its "missing" files as deletions. Recording the last written-out
 * commit makes the gap detectable. It lives in `.git/info/` because that is
 * per-clone, never tracked, and survives `reset --hard`.
 */
export function stageOutMarkPath(root: string): string {
  return path.join(root, ".git", "info", "opencode-sync-stage-out");
}

export function headCommit(root: string): string | undefined {
  const head = git(["rev-parse", "--verify", "HEAD"], { cwd: root });
  return head.ok && head.stdout ? head.stdout : undefined;
}

export function readStageOutMark(root: string): string | undefined {
  let hash: string;
  try {
    hash = fs.readFileSync(stageOutMarkPath(root), "utf8").trim();
  } catch (err: any) {
    if (err.code === "ENOENT") return undefined;
    throw err;
  }
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) throw new Error("Invalid last applied commit");
  return hash;
}

// A commit alone cannot prove that this clone ever applied a disabled tree,
// or that it still belongs to the same machine. Keep evidence local to Git.
interface Projection {
  head: string;
  machine: string;
  named: boolean;
  skills: boolean;
  config: boolean;
  policy: boolean;
  manifest: string[];
  shared: string[];
  skipDirs: string[];
}

export function appliedProjection(root: string, mark?: string): Projection | undefined {
  if (!mark) return;
  try {
    const data = JSON.parse(fs.readFileSync(`${stageOutMarkPath(root)}.json`, "utf8"));
    if (
      data?.head === mark &&
      typeof data.machine === "string" &&
      typeof data.named === "boolean" &&
      Array.isArray(data.shared) &&
      typeof data.policy === "boolean" &&
      typeof data.skills === "boolean" &&
      typeof data.config === "boolean" &&
      Array.isArray(data.manifest) &&
      Array.isArray(data.skipDirs)
    )
      return data;
  } catch {
    /* Older or interrupted checkpoint: do not infer permission to delete. */
  }
}

/**
 * When the real directories last matched the repository, in epoch ms; 0 when
 * unknown. Any untracked file newer than this is a local edit.
 */
export function readStageOutMarkTime(root: string): number {
  try {
    return fs.statSync(stageOutMarkPath(root)).mtimeMs;
  } catch {
    return 0;
  }
}

/** Record that the real directories now match HEAD. */
export function writeStageOutMark(root: string, settings?: Settings): void {
  const head = headCommit(root);
  if (!head) throw new Error("Cannot record an unknown HEAD");
  const file = stageOutMarkPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const write = (target: string, text: string) => {
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, target);
  };
  if (settings) {
    const evidence: Projection = {
      head,
      machine: hostAlias(settings.machineAlias),
      named: !!(process.env.OPENCODE_SYNC_HOST_ALIAS || settings.machineAlias),
      skills: settings.includeSkills,
      config: settings.categories.config,
      policy: fs.existsSync(path.join(root, POLICY_FILE)),
      manifest: settings.manifest,
      shared: sharedManifestLines(root),
      skipDirs: settings.guard.skipDirs,
    };
    write(`${file}.json`, JSON.stringify(evidence));
  }
  write(file, `${head}\n`);
}
