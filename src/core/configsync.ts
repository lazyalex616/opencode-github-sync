import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gitBlobId } from "./compare.js";
import { rejectLink } from "./fsx.js";
import { git } from "./git.js";
import { parseJsonc } from "./jsonc.js";
import { type Rules, effectiveRules, isIncluded, listIncluded } from "./manifest.js";
import {
  effectiveTextFromRepo,
  loadOverrides,
  repoTextFromEffective,
  sameConfigData,
  withData,
} from "./overrides.js";
import type { Roots } from "./paths.js";
import { saveToRecovery } from "./recovery.js";
import { appliedProjection } from "./repo.js";
import { type Reporter, silentReporter } from "./reporter.js";
import {
  type Restrictions,
  previousRestrictions,
  projectKeys,
  projectLocalKeys,
  restrictions,
  valueAt,
} from "./scopes.js";
import { POLICY_FILE, type Settings } from "./settings.js";
import { skillTree, unchangedSkill } from "./skill-tree.js";
import { cliJsonForRepo } from "./stage.js";
import { mergeStructured } from "./structured.js";

/**
 * Move the listed config files between `~/.config/opencode` and the working
 * copy (4.0, #14).
 *
 * The live folder is never a git worktree any more. Before git runs, the
 * listed files are copied in (`configStageIn`); after git has brought in
 * other machines' work, the result is copied out (`configStageOut`). Files
 * the manifest does not list are never read from or written to the live
 * folder, and are left exactly as they are in the working copy, so a file
 * another machine shares on purpose is not deleted by one that ignores it.
 *
 * Two forms of the same file exist. The live folder holds the effective
 * form: the OpenCode config with this machine's overrides merged in, and
 * `cli.json` with this machine's plugin paths. The working copy holds the
 * shared form. Comparisons are always made in the shared form, by git blob
 * id after CRLF->LF, so line endings never count as a change.
 *
 * Writing out only replaces a live file nobody touched since it was read:
 * the content it had when this run copied it in (`Baseline`), or when
 * nothing was copied in, the version last written out (the stage-out mark).
 * A file edited in between is left alone and wins on the next push.
 */

const CONFIG_FILES = new Set(["opencode.json", "opencode.jsonc"]);

export interface ConfigSyncContext {
  roots: Roots;
  repoRoot: string;
  settings: Settings;
  reporter?: Reporter;
  sending?: Restrictions;
  dryRun?: boolean;
}

/** Blob id of each live file as this run read it; `null` = it was absent. */
export type Baseline = Map<string, string | null>;

export type StageInMode = "normal" | "mirror";
export type StageOutMode = "normal" | "lagging" | "force" | "adopt";

export interface StageOutOptions {
  mode: StageOutMode;
  /** From `configStageIn` in the same run (mode `normal`). */
  baseline?: Baseline;
  /** The last commit written out (mode `lagging`, and deletions in `normal`). */
  mark?: string;
  /** Recovery label for `force` and `adopt`. */
  label?: string;
}

export interface ConfigSyncResult {
  written: string[];
  deleted: string[];
  kept: string[];
  recovery?: string;
}

interface Forms {
  scope: Restrictions;
  overrides: Record<string, any>;
  head: (rel: string) => string | undefined;
}

function rulesFor(ctx: ConfigSyncContext): Rules {
  return effectiveRules(ctx.repoRoot, ctx.settings, ctx.sending);
}

function skipDirs(ctx: ConfigSyncContext): string[] {
  return ctx.settings.guard?.skipDirs ?? [];
}

function read(root: string, rel: string): Buffer | null {
  const file = path.join(root, rel);
  if (!path.resolve(file).startsWith(`${path.resolve(root)}${path.sep}`))
    throw new Error("Invalid relative config path");
  let dir = root;
  rejectLink(root, "source");
  for (const segment of rel.split("/")) {
    dir = path.join(dir, segment);
    rejectLink(dir, "source");
  }
  try {
    return fs.readFileSync(file);
  } catch (err: any) {
    if (err.code !== "ENOENT") throw err;
    return null;
  }
}

function blob(buf: Buffer | null): string | null {
  return buf === null ? null : gitBlobId(buf);
}

