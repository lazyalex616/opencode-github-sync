import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gitBlobId } from "./compare.js";
import { type HandoverEvidence, handoverBlockers } from "./fleet.js";
import { rejectLink } from "./fsx.js";
import { git, parsePorcelainZ } from "./git.js";
import { parseJsonc } from "./jsonc.js";
import { hasLegacyWriter } from "./layout.js";
import { isMachineStatePath, retainedTuiFiles } from "./local-state.js";
import { effectiveRules, isIncluded, isReserved } from "./manifest.js";
import { type Roots, repoDir, toolRoot } from "./paths.js";
import { restrictions } from "./scopes.js";
import { loadSettings } from "./settings.js";

const mirrors = new Set(["_data", "_state", "_agents", "_upstream", "_extra", "_sessions"]);
const metadata = new Set([
  ".gitignore",
  ".gitattributes",
  "opencode-sync.manifest",
  "opencode-sync.policy.jsonc",
]);
const generated = /\/(?:node_modules|venv|\.venv|__pycache__|\.git)\//;
const managedRoots = new Set([
  "scripts",
  "memory",
  "startup-sync.js",
  "startup-sync.mjs",
  "jsconfig.json",
]);

function readGit(cwd: string, args: string[]) {
  // `git status` normally refreshes and writes the index, even when invoked
  // only to count changes. Suppress optional locks and external fsmonitor.
  const r = git(["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
    cwd,
    timeoutMs: 30000,
  });
  if (!r.ok) throw new Error("Cannot inspect source tree without modifying it");
  return r.stdout;
}

function bytes(root: string, rel: string) {
  let file = root;
  rejectLink(root, "source");
  for (const part of rel.split("/")) {
    if (!part || part === ".." || part === "." || part.includes("\\") || part.includes(":"))
      throw new Error("Unclassified tree path");
    file = path.join(file, part);
    rejectLink(file, "source");
  }
  if (!fs.existsSync(file)) return;
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("Unclassified source file");
  return fs.readFileSync(file);
}

function registrations(content: Buffer | undefined): Record<string, unknown> {
  if (!content) return {};
  try {
    const mcp = parseJsonc(content.toString("utf8"))?.mcp ?? {};
    return mcp.servers ?? mcp;
  } catch {
    throw new Error("Cannot classify MCP settings");
  }
}

/** Read-only assessment, never a sync dry-run. No fetch, migration, staging,
 * account access, execution of installed integrations or authorization. */
