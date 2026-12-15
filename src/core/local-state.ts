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

export function isMachineStatePath(relPath: string, isDir: boolean, v2Only = false): boolean {
  const rel = relPath.replace(/\\/g, "/");
  if (rel === "latest/tui" || rel.startsWith("latest/tui/")) return true;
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
