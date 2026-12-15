import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { git } from "../src/core/git.js";
import { parseJsonc } from "../src/core/jsonc.js";
import {
  DEFAULT_MANIFEST,
  MANIFEST_FILE,
  isIncluded,
  legacyExtras,
  listUnlisted,
  parseRules,
} from "../src/core/manifest.js";
import { migrateFrom3x, needsMigration } from "../src/core/migrate.js";
import { type Roots, repoDir, toolRoot } from "../src/core/paths.js";
import { listRecovery } from "../src/core/recovery.js";
import { DEFAULT_GITATTRIBUTES, readStageOutMark } from "../src/core/repo.js";
import { CollectingReporter } from "../src/core/reporter.js";
import {
  POLICY_FILE,
  type Settings,
  defaultSettings,
  loadSettings,
  overridesPath,
  saveSettings,
  settingsPath,
} from "../src/core/settings.js";
import { pull, push, status } from "../src/core/sync.js";
import { compareVersions } from "../src/core/update.js";

/**
 * 4.0: the working copy lives in the tool's own home, and only files the
 * manifest lists move between it and `~/.config/opencode` (#14).
 */

let sandbox: string;
let remote: string;

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ogs-v4-"));
  remote = path.join(sandbox, "remote.git");
  execFileSync("git", ["init", "--bare", "-b", "main", remote], { stdio: "pipe" });
  process.env.OPENCODE_SYNC_NO_STAGGER = "1";
});

afterEach(() => {
  delete process.env.OPENCODE_SYNC_NO_STAGGER;
  fs.rmSync(sandbox, { recursive: true, force: true });
});