function showAt(repoRoot: string, ref: string, rel: string): Buffer | null {
  const id = git(["rev-parse", "--verify", "--quiet", `${ref}:${rel}`], { cwd: repoRoot });
  if (!id.ok || !id.stdout) return null;
  try {
    return Buffer.from(
      execFileSync("git", ["cat-file", "blob", id.stdout], {
        cwd: repoRoot,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        maxBuffer: 256 * 1024 * 1024,
      }),
    );
  } catch {
    return null;
  }
}

function formsFor(ctx: ConfigSyncContext): Forms {
  const overrides = loadOverrides(ctx.roots.config);
  const cache = new Map<string, string | undefined>();
  return {
    scope: ctx.sending ?? restrictions(ctx.repoRoot, ctx.settings),
    overrides,
    head: (rel) => {
      if (!cache.has(rel)) {
        const shown = git(["show", `HEAD:${rel}`], { cwd: ctx.repoRoot, raw: true });
        cache.set(rel, shown.ok ? shown.stdout : undefined);
      }
      return cache.get(rel);
    },
  };
}

function hasOverrides(forms: Forms): boolean {
  return Object.keys(forms.overrides).length > 0;
}

/** The shared form of a live file. */
function sharedForm(rel: string, local: Buffer, forms: Forms, current: Buffer | null): Buffer {
  const keys = forms.scope.keys.get(rel);
  if (keys) {
    // A normal pull may have put a stashed local edit back into the checkout
    // after a policy narrowed. Only the committed value is a shared baseline.
    const previous = forms.head(rel) ?? current?.toString("utf8");
    const text =
      repoTextFromEffective(local.toString("utf8"), forms.overrides, previous) ??
      local.toString("utf8");
    const projected = projectKeys(text, keys, previous);
    // An excluded peer must not reformat the hidden registration, lose its
    // comments or upload private annotations inside its own replacement.
    if (previous && keys.some((key) => valueAt(parseJsonc(previous), key) !== undefined)) {
      return Buffer.from(withData(previous, parseJsonc(previous), parseJsonc(projected)));
    }
    return Buffer.from(projected);
  }
  if (CONFIG_FILES.has(rel) && hasOverrides(forms)) {
    const previous = forms.head(rel) ?? current?.toString("utf8");
    const text = repoTextFromEffective(local.toString("utf8"), forms.overrides, previous);
    if (text !== undefined) return Buffer.from(text);
  }
  if (rel === "cli.json") {
    const text = cliJsonForRepo(local.toString("utf8"));
    if (text !== undefined) return Buffer.from(text);
  }
  return local;
}

/** The live form of a shared file. */
function liveForm(rel: string, shared: Buffer, forms: Forms): Buffer {
  if (CONFIG_FILES.has(rel) && hasOverrides(forms)) {
    const text = effectiveTextFromRepo(shared.toString("utf8"), forms.overrides);
    if (text !== undefined) return Buffer.from(text);
  }
  return shared;
}

/** Whether a live file and a shared file hold the same thing. */
function inSync(rel: string, local: Buffer | null, shared: Buffer | null, forms: Forms): boolean {
  if (local === null || shared === null) return local === shared;
  const mine = sharedForm(rel, local, forms, shared);
  if (blob(mine) === blob(shared)) return true;
  if (
    forms.scope.keys.has(rel) ||
    (CONFIG_FILES.has(rel) && hasOverrides(forms)) ||
    rel === "cli.json"
  ) {
    return sameConfigData(mine.toString("utf8"), shared.toString("utf8"));
  }
  return false;
}

