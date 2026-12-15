import fs from "node:fs";
import path from "node:path";
import { gitBlobId } from "./compare.js";
import { rejectLink } from "./fsx.js";
import { git } from "./git.js";
import { AGENTS_DIR } from "./paths.js";

// A checkpoint is byte-exact for a -text attachment, even if it happens to
// contain no NUL. Only look up attributes if CRLF folding would change the
// verdict. Consult the applied tree, not a replacement or deleted .gitattributes.
export class SkillTree extends Map<string, string> {
  private normalized?: Set<string>;

  constructor(
    private repo: string,
    private mark: string | undefined,
    private external: boolean,
  ) {
    super();
  }

  matches(key: string, content: Buffer): boolean {
    const expected = this.get(key);
    if (!expected || !this.mark) return false;
    if (gitBlobId(content, true) === expected) return true;
    if (!content.includes("\r\n") || gitBlobId(content) !== expected) return false;
    const full = (rel: string) => (this.external ? `${AGENTS_DIR}/${rel}` : rel);
    if (!this.normalized) {
      this.normalized = new Set();
      const attrs = git(["check-attr", `--source=${this.mark}`, "-z", "--stdin", "text"], {
        cwd: this.repo,
        input: `${[...this.keys()].map(full).join("\0")}\0`,
        raw: true,
      });
      // Older Git without --source: keep a byte-different local file.
      if (!attrs.ok) return false;
      const fields = attrs.stdout.split("\0");
      for (let i = 0; i + 2 < fields.length; i += 3) {
        if (fields[i + 1] === "text" && ["auto", "set"].includes(fields[i + 2]!))
          this.normalized.add(fields[i]!);
      }
    }
    return this.normalized.has(full(key));
  }
}

/** A missing or non-regular member is never proof of a managed directory. */
export function skillTree(repo: string, mark?: string, external = true) {
  const hashes = new SkillTree(repo, mark, external);
  if (!mark) return hashes;
  const paths = external ? [AGENTS_DIR] : ["skill", "skills"];
  const tree = git(["ls-tree", "-r", "-z", mark, "--", ...paths], { cwd: repo, raw: true });
  if (!tree.ok) throw new Error("Cannot read previous skills tree");
  for (const row of tree.stdout.split("\0").filter(Boolean)) {
    const tab = row.indexOf("\t");
    if (tab < 0) throw new Error("Unrecognized skill tree");
    const key = row.slice(tab + 1);
    const match = /^100[0-7]{3} blob ([0-9a-f]+)$/.exec(row.slice(0, tab));
    hashes.set(external ? key.slice(AGENTS_DIR.length + 1) : key, match?.[1] ?? "unsupported");
  }
  return hashes;
}

/** A scope exit concerns a whole skill, not just SKILL.md. Removing the
 * unchanged files of an edited skill would strand its edited files. */
export function unchangedSkill(root: string, prefix: string, hashes: SkillTree): boolean {
  const expected = new Set([...hashes.keys()].filter((key) => key.startsWith(`${prefix}/`)));
  if (!expected.size) return false;
  const walk = (rel: string): boolean => {
    const dir = path.join(root, rel);
    rejectLink(dir, "source");
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    return (
      entries.length > 0 &&
      entries.every((entry) => {
        const key = `${rel}/${entry.name}`;
        if (entry.isDirectory())
          return [...expected].some((f) => f.startsWith(`${key}/`)) && walk(key);
        if (!entry.isFile() || !expected.delete(key)) return false;
        return hashes.matches(key, fs.readFileSync(path.join(dir, entry.name)));
      })
    );
  };
  try {
    rejectLink(root, "source");
    rejectLink(path.dirname(path.join(root, prefix)), "source");
    return walk(prefix) && !expected.size;
  } catch {
    return false;
  }
}