export function assessLayout(roots: Roots, proof?: HandoverEvidence, source = roots.config) {
  const checkout = repoDir(roots);
  const settings = loadSettings(roots.config);
  const scope = restrictions(checkout, settings);
  const rules = effectiveRules(checkout, settings, scope);
  const worktree = fs.existsSync(path.join(source, ".git"));
  const competing = hasLegacyWriter(source) || fs.existsSync(path.join(toolRoot(roots), ".lock"));
  const index = worktree
    ? readGit(source, ["ls-files", "--stage", "--eol", "-z"]).split("\0").filter(Boolean)
    : [];
  const modified = worktree
    ? parsePorcelainZ(readGit(source, ["status", "--porcelain=v1", "--untracked-files=all", "-z"]))
    : [];
  const unknown = new Set<string>();
  const proposed = new Set<string>();
  const mirrorCounts: Record<string, number> = {};
  const groups = {
    manifest: 0,
    metadata: 0,
    mirrors: 0,
    localOnly: 0,
    unclassified: 0,
    unsupported: 0,
  };
  const shadow = {
    equal: 0,
    sourceOnly: 0,
    targetOnly: 0,
    different: 0,
    mcpDifferent: 0,
    mcpExcluded: 0,
    skillsExcluded: 0,
  };
  const mirrorDiff = { equal: 0, missing: 0, different: 0, opaque: 0 };
  const sourcePaths = new Set<string>();
  const extra = settings.compatibility?.legacyMirrors ?? {};
  const retained = worktree ? retainedTuiFiles(source, settings) : undefined;
  for (const record of index) {
    const match = /^100[0-7]{3} [0-9a-f]+ 0\t([^\t]+)\t(.+)$/s.exec(record);
    if (!match) {
      groups.unsupported++;
      continue;
    }
    const exact = /\battr\/-text\b/.test(match[1]!);
    const rel = match[2]!;
    const [root = "", name = ""] = rel.split("/");
    sourcePaths.add(rel);
    if (metadata.has(rel)) {
      groups.metadata++;
      continue;
    }
    if (
      (root === "_state" &&
        isMachineStatePath(rel.slice(7), false, settings.compatibility?.v2Only, retained)) ||
      (root === "_data" && /^(?:opencode\.db|log$|snapshot$|tool-output$)/.test(name)) ||
      generated.test(`/${rel}`) ||
      ["service.json", ".device-identity.json", ".opencode-sync.lock"].includes(rel)
    ) {
      groups.localOnly++;
      continue;
    }
    if (mirrors.has(root) || Object.hasOwn(extra, rel)) {
      groups.mirrors++;
      mirrorCounts[root] = (mirrorCounts[root] ?? 0) + 1;
      if (root === "_agents" && (!settings.includeSkills || scope.skills.has(name)))
        shadow.skillsExcluded++;
      else if (root === "_agents" || (root === "_state" && settings.includeState)) {
        const live = bytes(source, rel);
        const peer = bytes(checkout, rel);
        if (!live || !peer) mirrorDiff.missing++;
        else if (gitBlobId(live, exact) === gitBlobId(peer, exact)) mirrorDiff.equal++;
        else mirrorDiff.different++;
      } else mirrorDiff.opaque++;
      continue;
    }
    if (!isIncluded(rules, rel, settings.guard.skipDirs)) {
      groups.unclassified++;
      unknown.add(root);
      if (managedRoots.has(root) && !isReserved(rel))
        proposed.add(`+${root}${rel.includes("/") ? "/" : ""}`);
      continue;
    }
    groups.manifest++;
    const live = bytes(source, rel);
    const peer = bytes(checkout, rel);
    if (!live && peer) shadow.targetOnly++;
    else if (live && !peer) shadow.sourceOnly++;
    else if (live && peer && gitBlobId(live, exact) === gitBlobId(peer, exact)) shadow.equal++;
    else shadow.different++;
    if (rel === "opencode.json" || rel === "opencode.jsonc") {
      const a = registrations(live);
      const b = registrations(peer);
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (
          scope.keys
            .get(rel)
            ?.some(
              (parts) =>
                parts[0] === "mcp" &&
                (parts.length === 1 ||
                  parts[1] === key ||
                  (parts[1] === "servers" && (parts.length === 2 || parts[2] === key))),
            )
        )
          shadow.mcpExcluded++;
        else if (!isDeepStrictEqual(a[key], b[key])) shadow.mcpDifferent++;
      }
    }
  }
  if (fs.existsSync(path.join(checkout, ".git"))) {
    for (const rel of readGit(checkout, ["ls-files", "-z"]).split("\0").filter(Boolean)) {
      if (!sourcePaths.has(rel) && isIncluded(rules, rel, settings.guard.skipDirs))
        shadow.targetOnly++;
    }
  }
  const blockers = [
    ...(!worktree ? ["no-config-worktree"] : []),
    ...(competing ? ["competing-writer"] : []),
    ...(modified.length ? ["local-edits"] : []),
    ...(groups.unclassified || groups.unsupported ? ["unclassified-content"] : []),
    ...(shadow.different ||
    shadow.sourceOnly ||
    shadow.targetOnly ||
    mirrorDiff.different ||
    mirrorDiff.missing
      ? ["unequal-projection"]
      : []),
    ...handoverBlockers(proof),
    "verify-enrolment",
    "verify-integrations",
    "fence-offline-writers",
    "operator-handover",
  ];
  return {
    worktree,
    competing,
    tracked: index.length,
    localChanges: modified.length,
    groups,
    mirrorCounts,
    mirrorDiff,
    uncoveredRoots: [...unknown].sort(),
    proposedManifest: [...proposed].sort(),
    shadow,
    blockers,
    canSwitch: false,
  };
}
