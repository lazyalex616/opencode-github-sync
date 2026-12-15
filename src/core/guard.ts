import fs from "node:fs";
import path from "node:path";
import { git } from "./git.js";
import type { ChangedFile } from "./reporter.js";
import type { GuardSettings } from "./settings.js";

/**
 * Large-change guard.
 *
 * The usual way a sync repository gets ruined is not a conflict but an
 * accident: a virtualenv created inside a skill, a build output dropped into
 * the config directory, a log that grew to a gigabyte. Each is one `git add`
 * away from being in the history of every machine for ever. A push that adds
 * an unusual amount of data is therefore held back until a person confirms it.
 * The unattended scheduler never confirms; it records a failure instead.
 */

export interface GuardReport {
  installBytes?: number;
  addedFiles: number;
  totalBytes: number;
  largest?: { path: string; bytes: number };
  /** Files above the single-file limit, largest first. */
  oversized: { path: string; bytes: number }[];
  /** Human-readable reasons; empty when the push is within limits. */
  reasons: ("files" | "bytes" | "file" | "install")[];
}

export const MAX_INSTALL_BYTES = 100 * 1024 * 1024;

/** A pre-existing record or a hand-written directory confers no exemption. */
function registeredInstalls(root: string) {
  const read = (spec: string) => {
    const blob = git(["show", `${spec}:_agents/.skill-lock.json`], { cwd: root });
    if (!blob.ok) return;
    try {
      return JSON.parse(blob.stdout).skills;
    } catch {
      return;
    }
  };
  const before = read("HEAD") ?? {};
  const after = read("") ?? {};
  return new Set(
    Object.keys(after).filter((name) => {
      const entry = after[name];
      return (
        /^[A-Za-z0-9@][A-Za-z0-9@._-]*$/.test(name) &&
        entry?.source &&
        entry?.skillFolderHash &&
        (entry.skillFolderHash !== before[name]?.skillFolderHash ||
          entry.updatedAt !== before[name]?.updatedAt)
      );
    }),
  );
}

export function evaluateGuard(
  root: string,
  files: ChangedFile[],
  limits: GuardSettings,
  separateInstalls = false,
): GuardReport {
  const installed =
    separateInstalls && files.some((f) => f.path === "_agents/.skill-lock.json")
      ? registeredInstalls(root)
      : new Set<string>();
  let installBytes = 0;
  let addedFiles = 0;
  let totalBytes = 0;
  const sizes: { path: string; bytes: number }[] = [];

  for (const file of files) {
    if (file.kind === "deleted") continue;
    let bytes = 0;
    try {
      bytes = fs.statSync(path.join(root, file.path)).size;
    } catch {
      throw new Error("Cannot verify a staged file's size");
    }
    sizes.push({ path: file.path, bytes });
    const skill = /^_agents\/([^/]+)\//.exec(file.path)?.[1];
    if (skill && installed.has(skill)) installBytes += bytes;
    else {
      if (file.kind === "added") addedFiles++;
      totalBytes += bytes;
    }
  }

  sizes.sort((a, b) => b.bytes - a.bytes);
  const oversized = sizes.filter((s) => s.bytes > limits.maxFileBytes);
  const reasons: GuardReport["reasons"] = [];
  if (addedFiles > limits.maxFiles) reasons.push("files");
  if (totalBytes > limits.maxBytes) reasons.push("bytes");
  if (oversized.length > 0) reasons.push("file");

  if (installBytes > MAX_INSTALL_BYTES) reasons.push("install");
  return {
    addedFiles,
    totalBytes,
    largest: sizes[0],
    oversized,
    reasons,
    ...(separateInstalls ? { installBytes } : {}),
  };
}

export class LargeChangeError extends Error {
  constructor(readonly report: GuardReport) {
    super(
      `This push is unusually large (${report.addedFiles} new file(s), ${report.totalBytes} bytes).\n` +
        "Confirm it interactively, raise the limits in the menu, or add the directory to the skip list.",
    );
    this.name = "LargeChangeError";
  }
}

/** Patterns written to `.git/info/exclude` so generated trees are never staged. */
export function excludeFileContent(skipDirs: string[]): string {
  const lines = [
    "# Managed by opencode-github-sync: generated directories never synced.",
    ...skipDirs.filter((d) => /^[^\\/*?[\]]+$/.test(d)).map((d) => `${d}/`),
  ];
  return `${lines.join("\n")}\n`;
}

export function writeLocalExcludes(root: string, skipDirs: string[]): void {
  const file = path.join(root, ".git", "info", "exclude");
  if (!fs.existsSync(path.join(root, ".git"))) return;
  const content = excludeFileContent(skipDirs);
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === content) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  } catch {
    // Best effort: the large-change guard still catches what slips through.
  }
}
