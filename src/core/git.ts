import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { childEnv } from "./env.js";
import { startGitTimer } from "./timings.js";

const execFileAsync = promisify(execFile);

export interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
}

export interface GitOptions {
  cwd: string;
  /** A path list for a synchronous command accepting --stdin. */
  input?: string;
  /** Keep leading whitespace and final newlines when a blob is the result. */
  raw?: boolean;
  /** Allow git to prompt on the terminal. Off by default so we never hang. */
  interactive?: boolean;
  timeoutMs?: number;
}

const NO_PROMPT_ENV = {
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "",
  GCM_INTERACTIVE: "never",
  // Failures are classified by matching git's English messages; a localized
  // git would make a lost push race look like a hard failure.
  LC_ALL: "C",
  LANGUAGE: "C",
};

/**
 * Paths are parsed from git's output and then opened on disk. With the
 * default `core.quotepath`, a non-ASCII name such as `技能.md` comes back as
 * an octal-escaped string that names no real file.
 */
const BASE_ARGS = ["-c", "core.quotepath=off"];

/**
 * Run git and never throw.
 *
 * Every caller wants to inspect the failure rather than unwind, so the exit
 * status is returned as data. Terminal prompting is disabled by default: a sync
 * that silently blocks on a hidden credential prompt is far worse than one that
 * fails fast with an actionable message.
 */
export function git(args: string[], options: GitOptions): GitResult {
  const finish = startGitTimer(args[0]);
  try {
    const stdout = execFileSync("git", [...BASE_ARGS, ...args], {
      cwd: options.cwd,
      input: options.input,
      encoding: "utf8",
      stdio: "pipe",
      timeout: options.timeoutMs ?? 0,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      env: options.interactive ? childEnv() : childEnv(NO_PROMPT_ENV),
    });
    return { ok: true, stdout: options.raw ? stdout : stdout.trim(), stderr: "", code: 0 };
  } catch (e: any) {
    return {
      ok: false,
      stdout: String(e.stdout ?? "").trim(),
      stderr: String(e.stderr ?? e.message ?? "").trim(),
      code: typeof e.status === "number" ? e.status : null,
    };
  } finally {
    finish?.();
  }
}

export async function gitAsync(args: string[], options: GitOptions): Promise<GitResult> {
  const finish = startGitTimer(args[0]);
  try {
    const { stdout, stderr } = await execFileAsync("git", [...BASE_ARGS, ...args], {
      cwd: options.cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      env: options.interactive ? childEnv() : childEnv(NO_PROMPT_ENV),
    });
    return {
      ok: true,
      stdout: options.raw ? stdout : stdout.trim(),
      stderr: stderr.trim(),
      code: 0,
    };
  } catch (e: any) {
    return {
      ok: false,
      stdout: String(e.stdout ?? "").trim(),
      stderr: String(e.stderr ?? e.message ?? "").trim(),
      code: typeof e.code === "number" ? e.code : null,
    };
  } finally {
    finish?.();
  }
}

export function isGitRepo(dir: string): boolean {
  // A parent repository is not the dedicated checkout. Running git add in
  // a nested, uninitialized directory must not stage the parent's contents.
  const result = git(["rev-parse", "--is-inside-work-tree", "--show-prefix"], { cwd: dir });
  return result.ok && result.stdout === "true";
}

export function firstLine(text: string): string {
  return (
    String(text ?? "")
      .split("\n")
      .find((line) => line.trim().length > 0)
      ?.trim() ?? ""
  );
}

const AUTH_FAILURE = new RegExp(
  [
    "Authentication failed",
    "could not read Username",
    "terminal prompts disabled",
    "Repository not found",
    "Permission denied",
    "access denied",
    "\\b401\\b",
    "\\b403\\b",
  ].join("|"),
  "i",
);

/** True when a git failure is really "your GitHub credentials are not working". */
export function isAuthFailure(result: GitResult): boolean {
  return AUTH_FAILURE.test(`${result.stderr}\n${result.stdout}`);
}

