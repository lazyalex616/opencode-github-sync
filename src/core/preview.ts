import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { rejectLink } from "./fsx.js";
import { git, isGitRepo } from "./git.js";
import { hasLegacyWriter, layoutError } from "./layout.js";
import { MANIFEST_FILE } from "./manifest.js";
import { isLocalRuntimePath, stageOutMarkPath } from "./repo.js";
import { POLICY_FILE } from "./settings.js";

function readGit(root: string, args: string[]): string {
  const r = git(["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
    cwd: root,
    raw: true,
  });
  if (!r.ok) throw new Error("Cannot read the checkout for a dry run");
  return r.stdout;
}

function copyFile(source: string, target: string, rel: string): void {
  let file = source;
  for (const part of rel.split("/")) {
    if (!part || part === "." || part === ".." || /[\\:]/.test(part))
      throw new Error("Invalid checkout path");
    file = path.join(file, part);
    rejectLink(file, "source");
  }
  if (!fs.existsSync(file)) return; // an unstaged deletion
  if (!fs.statSync(file).isFile()) throw new Error("Expected a regular checkout file");
  const dst = path.join(target, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(file, dst);
}

/** Build the preview in a private scratch index and worktree. Borrow the
 * existing Git objects read-only, never the source's hooks, index or refs. */
export async function withPreviewCheckout<T>(
  source: string,
  branch: string,
  remote: string,
  run: (scratch: string) => Promise<T>,
): Promise<T> {
  rejectLink(source, "source");
  rejectLink(path.join(source, ".git"), "source");
  if (hasLegacyWriter(source)) throw new Error(layoutError);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ogs-preview-"));
  try {
    if (!fs.existsSync(path.join(source, ".git"))) {
      for (const rel of [MANIFEST_FILE, POLICY_FILE]) copyFile(source, scratch, rel);
      return await run(scratch);
    }
    if (
      !isGitRepo(source) ||
      readGit(source, ["symbolic-ref", "--short", "HEAD"]).trim() !== branch ||
      readGit(source, ["remote", "get-url", "origin"]).trim() !== remote
    )
      throw new Error("The dry-run checkout does not match this machine");
    const prepare = (...args: string[]) => {
      const r = git(args, { cwd: scratch });
      if (!r.ok) throw new Error("Cannot prepare an isolated checkout for a dry run");
    };
    prepare("clone", "--local", "--shared", "--no-checkout", "--no-tags", "--", source, ".");
    prepare("remote", "set-url", "origin", remote);
    const tracking = `refs/remotes/origin/${branch}`;
    const tip = git(["rev-parse", "--verify", "--quiet", tracking], { cwd: source });
    if (tip.ok) prepare("update-ref", tracking, tip.stdout);
    else if (tip.code === 1) prepare("update-ref", "-d", tracking);
    else throw new Error("Cannot inspect the tracking branch");
    if (git(["rev-parse", "--verify", "HEAD"], { cwd: scratch }).ok) prepare("read-tree", "HEAD");
    const files = readGit(source, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
    for (const rel of files.split("\0")) {
      if (rel && !isLocalRuntimePath(rel)) copyFile(source, scratch, rel);
    }
    const mark = path.relative(source, stageOutMarkPath(source)).split(path.sep).join("/");
    for (const rel of [mark, `${mark}.json`]) copyFile(source, scratch, rel);
    return await run(scratch);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}
