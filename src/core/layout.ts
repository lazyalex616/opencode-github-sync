import fs from "node:fs";
import path from "node:path";
import { rejectLink } from "./fsx.js";
import { git } from "./git.js";
import { parseJsonc } from "./jsonc.js";
import type { Roots } from "./paths.js";
import { LEGACY_SETTINGS_FILE, settingsPath } from "./settings.js";

export const layoutError =
  "Existing configuration repository or writer detected. Use `opencode-sync assess` for a read-only inventory before handover.";
const legacyMarkers = [
  ".device-identity.json",
  ".opencode-sync.lock",
  ".git/info/opencode-sync-mirror-mark",
  "scripts/autosync-config.json",
];

export function hasLegacyWriter(root: string) {
  return (
    legacyMarkers.some((rel) => fs.existsSync(path.join(root, rel))) ||
    ["scripts/autosync.js", "scripts/sync-config.js"].every((rel) =>
      fs.existsSync(path.join(root, rel)),
    )
  );
}

/** Never let an unrelated config worktree take the public 3.x upgrade path. */
export function checkLayout(roots: Roots, upgrade = false, verifiedFleet = false) {
  const root = roots.config;
  const metadata = path.join(root, ".git");
  if (
    fs.existsSync(path.join(root, ".opencode-sync.lock")) ||
    (!verifiedFleet && hasLegacyWriter(root))
  )
    throw new Error(layoutError);
  rejectLink(metadata, "source");
  if (!fs.existsSync(metadata)) return;
  if (upgrade && !fs.existsSync(settingsPath(root)) && fs.statSync(metadata).isDirectory()) {
    const file = path.join(root, LEGACY_SETTINGS_FILE);
    const ignore = path.join(root, ".gitignore");
    rejectLink(file, "source");
    rejectLink(ignore, "source");
    if (fs.existsSync(file) && fs.existsSync(ignore)) {
      const settings = parseJsonc(fs.readFileSync(file, "utf8"));
      if (
        (settings?.repo?.url || (settings?.repo?.owner && settings?.repo?.name)) &&
        /^\/?opencode-sync(?:\*|\.jsonc|\*\.jsonc)\s*$/m.test(fs.readFileSync(ignore, "utf8"))
      )
        return;
    }
  }
  throw new Error(layoutError);
}

// Check fetched content before reset/checkout, including the first link. These
// are data markers, never executable hooks or commands from a shared policy.
export function checkIncomingLayout(repo: string, ref: string, agreedHead?: string) {
  if (agreedHead && !git(["merge-base", "--is-ancestor", agreedHead, ref], { cwd: repo }).ok)
    throw new Error("Incoming branch has no agreed handover baseline");
  const markers = git(
    [
      "ls-tree",
      "-r",
      "-z",
      "--name-only",
      ref,
      "--",
      "scripts/sync-config.js",
      "scripts/autosync.js",
      "scripts/autosync-config.json",
      ".device-identity.json",
    ],
    { cwd: repo },
  );
  if (!markers.ok) throw new Error("Cannot classify incoming repository");
  const names = new Set(markers.stdout.split("\0"));
  if (
    names.has(".device-identity.json") ||
    (!agreedHead &&
      (names.has("scripts/autosync-config.json") ||
        (names.has("scripts/sync-config.js") && names.has("scripts/autosync.js"))))
  )
    throw new Error(layoutError);
}
