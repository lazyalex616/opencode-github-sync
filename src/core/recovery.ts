import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { rejectLink } from "./fsx.js";
import type { Roots } from "./paths.js";

/**
 * Recovery copies.
 *
 * Whenever this tool is about to replace bytes the user may still want — a
 * forced pull, a "repository wins" first link, a file restored from history —
 * the current version is copied here first. The directory lives under the data
 * root, which is never mirrored into the repository as a whole, so recovery
 * copies stay on this machine.
 */

export const RECOVERY_DIR = "opencode-sync-recovery";

export function recoveryRoot(roots: Roots): string {
  return path.join(roots.data, RECOVERY_DIR);
}

export interface RecoveryEntry {
  /** Absolute path of the file being replaced. */
  source: string;
  /** Relative path used inside the recovery folder. */
  rel: string;
}

function stamp(now: Date): string {
  return now.toISOString().replace(/[:.]/g, "-").replace("Z", "");
}

/**
 * Copy files into a fresh recovery folder. Missing sources are skipped.
 * Returns the folder, or `undefined` when nothing needed saving.
 */
export function saveToRecovery(
  roots: Roots,
  label: string,
  entries: RecoveryEntry[],
  now = new Date(),
  managed = false,
): string | undefined {
  const existing = entries.filter((e) => {
    try {
      return fs.statSync(e.source).isFile();
    } catch {
      return false;
    }
  });
  if (existing.length === 0) return undefined;
  const safeLabel = label.replace(/[^A-Za-z0-9._-]+/g, "-");
  const root = recoveryRoot(roots);
  rejectLink(root, "target");
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, `${stamp(now)}-${safeLabel}-`));
  const files: Record<string, string> = Object.create(null);
  for (const entry of existing) {
    const rel = entry.rel.replace(/^[A-Za-z]:/, "").replace(/^[\\/]+/, "");
    if (rel.split(/[\\/]/).some((p) => p === ".." || p === "." || !p))
      throw new Error("Invalid recovery path");
    rejectLink(entry.source, "source");
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(entry.source, target);
    if (managed) files[path.relative(dir, target)] = digest(target);
  }
  if (managed)
    fs.writeFileSync(
      path.join(dir, inventory),
      JSON.stringify({ version: 1, created: now.getTime(), files }),
      { flag: "wx" },
    );
  return dir;
}

const inventory = ".opencode-sync-recovery-v1.json";
const digest = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// Retention applies only to the exact closed set written by the compatibility
// profile. An added file, modified bytes, a link or missing evidence opts out.
export function pruneManagedRecovery(roots: Roots, now = Date.now()): number {
  const root = recoveryRoot(roots);
  rejectLink(root, "target");
  let pruned = 0;
  for (const dir of listRecovery(roots)) {
    try {
      const marker = path.join(dir, inventory);
      rejectLink(marker, "source");
      const meta = JSON.parse(fs.readFileSync(marker, "utf8"));
      if (
        meta.version !== 1 ||
        !Number.isSafeInteger(meta.created) ||
        meta.created > now - 7 * 86400000 ||
        !path.basename(dir).startsWith(`${stamp(new Date(meta.created))}-`)
      )
        continue;
      const names: string[] = [];
      const dirs: string[] = [];
      const inspect = (folder: string) => {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          const file = path.join(folder, entry.name);
          if (file === marker) continue;
          const rel = path.relative(dir, file);
          if (entry.isDirectory()) {
            if (!Object.keys(meta.files).some((k) => k.startsWith(`${rel}${path.sep}`)))
              throw new Error("Unknown recovery directory");
            inspect(file);
            dirs.push(file);
          } else if (
            entry.isFile() &&
            Object.hasOwn(meta.files, rel) &&
            digest(file) === meta.files[rel]
          )
            names.push(file);
          else throw new Error("Changed recovery entry");
        }
      };
      inspect(dir);
      if (!names.length || names.length !== Object.keys(meta.files).length) continue;
      for (const file of names) fs.unlinkSync(file);
      for (const folder of dirs) fs.rmdirSync(folder);
      fs.unlinkSync(marker);
      fs.rmdirSync(dir);
      pruned++;
    } catch {
      /* Unmanaged or in use. */
    }
  }
  return pruned;
}

/** Recovery folders, newest first. */
export function listRecovery(roots: Roots): string[] {
  const root = recoveryRoot(roots);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(root, d.name))
    .sort()
    .reverse();
}