function writeFile(file: string, content: Buffer, atomic: boolean, expected?: Buffer | null): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!atomic) {
    fs.writeFileSync(file, content);
    return;
  }
  // OpenCode may be reading the file right now: write aside, then swap.
  const tmp = `${file}.opencode-sync-${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, content, { flag: "wx", mode: 0o600 });
  try {
    rejectLink(file, "target");
    if (
      expected !== undefined &&
      (expected === null ? fs.existsSync(file) : !fs.readFileSync(file).equals(expected))
    )
      throw new Error("Config changed during atomic replacement");
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/** Remove a file, then any folders it leaves empty, up to `root`. */
function removeFile(root: string, rel: string): void {
  fs.rmSync(path.join(root, rel), { force: true });
  let dir = path.dirname(path.join(root, rel));
  const top = path.resolve(root);
  while (path.resolve(dir).startsWith(top) && path.resolve(dir) !== top) {
    try {
      if (fs.readdirSync(dir).length > 0) break;
      fs.rmdirSync(dir);
    } catch {
      break;
    }
    dir = path.dirname(dir);
  }
}

function treeFiles(repoRoot: string, ref: string | undefined): Set<string> | undefined {
  if (!ref) return undefined;
  const listed = git(["ls-tree", "-r", "-z", "--name-only", ref], { cwd: repoRoot });
  if (!listed.ok) return undefined;
  return new Set(listed.stdout.split("\0").filter(Boolean));
}

/**
 * Copy the listed live files into the working copy, in their shared form.
 *
 * A listed file missing from the live folder is deleted from the working copy
 * only when it was written out before (it is in `mark`), which is what a local
 * deletion looks like, or in `mirror` mode (a forced push, or a first link
 * where this machine wins). Without a mark nothing is deleted.
 */
export function configStageIn(
  ctx: ConfigSyncContext,
  mode: StageInMode = "normal",
  mark?: string,
): ConfigSyncResult & { baseline: Baseline } {
  const rules = rulesFor(ctx);
  const forms = formsFor(ctx);
  const reporter = ctx.reporter ?? silentReporter;
  const baseline: Baseline = new Map();
  const result = { written: [] as string[], deleted: [] as string[], kept: [] as string[] };

  const local = listIncluded(ctx.roots.config, rules, skipDirs(ctx));
  const localSet = new Set(local);
  for (const rel of local) {
    let buf = read(ctx.roots.config, rel);
    if (buf === null) throw new Error(`Config disappeared during scan: ${rel}`);
    if (rel === "cli.json" && ctx.settings.compatibility?.v2Only && mode !== "mirror") {
      const prior = forms.head(rel);
      if (prior) {
        const data = parseJsonc(buf.toString("utf8"));
        const dropped = Object.keys(parseJsonc(prior)).filter((k) => !Object.hasOwn(data, k));
        if (dropped.length > 1) {
          const restored = Buffer.from(
            projectKeys(
              buf.toString("utf8"),
              dropped.map((k) => [k]),
              prior,
            ),
          );
          if (!ctx.dryRun) {
            const file = path.join(ctx.roots.config, rel);
            const saved = saveToRecovery(
              ctx.roots,
              "cli-regression",
              [{ source: file, rel }],
              new Date(),
              ctx.settings.compatibility.recovery,
            );
            if (!saved || !read(ctx.roots.config, rel)?.equals(buf))
              throw new Error("cli.json changed during repair");
            writeFile(file, restored, true, buf);
          }
          buf = restored;
          reporter.warn(`Protected ${dropped.length} missing top-level settings in cli.json`);
        }
      }
    }
    baseline.set(rel, blob(buf));
    const target = path.join(ctx.repoRoot, rel);
    const current = read(ctx.repoRoot, rel);
    if (inSync(rel, buf, current, forms)) continue;
    writeFile(target, sharedForm(rel, buf, forms, current), false);
    result.written.push(rel);
  }

  let marked: Set<string> | undefined;
  for (const rel of listIncluded(ctx.repoRoot, rules, skipDirs(ctx))) {
    if (localSet.has(rel)) continue;
    if (read(ctx.roots.config, rel) !== null) throw new Error(`Config changed during scan: ${rel}`);
    baseline.set(rel, null);
    if (forms.scope.keys.has(rel)) {
      // A missing local file cannot delete another group's settings.
      result.kept.push(rel);
      continue;
    }
    if (mode !== "mirror") {
      marked ??= treeFiles(ctx.repoRoot, mark) ?? new Set();
      if (!marked.has(rel)) {
        result.kept.push(rel);
        continue;
      }
    }
    removeFile(ctx.repoRoot, rel);
    result.deleted.push(rel);
  }

  if (result.written.length + result.deleted.length > 0) {
    reporter.detail(
      `Config: ${result.written.length} changed, ${result.deleted.length} removed on this machine`,
    );
  }
  return { ...result, baseline };
}

/**
 * Write the working copy's listed files out to the live folder.
 *
 *   normal   after git integrated other machines' work in this run: a live
 *            file is replaced or removed only if it still has the content
 *            `configStageIn` read; a file that did not exist then is created.
 *   lagging  an earlier run stopped between integrating and writing out:
 *            only files that changed since `mark`, and only where the live
 *            file still equals its `mark` version.
 *   force    a forced pull: the live folder's listed files become exact
 *            copies; everything replaced or removed is saved to recovery.
 *   adopt    a first link that takes the repository's side: listed files
 *            are written, replaced ones saved to recovery, nothing removed.
 */
export function configStageOut(ctx: ConfigSyncContext, options: StageOutOptions): ConfigSyncResult {
  const rules = rulesFor(ctx);
  const forms = formsFor(ctx);
  const reporter = ctx.reporter ?? silentReporter;
  const { mode } = options;

  let candidates = new Set([
    ...listIncluded(ctx.repoRoot, rules, skipDirs(ctx)),
    ...listIncluded(ctx.roots.config, rules, skipDirs(ctx)),
  ]);
  if (mode === "lagging") {
    if (!options.mark) return { written: [], deleted: [], kept: [] };
    const diff = git(["diff", "--name-only", "-z", options.mark, "HEAD"], { cwd: ctx.repoRoot });
    if (!diff.ok) throw new Error("Cannot compare with last applied commit");
    const changed = new Set(diff.stdout.split("\0").filter(Boolean));
    if (!changed.has(POLICY_FILE)) {
      candidates = new Set([...candidates].filter((rel) => changed.has(rel)));
    }
  }

  const plan: { rel: string; content: Buffer | null; local: Buffer | null }[] = [];
  const kept: string[] = [];
  const retired = new Set<string>();
  const proof = appliedProjection(ctx.repoRoot, options.mark);
  const previous = previousRestrictions(ctx.repoRoot, ctx.settings, options.mark);
  const previousRules =
    proof && previous
      ? effectiveRules(
          ctx.repoRoot,
          { ...ctx.settings, manifest: proof.manifest },
          previous,
          proof.shared,
        )
      : undefined;
  // Config-bundled skills are hidden by manifest rules; explicitly consider
  // previously managed files for withdrawal, never the rest of the directory.
  if (previous && proof?.named && previousRules && options.mark && forms.scope.skills.size) {
    const hashes = skillTree(ctx.repoRoot, options.mark, false);
    const checked = new Map<string, boolean>();
    for (const rel of hashes.keys()) {
      const name = /^skills?\/([^/]+)\//.exec(rel)?.[1];
      if (
        !name ||
        !forms.scope.skills.has(name) ||
        forms.scope.keepSkills.has(name) ||
        previous.skills.has(name)
      )
        continue;
      if (!isIncluded(previousRules, rel, proof.skipDirs)) continue;
      const prefix = rel.split("/").slice(0, 2).join("/");
      if (!checked.has(prefix))
        checked.set(prefix, unchangedSkill(ctx.roots.config, prefix, hashes));
      if (!checked.get(prefix)) continue;
      const local = read(ctx.roots.config, rel);
      if (!local || blob(local) !== hashes.get(rel))
        throw new Error("Bundled skill changed during withdrawal");
      plan.push({ rel, local, content: null });
      retired.add(rel);
    }
  }
  for (const rel of [...candidates].sort()) {
    const local = read(ctx.roots.config, rel);
    const shared = read(ctx.repoRoot, rel);
    const oldKeys = previous?.keys.get(rel);
    const scoped = forms.scope.keys.has(rel) || !!oldKeys;
    if (!scoped && inSync(rel, local, shared, forms)) continue;
    const bundled = /^skills?\/([^/]+)\//.exec(rel)?.[1];
    if (bundled && previous?.skills.has(bundled) && local)
      throw new Error(`Local change conflicts with joining skill: ${bundled}`);
    if (shared === null && mode === "adopt") continue;

    let allowed = mode === "force" || mode === "adopt";
    let mergeBase: string | undefined;
    if (mode === "normal") {
      const seen = options.baseline?.get(rel);
      allowed = options.baseline?.has(rel) ? seen === blob(local) : local === null;
    } else if (mode === "lagging") {
      const before = showAt(ctx.repoRoot, options.mark as string, rel);
      allowed =
        previousRules && !isIncluded(previousRules, rel, proof?.skipDirs)
          ? !local
          : inSync(
              rel,
              local,
              before,
              previous
                ? { ...forms, scope: previous, head: () => before?.toString("utf8") }
                : forms,
            );
      // A sibling may have been edited after Git received a policy-only
      // change but before write-out. Preserve it while still delivering the
      // newly visible keys. Otherwise the next push would delete those keys.
      if (!allowed && scoped && previous && before && local && shared) {
        mergeBase = projectLocalKeys(
          rel,
          liveForm(rel, before, forms).toString("utf8"),
          local.toString("utf8"),
          previous,
        );
        allowed = true;
      }
    }
    if (!allowed) {
      if (scoped && !isDeepStrictEqual(oldKeys, forms.scope.keys.get(rel)))
        throw new Error(`Config changed during scope transition: ${rel}`);
      kept.push(rel);
      continue;
    }
    let content = shared === null ? null : liveForm(rel, shared, forms);
    if (scoped) {
      const prior =
        options.mark && local
          ? showAt(ctx.repoRoot, options.mark, rel)?.toString("utf8")
          : undefined;
      const mine = local?.toString("utf8");
      const owned =
        proof?.named &&
        proof.config &&
        previousRules &&
        isIncluded(previousRules, rel, proof.skipDirs)
          ? previous
          : undefined;
      const incoming = content?.toString("utf8") ?? "{}";
      if (mine && oldKeys) {
        for (const key of oldKeys) {
          if (forms.scope.keys.get(rel)?.some((k) => isDeepStrictEqual(k, key))) continue;
          const value = valueAt(parseJsonc(mine), key);
          if (
            value !== undefined &&
            !isDeepStrictEqual(value, valueAt(parseJsonc(incoming), key))
          ) {
            throw new Error(`Local change conflicts with joining ${rel}: ${JSON.stringify(key)}`);
          }
        }
      }
      let projected = projectLocalKeys(rel, incoming, mine, forms.scope, owned, prior);
      if (mergeBase && mine) projected = mergeStructured(rel, mergeBase, mine, projected);
      if (mine && sameConfigData(mine, projected)) continue;
      if (
        mine &&
        !sameConfigData(mine, projectLocalKeys(rel, mine, mine, forms.scope, owned, prior))
      )
        retired.add(rel);
      content = content || !sameConfigData(projected, "{}") ? Buffer.from(projected) : null;
    }
    plan.push({ rel, content, local });
  }

  let recovery: string | undefined;
  const recoverAll = mode === "force" || mode === "adopt" || ctx.settings.compatibility?.recovery;
  if ((recoverAll || retired.size) && plan.some((p) => p.local !== null)) {
    recovery = saveToRecovery(
      ctx.roots,
      options.label ?? (retired.size ? "scope-withdrawal" : mode),
      plan
        .filter((p) => p.local !== null && (recoverAll || retired.has(p.rel)))
        .map((p) => ({ source: path.join(ctx.roots.config, p.rel), rel: p.rel })),
      new Date(),
      ctx.settings.compatibility?.recovery,
    );
    if (recovery) reporter.detail(`Saved the replaced config files to ${recovery}`);
  }

  const written: string[] = [];
  const deleted: string[] = [];
  for (const { rel, content, local } of plan) {
    const latest = read(ctx.roots.config, rel);
    if (local === null ? latest !== null : !latest?.equals(local)) {
      if (retired.has(rel) || previous?.keys.has(rel))
        throw new Error(`Config changed during scope projection: ${rel}`);
      kept.push(rel);
      continue;
    }
    if (content === null) {
      removeFile(ctx.roots.config, rel);
      deleted.push(rel);
    } else {
      writeFile(path.join(ctx.roots.config, rel), content, true, local);
      written.push(rel);
    }
  }
  for (const rel of kept) reporter.detail(`Kept the local edit of ${rel}; it is shared next push`);
  return { written, deleted, kept, recovery };
}

/** Listed live files whose content differs from the working copy. */
export function pendingConfigChanges(ctx: ConfigSyncContext): string[] {
  const rules = rulesFor(ctx);
  const forms = formsFor(ctx);
  const all = new Set([
    ...listIncluded(ctx.repoRoot, rules, skipDirs(ctx)),
    ...listIncluded(ctx.roots.config, rules, skipDirs(ctx)),
  ]);
  return [...all]
    .filter((rel) => !inSync(rel, read(ctx.roots.config, rel), read(ctx.repoRoot, rel), forms))
    .sort();
}
