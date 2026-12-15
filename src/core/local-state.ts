import { git } from "./git.js";
import type { Settings } from "./settings.js";

// One set for copying, indexing, watching and migration inventory. A missing
// ancestor is never permission to delete protected descendants.
export const MACHINE_STATE_FILES = new Set([
  "session.json",
  "service.json",
  "prompt-history.jsonl",
  "frecency.jsonl",
  "opencode-sync-autosync.json",
  "opencode-sync-autosync.json.tmp",
  ".autosync-state.json",
  ".skill-upstream-snapshot.json",
  ".gemini-cli-check.json",
  ".terminal-font-check.json",
  "startup-sync-toast.json",
  "opencode-sync-upstream.json",
]);
export const MACHINE_STATE_DIRS = new Set([
  "locks",
  "pty",
  "prompt-media",
  "sync-trash",
  "gemini-api-download",
  ".git",
]);

/** Never discover new shared state from the live directory. An existing fleet
 * can retain individual, already versioned preferences by local opt-in only. */
export function retainedTuiFiles(root: string, settings?: Settings): Set<string> {
  const result = new Set<string>();
  const profile = settings?.compatibility;
  const names = profile?.retainedTuiFiles;
  if (names === undefined || !settings?.includeState) return result;
  if (!profile?.fleet || !profile.preserveMetadata || !profile.v2Only || !Array.isArray(names))
    throw new Error("A local fleet profile is required to retain tracked preferences");
  for (const name of names) {
    if (
      typeof name !== "string" ||
      !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.json$/.test(name) ||
      name.toLowerCase() === "tabs.json" ||
      MACHINE_STATE_FILES.has(name.toLowerCase())
    )
      throw new Error("Invalid retained preference");
  }
  if (!names.length) return result;
  const tree = git(["ls-tree", "-rz", "HEAD", "--", "_state/latest/tui/"], {
    cwd: root,
    raw: true,
  });
  if (!tree.ok) throw new Error("Cannot verify retained preferences");
  for (const row of tree.stdout.split("\0")) {
    const name = /^100[0-7]{3} blob [a-f0-9]+\t_state\/latest\/tui\/([^/]+)$/.exec(row)?.[1];
    if (name && names.includes(name)) result.add(name);
  }
  return result;
}

export function isMachineStatePath(
  relPath: string,
  isDir: boolean,
  v2Only = false,
  retained?: ReadonlySet<string>,
): boolean {
  const rel = relPath.replace(/\\/g, "/");
  if (rel === "latest/tui") return !isDir || !retained?.size;
  if (rel.startsWith("latest/tui/"))
    return isDir || !retained?.has(rel.slice("latest/tui/".length));
  const parts = rel.split("/");
  const file = isDir ? undefined : parts.pop();
  return (
    parts.some((name) => MACHINE_STATE_DIRS.has(name)) ||
    (!!file &&
      (MACHINE_STATE_FILES.has(file) ||
        file.endsWith(".lock") ||
        file === ".git" ||
        (v2Only && rel === "kv.json")))
  );
}