export class GitAuthError extends Error {
  constructor(
    operation: string,
    readonly result: GitResult,
  ) {
    super(
      `${operation} failed: GitHub credentials are missing or lack access.\n` +
        `Run: gh auth login -h github.com  (the token needs the "repo" scope for private repositories)`,
    );
    this.name = "GitAuthError";
  }
}

export class GitError extends Error {
  constructor(
    operation: string,
    readonly result: GitResult,
  ) {
    super(
      `${operation} failed: ${firstLine(result.stderr || result.stdout) || "unknown git error"}`,
    );
    this.name = "GitError";
  }
}

/** Convert a failed `GitResult` into the most specific error we can. */
export function toGitError(operation: string, result: GitResult): Error {
  return isAuthFailure(result)
    ? new GitAuthError(operation, result)
    : new GitError(operation, result);
}

/**
 * Extract the file paths from `git status --porcelain` output.
 *
 * The format is fixed-width — two status columns, a space, then the path — but
 * this deliberately does not slice at a fixed offset. Output here is trimmed
 * before parsing, which eats the leading space of an unstaged entry (` M file`)
 * and shifts every subsequent column. Matching the status field by pattern
 * instead survives that, as well as the quoting git applies to paths with
 * unusual characters.
 *
 * Renames appear as `old -> new`; the destination is reported, since that is
 * what exists afterwards.
 */
export function parsePorcelainPaths(output: string): string[] {
  const paths: string[] = [];
  for (const line of String(output ?? "").split("\n")) {
    if (!line.trim()) continue;
    const withoutStatus = line.replace(/^\s*[MADRCU?!]{1,2}\s+/, "");
    if (withoutStatus === line.trim() && !/^\s*[MADRCU?!]/.test(line)) continue;
    const arrow = withoutStatus.lastIndexOf(" -> ");
    const raw = arrow === -1 ? withoutStatus : withoutStatus.slice(arrow + 4);
    const unquoted = raw.trim().replace(/^"(.*)"$/, "$1");
    if (unquoted) paths.push(unquoted);
  }
  return paths;
}

/**
 * Parse `git status -z --porcelain`: `XY path` records separated by NUL, with
 * a rename's original path in the following record. Every path is returned,
 * the original of a rename included, since both are local bytes.
 */
export function parsePorcelainZ(output: string): string[] {
  const records = String(output ?? "").split("\0");
  const paths: string[] = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i] ?? "";
    if (record.length < 3) continue;
    // Each record is `XY path`, so the third character is always a space.
    // `git()` trims its output, which drops the leading space of a first
    // record such as ` M file`; that shows as a non-space third character.
    const start = record[2] === " " ? 3 : record[1] === " " ? 2 : -1;
    if (start === -1) continue;
    paths.push(record.slice(start));
    if (/^[RC]/.test(record)) {
      const original = records[++i];
      if (original) paths.push(original);
    }
  }
  return paths;
}

export interface NameStatusEntry {
  kind: "added" | "modified" | "deleted" | "renamed";
  path: string;
}

const STATUS_MAP: Record<string, NameStatusEntry["kind"]> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "added",
  T: "modified",
};

/**
 * Parse `git diff --name-status` output.
 *
 * Rename entries carry three tab-separated fields (`R100  old  new`); we report
 * the destination path because that is what exists after the operation.
 */
export function parseNameStatus(output: string): NameStatusEntry[] {
  const entries: NameStatusEntry[] = [];
  for (const line of String(output ?? "").split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const statusChar = (parts[0] ?? "").charAt(0).toUpperCase();
    const kind = STATUS_MAP[statusChar];
    if (!kind) continue;
    const filePath = parts.length > 2 ? parts.slice(2).join("\t").trim() : (parts[1] ?? "").trim();
    if (!filePath) continue;
    entries.push({ kind, path: filePath });
  }
  return entries;
}