const write = (file: string, content: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const read = (file: string): string => fs.readFileSync(file, "utf8");

interface Machine {
  roots: Roots;
  settings: Settings;
}

function machine(name: string, patch: (s: Settings) => void = () => {}): Machine {
  const base = path.join(sandbox, name);
  const roots: Roots = {
    config: path.join(base, ".config", "opencode"),
    data: path.join(base, "data"),
    state: path.join(base, "state"),
    agents: path.join(base, "agents", "skills"),
    cache: path.join(base, "cache"),
  };
  for (const dir of Object.values(roots)) fs.mkdirSync(dir, { recursive: true });
  const settings = defaultSettings();
  settings.repo = { url: remote, branch: "main" };
  settings.machineAlias = name;
  patch(settings);
  saveSettings(settings, roots.config);
  return { roots, settings };
}

const opts = (m: Machine, extra = {}) => ({
  settings: m.settings,
  roots: m.roots,
  reporter: new CollectingReporter(),
  ...extra,
});
const tracked = (m: Machine): string => git(["ls-files"], { cwd: repoDir(m.roots) }).stdout;

describe("item projection", () => {
  const item = "layout.preview";
  const config = (m: Machine, file = "opencode.jsonc") => path.join(m.roots.config, file);
  const skill = (m: Machine) => path.join(m.roots.agents, item, "SKILL.md");
  const lock = (m: Machine) => path.join(path.dirname(m.roots.agents), ".skill-lock.json");
  const bundled = (m: Machine) => config(m, `skills/${item}/SKILL.md`);
  const data = (m: Machine) => parseJsonc(read(config(m)));
  const launch = { disabled: true, command: ["sample", "v1"] };
  function author(m: Machine) {
    write(
      config(m),
      `{\r\n// shared note\r\n"model":"m0","mcp":{"servers":{"${item}":${JSON.stringify(launch)},"private":{"command":["author-only"]},}},\r\n}\r\n`,
    );
    write(
      config(m, "opencode.json"),
      JSON.stringify({ mcp: { [item]: { enabled: false }, sibling: { enabled: true } } }),
    );
    write(skill(m), "shared\n");
    write(bundled(m), "built in\n");
    write(
      lock(m),
      JSON.stringify({
        skills: { [item]: { version: "shared" }, solo: { version: "private-author" } },
      }),
    );
    write(path.join(m.roots.agents, "solo", "SKILL.md"), "mine\n");
  }
  function select(m: Machine, aliases: string[]) {
    write(
      path.join(repoDir(m.roots), POLICY_FILE),
      JSON.stringify({
        groups: { desk: aliases },
        items: {
          mcp: { [item]: ["@desk"], private: false },
          skills: { [item]: ["@desk"], solo: false },
        },
      }),
    );
  }
  function member(m: Machine) {
    expect(data(m).mcp.servers[item]).toEqual(launch);
    expect(parseJsonc(read(config(m, "opencode.json"))).mcp[item]).toEqual({ enabled: false });
    expect(read(skill(m))).toBe("shared\n");
    expect(read(bundled(m))).toBe("built in\n");
    expect(parseJsonc(read(lock(m))).skills[item]).toEqual({ version: "shared" });
  }
  function outside(m: Machine) {
    expect(data(m).mcp.servers[item]).toBeUndefined();
    expect(parseJsonc(read(config(m, "opencode.json"))).mcp[item]).toBeUndefined();
    expect(fs.existsSync(skill(m))).toBe(false);
    expect(fs.existsSync(bundled(m))).toBe(false);
    expect(fs.existsSync(lock(m)) && parseJsonc(read(lock(m))).skills?.[item]).toBeFalsy();
  }
  it("isolates a third machine's custom entries and lock during normal and forced sibling updates", async () => {
    const a = machine("studio");
    const b = machine("office");
    const c = machine("mobile");
    select(a, ["studio", "office"]);
    author(a);
    await push(opts(a));
    await pull(opts(b));
    member(b);
    expect(data(b).mcp.servers.private).toBeUndefined();
    expect(tracked(b)).not.toContain("solo/");
    const custom = { command: ["local-only"] };
    write(
      config(c),
      JSON.stringify({ mcp: { servers: { [item]: custom, private: { disabled: true } } } }),
    );
    write(
      lock(c),
      JSON.stringify({ skills: { [item]: { version: "local" }, solo: { version: "local" } } }),
    );
    write(skill(c), "mobile edit\n");
    write(bundled(c), "mobile bundled\n");
    write(overridesPath(c.roots.config), '{"privateSetting":"not-shared"}');
    await pull(opts(c));
    for (const force of [false, true]) {
      write(config(c), read(config(c)).replace(/"model":"m\d"/, `"model":"m${force ? 2 : 1}"`));
      await push(opts(c, { force }));
      await pull(opts(c, { force: true }));
      expect(data(c).mcp.servers).toEqual({ [item]: custom, private: { disabled: true } });
      expect(data(c).privateSetting).toBe("not-shared");
      expect(read(config(c))).toContain("// shared note");
      expect(read(skill(c))).toBe("mobile edit\n");
      expect(read(bundled(c))).toBe("mobile bundled\n");
      expect(parseJsonc(read(lock(c))).skills).toEqual({
        [item]: { version: "local" },
        solo: { version: "local" },
      });
      expect(read(path.join(repoDir(c.roots), "opencode.jsonc"))).not.toMatch(
        /author-only|local-only|not-shared/,
      );
      expect(read(path.join(repoDir(c.roots), "_agents/.skill-lock.json"))).not.toMatch(
        /local|private-author/,
      );
    }
    await pull(opts(b));
    member(b);
    expect(data(b).model).toBe("m2");
    await pull(opts(a));
    member(a);
    expect(data(a).mcp.servers.private.command).toEqual(["author-only"]);
  }, 45000);

  it("projects policy-only edits on the publishing machine and recovers an interrupted rejoin", async () => {
    const a = machine("studio");
    const b = machine("office");
    const c = machine("mobile");
    select(a, ["studio", "office"]);
    author(a);
    await push(opts(a));
    await pull(opts(b));
    await pull(opts(c));
    outside(c);
    select(b, ["studio"]);
    await push(opts(b));
    outside(b);
    expect(listRecovery(b.roots).length).toBeGreaterThan(0);
    select(b, ["studio", "office", "mobile"]);
    await push(opts(b));
    member(b);
    const repo = repoDir(c.roots);
    const before = readStageOutMark(repo);
    expect(git(["pull", "--ff-only", "origin", "main"], { cwd: repo }).ok).toBe(true);
    expect(readStageOutMark(repo)).toBe(before);
    write(config(c), read(config(c)).replace('"m0"', '"during-interruption"'));
    await push(opts(c));
    member(c);
    await pull(opts(a));
    member(a);
    expect(data(a).model).toBe("during-interruption");
  }, 45000);

  it("never republishes a stashed registration after a policy narrows while a member is offline", async () => {
    const a = machine("studio");
    const b = machine("office");
    select(a, ["studio", "office"]);
    author(a);
    await push(opts(a));
    await pull(opts(b));
    write(config(b), read(config(b)).replace('"v1"', '"private-change"'));
    write(skill(b), "edited offline\n");
    select(a, ["studio"]);
    await push(opts(a));
    await pull(opts(b));
    write(config(b), read(config(b)).replace('"m0"', '"m3"'));
    await push(opts(b));
    await pull(opts(a));
    expect(data(a).model).toBe("m3");
    member(a);
    expect(read(config(b))).toContain("private-change");
    expect(read(skill(b))).toBe("edited offline\n");
  }, 45000);

  it("guards missing roots, unknown ownership, stale forced writers and changed identity", async () => {
    const a = machine("studio");
    const b = machine("office");
    select(a, ["studio", "office"]);
    author(a);
    await push(opts(a));
    await pull(opts(b));
    const repo = repoDir(b.roots);
    const mark = readStageOutMark(repo);
    fs.renameSync(b.roots.agents, `${b.roots.agents}-offline`);
    await expect(push(opts(b))).rejects.toThrow(/missing source/);
    expect(readStageOutMark(repo)).toBe(mark);
    expect(read(path.join(repo, "_agents", item, "SKILL.md"))).toBe("shared\n");
    fs.renameSync(`${b.roots.agents}-offline`, b.roots.agents);
    b.settings.machineAlias = "mobile";
    await expect(push(opts(b))).rejects.toThrow(/alias changed/);
    member(b);
    b.settings.machineAlias = "office";
    select(a, ["studio"]);
    await push(opts(a));
    await expect(push(opts(b, { force: true }))).rejects.toThrow(/branch has moved/);
    fs.rmSync(path.join(repo, ".git/info/opencode-sync-stage-out.json"));
    await pull(opts(b));
    // No proof: even matching bytes cannot be withdrawn from an unowned tree.
    member(b);
  }, 45000);

  it("leaves an independent installer junction alone but refuses any unexpected link", async () => {
    const a = machine("studio");
    select(a, ["studio"]);
    write(config(a), "{}");
    const target = path.join(sandbox, "owned-outside");
    write(path.join(target, "SKILL.md"), "installer content");
    const link = path.join(a.roots.agents, "solo");
    fs.symlinkSync(target, link, "junction");
    write(skill(a), "normal");
    await push(opts(a));
    await pull(opts(a, { force: true }));
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(read(path.join(target, "SKILL.md"))).toBe("installer content");
    expect(tracked(a)).not.toContain("solo/");
    expect(tracked(a)).toContain(`${item}/SKILL.md`);
    fs.symlinkSync(target, path.join(a.roots.agents, "unexpected"), "junction");
    await expect(push(opts(a))).rejects.toThrow(/symlink\/junction/);
  }, 30000);

  it("withdraws exact non-UTF8 attachments and protects byte-only edits to -text files", async () => {
    const a = machine("studio");
    const b = machine("office");
    select(a, ["studio", "office"]);
    author(a);
    const attachment = (m: Machine, store: (m: Machine) => string) =>
      path.join(path.dirname(store(m)), "sample.dat");
    for (const store of [skill, bundled]) {
      write(path.join(path.dirname(store(a)), ".gitattributes"), "*.dat -text\n");
      fs.writeFileSync(attachment(a, store), Buffer.from([0xff, 0x41, 13, 10]));
    }
    await push(opts(a));
    await pull(opts(b));
    fs.writeFileSync(attachment(b, bundled), Buffer.from([0xfe, 0x41, 13, 10]));
    select(a, ["studio"]);
    await push(opts(a));
    await pull(opts(b));
    expect(fs.existsSync(skill(b))).toBe(false);
    expect(fs.existsSync(attachment(b, skill))).toBe(false);
    expect(read(bundled(b))).toBe("built in\n");
    expect(fs.readFileSync(attachment(b, bundled))).toEqual(Buffer.from([0xfe, 0x41, 13, 10]));
  }, 45000);

  it("keeps a customized skill intact when only an attachment was edited or added", async () => {
    const a = machine("studio");
    const b = machine("office");
    select(a, ["studio", "office"]);
    author(a);
    const note = (m: Machine) => path.join(m.roots.agents, item, "notes", "readme.md");
    write(note(a), "original\n");
    await push(opts(a));
    await pull(opts(b));
    write(note(b), "personal\n");
    write(path.join(path.dirname(bundled(b)), "custom.txt"), "personal\n");
    select(a, ["studio"]);
    await push(opts(a));
    await pull(opts(b, { force: true }));
    expect(read(skill(b))).toBe("shared\n");
    expect(read(note(b))).toBe("personal\n");
    expect(read(bundled(b))).toBe("built in\n");
    expect(parseJsonc(read(lock(b))).skills[item]).toEqual({ version: "shared" });
    expect(data(b).mcp.servers[item]).toBeUndefined();
    await push(opts(b));
    expect(
      git(["show", `origin/main:_agents/${item}/notes/readme.md`], { cwd: repoDir(b.roots) })
        .stdout,
    ).toBe("original");
  }, 45000);
});

describe("manifest rules", () => {
  const rules = parseRules(DEFAULT_MANIFEST);

  it("lists what OpenCode reads and nothing else", () => {
    expect(isIncluded(rules, "opencode.jsonc")).toBe(true);
    expect(isIncluded(rules, "AGENTS.md")).toBe(true);
    expect(isIncluded(rules, "agents/review.md")).toBe(true);
    expect(isIncluded(rules, "plugins/x/index.ts")).toBe(true);
    expect(isIncluded(rules, "notes/AGENTS.md")).toBe(false);
    expect(isIncluded(rules, "scripts/helper.py")).toBe(false);
    expect(isIncluded(rules, "service.json")).toBe(false);
    expect(isIncluded(rules, "plugins/node_modules/x/index.js")).toBe(false);
  });

  it("lets a later rule win, and anchors every pattern at the root", () => {
    const r = parseRules([...DEFAULT_MANIFEST, "-agents/scratch/", "+lab/**/*.py", "scripts/"]);
    expect(isIncluded(r, "agents/scratch/x.md")).toBe(false);
    expect(isIncluded(r, "agents/keep.md")).toBe(true);
    expect(isIncluded(r, "lab/a/b/c.py")).toBe(true);
    expect(isIncluded(r, "lab/a/b/c.js")).toBe(false);
    expect(isIncluded(r, "scripts/run.sh")).toBe(true);
    expect(isIncluded(r, "x/scripts/run.sh")).toBe(false);
  });

  it("reports unlisted root entries, not excluded ones", () => {
    const root = path.join(sandbox, "cfg");
    write(path.join(root, "opencode.jsonc"), "{}");
    write(path.join(root, "scripts", "helper.py"), "x");
    write(path.join(root, "notes.txt"), "x");
    write(path.join(root, "agents", "scratch", "x.md"), "x");
    const r = parseRules([...DEFAULT_MANIFEST, "-agents/scratch/"]);
    expect(listUnlisted(root, r)).toEqual(["notes.txt", "scripts/"]);
  });

  it("keeps what a 3.x repository shared beyond the default", () => {
    expect(
      legacyExtras(["opencode.jsonc", "AGENTS.md", "agents/", "scripts/", "notes.txt"]),
    ).toEqual(["+notes.txt", "+scripts/"]);
  });
});

describe("separate working copy", () => {
  it("never makes the config folder a repository, and leaves unlisted files alone", async () => {
    const a = machine("alpha");
    write(path.join(a.roots.config, "opencode.jsonc"), '{ "model": "a" }\n');
    write(path.join(a.roots.config, "agents", "review.md"), "review\n");
    write(path.join(a.roots.config, "scripts", "helper.py"), "local tool\n");
    await push(opts(a));

    expect(fs.existsSync(path.join(a.roots.config, ".git"))).toBe(false);
    expect(fs.existsSync(path.join(a.roots.config, ".gitignore"))).toBe(false);
    const files = tracked(a);
    expect(files).toContain("opencode.jsonc");
    expect(files).toContain("agents/review.md");
    expect(files).not.toContain("scripts/helper.py");
    expect(status(opts(a)).unlisted).toEqual(["scripts/"]);

    const b = machine("beta");
    write(path.join(b.roots.config, "scripts", "helper.py"), "b's own tool\n");
    await pull(opts(b));
    expect(read(path.join(b.roots.config, "agents", "review.md"))).toBe("review\n");
    expect(read(path.join(b.roots.config, "scripts", "helper.py"))).toBe("b's own tool\n");
  });

  it("shares a path once the manifest lists it", async () => {
    const a = machine("alpha");
    write(path.join(a.roots.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.roots.config, "scripts", "helper.py"), "shared tool\n");
    await push(opts(a));
    write(
      path.join(repoDir(a.roots), MANIFEST_FILE),
      [...DEFAULT_MANIFEST, "+scripts/", ""].join("\n"),
    );
    await push(opts(a));
    expect(tracked(a)).toContain("scripts/helper.py");
    expect(tracked(a)).toContain(MANIFEST_FILE);

    const b = machine("beta");
    await pull(opts(b));
    expect(read(path.join(b.roots.config, "scripts", "helper.py"))).toBe("shared tool\n");
  });

  it("keeps overrides out of the repository and in the live file", async () => {
    const a = machine("alpha");
    write(path.join(a.roots.config, "opencode.jsonc"), '{ "model": "shared" }\n');
    await push(opts(a));

    const b = machine("beta");
    write(overridesPath(b.roots.config), '{ "model": "mine" }\n');
    await pull(opts(b));
    expect(JSON.parse(read(path.join(b.roots.config, "opencode.jsonc"))).model).toBe("mine");
    await push(opts(b));
    const shared = git(["show", "origin/main:opencode.jsonc"], { cwd: repoDir(b.roots) }).stdout;
    expect(JSON.parse(shared).model).toBe("shared");
    expect(status(opts(b)).dirty).toBe(0);
  });

  it("deletes a listed file that was removed locally, and never one it never wrote", async () => {
    const a = machine("alpha");
    write(path.join(a.roots.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.roots.config, "agents", "old.md"), "old\n");
    await push(opts(a));

    fs.rmSync(path.join(a.roots.config, "agents", "old.md"));
    await push(opts(a));
    expect(tracked(a)).not.toContain("agents/old.md");

    const b = machine("beta");
    write(path.join(b.roots.config, "agents", "mine.md"), "mine\n");
    await pull(opts(b));
    expect(read(path.join(b.roots.config, "agents", "mine.md"))).toBe("mine\n");
  });

  it("keeps a local edit made while another machine changed the same file", async () => {
    const a = machine("alpha");
    write(path.join(a.roots.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.roots.config, "AGENTS.md"), "base\n");
    await push(opts(a));
    const b = machine("beta");
    await pull(opts(b));

    write(path.join(a.roots.config, "agents", "a.md"), "from a\n");
    await push(opts(a));
    write(path.join(b.roots.config, "AGENTS.md"), "edited on b\n");
    await push(opts(b));
    expect(read(path.join(b.roots.config, "AGENTS.md"))).toBe("edited on b\n");
    expect(read(path.join(b.roots.config, "agents", "a.md"))).toBe("from a\n");
  });
});

describe("upgrade from 3.x", () => {
  /** A 3.x machine: the config folder is the worktree and holds the settings. */
  function make3x(name: string): Roots {
    const base = path.join(sandbox, name);
    const roots: Roots = {
      config: path.join(base, ".config", "opencode"),
      data: path.join(base, "data"),
      state: path.join(base, "state"),
      agents: path.join(base, "agents", "skills"),
      cache: path.join(base, "cache"),
    };
    for (const dir of Object.values(roots)) fs.mkdirSync(dir, { recursive: true });
    const c = roots.config;
    const run = (...args: string[]) => execFileSync("git", args, { cwd: c, stdio: "pipe" });
    run("init", "-q", "-b", "main");
    run("config", "user.email", "t@t");
    run("config", "user.name", "t");
    write(path.join(c, "opencode.jsonc"), '{ "model": "x" }\n');
    write(path.join(c, "AGENTS.md"), "rules\n");
    write(path.join(c, "scripts", "run.sh"), "echo\n");
    write(path.join(c, "_agents", "s1", "SKILL.md"), "skill\n");
    write(path.join(c, ".gitignore"), "opencode-sync.jsonc\n");
    // 3.x always wrote this, so checkouts are LF on every platform.
    write(path.join(c, ".gitattributes"), DEFAULT_GITATTRIBUTES);
    run("add", "-A");
    run("commit", "-qm", "3.x");
    write(
      path.join(c, "opencode-sync.jsonc"),
      JSON.stringify({ repo: { url: remote }, machineAlias: name }),
    );
    write(path.join(c, "opencode-sync.overrides.jsonc"), '{ "model": "local" }\n');
    write(path.join(c, "notes.txt"), "never shared\n");
    return roots;
  }

  it("moves the repository and settings, keeps what 3.x shared, and touches no config", () => {
    const roots = make3x("old");
    expect(needsMigration(roots)).toBe(true);
    const result = migrateFrom3x(roots);

    expect(result?.movedRepository).toBe(true);
    expect(result?.manifestWritten).toEqual(["+scripts/"]);
    const repo = repoDir(roots);
    expect(fs.existsSync(path.join(repo, ".git"))).toBe(true);
    expect(fs.existsSync(path.join(roots.config, ".git"))).toBe(false);
    expect(read(path.join(repo, "_agents", "s1", "SKILL.md"))).toBe("skill\n");
    expect(read(path.join(repo, "AGENTS.md"))).toBe("rules\n");
    expect(read(path.join(repo, MANIFEST_FILE))).toContain("+scripts/");
    // The live config is untouched.
    expect(read(path.join(roots.config, "AGENTS.md"))).toBe("rules\n");
    expect(read(path.join(roots.config, "notes.txt"))).toBe("never shared\n");
    // Settings moved; the 3.x files are kept in recovery, not lost.
    expect(fs.existsSync(path.join(roots.config, "opencode-sync.jsonc"))).toBe(false);
    expect(loadSettings(roots.config).machineAlias).toBe("old");
    expect(read(overridesPath(roots.config))).toContain("local");
    expect(
      listRecovery(roots).some((d) => fs.existsSync(path.join(d, "opencode-sync.jsonc"))),
    ).toBe(true);
    expect(needsMigration(roots)).toBe(false);
  });

  it("undoes everything when the move cannot finish", () => {
    const roots = make3x("stuck");
    // Something else already occupies the new working copy.
    write(path.join(repoDir(roots), "keep.txt"), "x");
    expect(() => migrateFrom3x(roots)).toThrow(/undone/);
    expect(fs.existsSync(path.join(roots.config, ".git"))).toBe(true);
    expect(fs.existsSync(path.join(roots.config, "opencode-sync.jsonc"))).toBe(true);
    expect(fs.existsSync(settingsPath(roots.config))).toBe(false);
    expect(fs.existsSync(path.join(toolRoot(roots), ".migrating"))).toBe(false);
  });

  it("syncs normally right after the upgrade", async () => {
    const a = machine("alpha");
    write(path.join(a.roots.config, "opencode.jsonc"), '{ "model": "x" }\n');
    await push(opts(a));
    const roots = make3x("old");
    execFileSync("git", ["remote", "add", "origin", remote], { cwd: roots.config, stdio: "pipe" });
    execFileSync("git", ["fetch", "-q", "origin"], { cwd: roots.config, stdio: "pipe" });
    const result = await pull({ roots, reporter: new CollectingReporter(), force: true });
    expect(result.action).toBe("pull");
    expect(fs.existsSync(path.join(repoDir(roots), ".git"))).toBe(true);
    expect(read(path.join(roots.config, "notes.txt"))).toBe("never shared\n");
  });
});

describe("preview releases", () => {
  it("orders a preview before its stable release", () => {
    expect(compareVersions("4.0.0-beta.1", "3.4.0")).toBe(1);
    expect(compareVersions("4.0.0", "4.0.0-beta.2")).toBe(1);
    expect(compareVersions("4.0.0-beta.2", "4.0.0-beta.1")).toBe(1);
  });
});
