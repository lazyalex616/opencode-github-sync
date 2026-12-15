import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { git } from "../src/core/git.js";
import { getRoots, repoDirFor } from "../src/core/paths.js";
import { CollectingReporter } from "../src/core/reporter.js";
import {
  DEFAULT_SETTINGS,
  type Settings,
  overridesPath,
  settingsPath,
} from "../src/core/settings.js";
import { pull, push, status } from "../src/core/sync.js";
import { measureCycle } from "../src/core/timings.js";

/**
 * End-to-end coverage against a real git remote.
 *
 * A bare repository on disk behaves exactly like GitHub for everything the sync
 * logic does — fetch, push, force-with-lease, rebase — while keeping the test
 * offline and fast. Two separate "machines" are simulated by pointing the
 * environment overrides at two directory trees.
 */

let sandbox: string;
let remote: string;

interface Machine {
  config: string;
  data: string;
  state: string;
  agents: string;
  cache: string;
}

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ogs-sync-"));
  remote = path.join(sandbox, "remote.git");
  execFileSync("git", ["init", "--bare", "-b", "main", remote], { stdio: "pipe" });
});

afterEach(() => {
  clearEnv();
  fs.rmSync(sandbox, { recursive: true, force: true });
});

function makeMachine(name: string): Machine {
  const base = path.join(sandbox, name);
  const machine: Machine = {
    config: path.join(base, "config"),
    data: path.join(base, "data"),
    state: path.join(base, "state"),
    agents: path.join(base, "agents", "skills"),
    cache: path.join(base, "cache"),
  };
  for (const dir of Object.values(machine)) fs.mkdirSync(dir, { recursive: true });
  return machine;
}

function useMachine(machine: Machine): void {
  process.env.SYNC_CONFIG_ROOT = machine.config;
  process.env.SYNC_DATA_ROOT = machine.data;
  process.env.SYNC_STATE_ROOT = machine.state;
  process.env.SYNC_AGENTS_ROOT = machine.agents;
  process.env.SYNC_CACHE_ROOT = machine.cache;
  process.env.SYNC_REMOTE_URL = remote;
}

function clearEnv(): void {
  for (const key of [
    "SYNC_CONFIG_ROOT",
    "SYNC_DATA_ROOT",
    "SYNC_STATE_ROOT",
    "SYNC_AGENTS_ROOT",
    "SYNC_CACHE_ROOT",
    "SYNC_REMOTE_URL",
    "OPENCODE_SYNC_HOST_ALIAS",
    "SYNC_HOME",
  ]) {
    delete process.env[key];
  }
}

const settings = (patch: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  ...patch,
  repo: { ...DEFAULT_SETTINGS.repo, url: remote, ...(patch.repo ?? {}) },
  sessions: { ...DEFAULT_SETTINGS.sessions, ...(patch.sessions ?? {}) },
});

const write = (file: string, content: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};

const read = (file: string): string => fs.readFileSync(file, "utf8");

/** The machine's git working copy (4.0: in the tool's home, not the config dir). */
const repo = (m: Machine): string => repoDirFor(m.config);
/** The machine's overrides file (4.0: in the tool's home). */
const overridesFile = (m: Machine): string => overridesPath(m.config);
const tracked = (m: Machine): string =>
  execFileSync("git", ["ls-files"], { cwd: repo(m), encoding: "utf8" });

describe("push and pull", () => {
  it("retires the last shared skill without resurrecting it or removing local edits", async () => {
    const a = makeMachine("owner");
    const b = makeMachine("peer");
    useMachine(a);
    write(path.join(a.agents, "gone", "SKILL.md"), "shared\n");
    write(path.join(a.agents, "edited", "SKILL.md"), "shared\n");
    await push({ settings: settings() });
    useMachine(b);
    await pull({ settings: settings() });
    write(path.join(b.agents, "mine", "SKILL.md"), "not yet pushed\n");
    write(path.join(b.agents, "edited", "SKILL.md"), "my edit\n");
    useMachine(a);
    fs.rmSync(path.join(a.agents, "gone"), { recursive: true });
    fs.rmSync(path.join(a.agents, "edited"), { recursive: true });
    await push({ settings: settings() });
    useMachine(b);
    await pull({ settings: settings() });
    expect(fs.existsSync(path.join(b.agents, "gone"))).toBe(false);
    expect(read(path.join(b.agents, "edited", "SKILL.md"))).toBe("my edit\n");
    expect(read(path.join(b.agents, "mine", "SKILL.md"))).toBe("not yet pushed\n");
    await push({ settings: settings() });
    expect(tracked(b)).not.toContain("_agents/gone/");
  });

  it("keeps scoped skills, files and MCP keys between two peers across a third peer's push", async () => {
    const a = makeMachine("owner");
    const b = makeMachine("outside");
    const c = makeMachine("peer");
    const own = settings({ machineAlias: "owner" });
    const outside = settings({ machineAlias: "outside" });
    const file = "opencode.jsonc";
    const tool = path.join("desk", "SKILL.md");
    useMachine(a);
    write(
      path.join(a.config, file),
      `{\n// keep this\n"model":"a","mcp":{"servers":{"desk.tool":{"disabled":true}}}}\n`,
    );
    write(path.join(a.agents, tool), "desk\n");
    write(path.join(a.config, "commands", "desk.md"), "desk\n");
    await push({ settings: own });
    write(
      path.join(repo(a), "opencode-sync.policy.jsonc"),
      JSON.stringify({
        groups: { desks: ["owner", "peer"] },
        scopes: {
          work: {
            machines: ["@desks"],
            skills: ["desk"],
            paths: ["commands/desk.md"],
            keys: { [file]: [["mcp", "servers", "desk.tool"]] },
          },
        },
      }),
    );
    await push({ settings: own });
    useMachine(b);
    await pull({ settings: outside });
    const visible = read(path.join(b.config, file));
    expect(visible).toContain("// keep this");
    expect(visible).not.toContain("desk.tool");
    expect(fs.existsSync(path.join(b.agents, tool))).toBe(false);
    expect(fs.existsSync(path.join(b.config, "commands", "desk.md"))).toBe(false);
    write(path.join(b.config, file), visible.replace('"a"', '"b"'));
    await push({ settings: outside });
    await pull({ settings: outside, force: true });
    expect(read(path.join(b.config, file))).not.toContain("desk.tool");
    useMachine(c);
    await pull({ settings: settings({ machineAlias: "peer" }) });
    expect(read(path.join(c.config, file))).toContain("desk.tool");
    expect(read(path.join(c.config, file))).toContain('"b"');
    expect(read(path.join(c.agents, tool))).toBe("desk\n");
    expect(read(path.join(c.config, "commands", "desk.md"))).toBe("desk\n");
  });

  it("withdraws an existing skill and MCP registration, then restores them on rejoin", async () => {
    const a = makeMachine("owner");
    const b = makeMachine("peer");
    const own = settings({ machineAlias: "owner" });
    const peer = settings({ machineAlias: "peer" });
    const tool = path.join("desk", "SKILL.md");
    const file = "opencode.jsonc";
    useMachine(a);
    write(path.join(a.config, file), '{"mcp":{"servers":{"desk":{"disabled":true}}}}');
    write(path.join(a.agents, tool), "original\n");
    await push({ settings: own });
    useMachine(b);
    await pull({ settings: peer });
    for (const joined of [false, true]) {
      useMachine(a);
      write(
        path.join(repo(a), "opencode-sync.policy.jsonc"),
        JSON.stringify({
          scopes: {
            desk: {
              machines: joined ? ["owner", "peer"] : ["owner"],
              skills: ["desk"],
              keys: { [file]: [["mcp", "servers", "desk"]] },
            },
          },
        }),
      );
      await push({ settings: own });
      useMachine(b);
      await pull({ settings: peer });
      expect(fs.existsSync(path.join(b.agents, tool))).toBe(joined);
      expect(read(path.join(b.config, file)).includes('"desk"')).toBe(joined);
      await push({ settings: peer });
      expect(tracked(b)).toContain("_agents/desk/SKILL.md");
    }
  });

  it("moves configuration from one machine to another", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), '{ "model": "shared" }\n');
    write(path.join(a.config, "command", "hello.md"), "hi\n");
    write(path.join(a.agents, "my-skill", "SKILL.md"), "skill\n");

    const pushed = await push({
      settings: settings(),
      roots: getRoots(),
      reporter: new CollectingReporter(),
    });
    expect(pushed.changed).toBe(true);

    const b = makeMachine("b");
    useMachine(b);
    const pulled = await pull({
      settings: settings(),
      roots: getRoots(),
      reporter: new CollectingReporter(),
    });
    expect(pulled.changed).toBe(true);

    expect(read(path.join(b.config, "opencode.jsonc"))).toContain("shared");
    expect(read(path.join(b.config, "command", "hello.md"))).toBe("hi\n");
    expect(read(path.join(b.agents, "my-skill", "SKILL.md"))).toBe("skill\n");
  });

  it("reports no changes on a second push", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");

    await push({ settings: settings(), roots: getRoots() });
    const records: string[] = [];
    const again = await measureCycle(
      (line) => records.push(line),
      () => push({ settings: settings(), roots: getRoots() }),
    );

    expect(again.changed).toBe(false);
    expect(again.message).toMatch(/up to date/i);
    const cycle = JSON.parse(records[0]?.slice(6) ?? "{}");
    expect(cycle.outcome).toBe("unchanged");
    expect(cycle.git["ls-remote"].calls).toBe(1);
    expect(cycle.git.fetch).toBeUndefined();
    expect(cycle.git.push).toBeUndefined();
    expect(records.join("")).not.toContain(sandbox);
  });

  it("propagates a deletion", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.config, "command", "temp.md"), "temp\n");
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });
    expect(fs.existsSync(path.join(b.config, "command", "temp.md"))).toBe(true);

    useMachine(a);
    fs.rmSync(path.join(a.config, "command", "temp.md"));
    await push({ settings: settings(), roots: getRoots() });

    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });
    expect(fs.existsSync(path.join(b.config, "command", "temp.md"))).toBe(false);
  });

  it("refuses to pull over unpushed local commits", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });

    // Machine A moves ahead.
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), '{ "a": 1 }\n');
    await push({ settings: settings(), roots: getRoots() });

    // Machine B commits locally without pushing.
    useMachine(b);
    write(path.join(repo(b), "opencode.jsonc"), '{ "b": 2 }\n');
    execFileSync("git", ["add", "-A"], { cwd: repo(b), stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "local"], { cwd: repo(b), stdio: "pipe" });

    await expect(pull({ settings: settings(), roots: getRoots() })).rejects.toThrow(
      /never pushed/i,
    );
  });

  it("discards local commits with force", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), '{ "shared": true }\n');
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });
    write(path.join(b.config, "opencode.jsonc"), '{ "local": true }\n');
    write(path.join(repo(b), "opencode.jsonc"), '{ "local": true }\n');
    execFileSync("git", ["add", "-A"], { cwd: repo(b), stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "local"], { cwd: repo(b), stdio: "pipe" });

    await pull({ settings: settings(), roots: getRoots(), force: true });
    expect(read(path.join(b.config, "opencode.jsonc"))).toContain("shared");
  });

  it("keeps uncommitted local edits through a pull", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.config, "command", "one.md"), "one\n");
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });

    useMachine(a);
    write(path.join(a.config, "command", "two.md"), "two\n");
    await push({ settings: settings(), roots: getRoots() });

    useMachine(b);
    write(path.join(b.config, "command", "scratch.md"), "mine\n");
    await pull({ settings: settings(), roots: getRoots() });

    expect(read(path.join(b.config, "command", "two.md"))).toBe("two\n");
    expect(read(path.join(b.config, "command", "scratch.md"))).toBe("mine\n");
  });

  it("never commits the SQLite database", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.data, "opencode.db"), "PRETEND-BINARY");
    write(path.join(a.data, "opencode.db-wal"), "WAL");
    await push({ settings: settings(), roots: getRoots() });

    expect(tracked(a)).not.toMatch(/opencode\.db/);
  });

  it("keeps credentials out of the repository unless enabled", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.data, "auth.json"), '{ "token": "secret" }');

    await push({ settings: settings(), roots: getRoots() });
    expect(tracked(a)).not.toMatch(/auth\.json/);

    await push({ settings: settings({ includeCredentials: true }), roots: getRoots() });
    expect(tracked(a)).toMatch(/_data\/auth\.json/);
  });

  it("removes credentials from the repository when the option is turned off", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.data, "auth.json"), '{ "token": "secret" }');
    await push({ settings: settings({ includeCredentials: true }), roots: getRoots() });

    await push({ settings: settings({ includeCredentials: false }), roots: getRoots() });
    expect(tracked(a)).not.toMatch(/auth\.json/);
  });

  it("reports changes without writing anything in dry-run mode", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");

    const dry = await push({ settings: settings(), roots: getRoots(), dryRun: true });
    expect(dry.changed).toBe(true);

    expect(fs.existsSync(repo(a))).toBe(false);
    expect(git(["rev-parse", "--verify", "HEAD"], { cwd: remote }).ok).toBe(false);
  });

  it("does not adopt or write out a remote on the first pull or push preview", async () => {
    const a = makeMachine("owner");
    useMachine(a);
    write(path.join(a.config, "notes.md"), "remote");
    write(path.join(a.agents, "shared", "SKILL.md"), "remote");
    await push({ settings: settings(), roots: getRoots() });
    const b = makeMachine("new");
    useMachine(b);
    write(path.join(b.config, "notes.md"), "local");
    for (const action of [pull, push]) {
      const result = await action({ settings: settings(), roots: getRoots(), dryRun: true });
      expect(result.message).toContain("Would link");
      expect(result.restartRequired).toBe(false);
      expect(read(path.join(b.config, "notes.md"))).toBe("local");
      expect(fs.readdirSync(b.agents)).toEqual([]);
      expect(fs.existsSync(repo(b))).toBe(false);
    }
    await pull({ settings: settings(), roots: getRoots() });
    expect(read(path.join(b.config, "notes.md"))).toBe("remote");
  }, 30000);

  it("isolates outgoing staging and incoming fetch from the linked checkout", async () => {
    const a = makeMachine("owner");
    useMachine(a);
    write(path.join(a.config, "notes.md"), "remote");
    await push({ settings: settings(), roots: getRoots() });
    const b = makeMachine("second");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });
    write(path.join(b.config, "other.md"), "new remote file");
    await push({ settings: settings(), roots: getRoots() });
    useMachine(a);
    const r = repo(a);
    write(path.join(a.config, "notes.md"), "mine");
    write(path.join(r, "local.md"), "staged");
    expect(git(["add", "local.md"], { cwd: r }).ok).toBe(true);
    write(path.join(r, "local.md"), "unstaged");
    const info = () => ({
      head: git(["rev-parse", "HEAD", "origin/main"], { cwd: r }).stdout,
      index: fs.readFileSync(path.join(r, ".git/index")),
      fetch: fs.readFileSync(path.join(r, ".git/FETCH_HEAD")),
      pending: read(path.join(r, "local.md")),
      checkedOut: read(path.join(r, "notes.md")),
    });
    const before = info();
    const args = { settings: settings(), roots: getRoots(), dryRun: true };
    expect((await push(args)).files.map((f) => f.path)).toContain("notes.md");
    expect((await pull(args)).files.map((f) => f.path)).toContain("other.md");
    expect(info()).toEqual(before);
    expect(read(path.join(a.config, "notes.md"))).toBe("mine");
    expect(fs.existsSync(path.join(a.config, "other.md"))).toBe(false);
  }, 30000);
});

describe("per-machine overrides", () => {
  it("keeps an overridden key local and preserves the shared value", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), '{ "model": "shared-model", "theme": "dark" }\n');
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    write(overridesFile(b), '{ "model": "local-model" }\n');
    await pull({ settings: settings(), roots: getRoots() });

    // The override wins locally.
    const effective = JSON.parse(read(path.join(b.config, "opencode.jsonc")));
    expect(effective.model).toBe("local-model");
    expect(effective.theme).toBe("dark");

    // Pushing from B must not leak the local model back to the shared repo.
    await push({ settings: settings(), roots: getRoots() });

    useMachine(a);
    await pull({ settings: settings(), roots: getRoots() });
    expect(JSON.parse(read(path.join(a.config, "opencode.jsonc"))).model).toBe("shared-model");
  });

  it("leaves the effective config on disk after a push", async () => {
    // Staging rewrites the config into its shareable form. If that were left
    // behind, pushing would silently strip the machine's own settings.
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), '{ "model": "shared" }\n');
    await push({ settings: settings(), roots: getRoots() });

    write(overridesFile(a), '{ "model": "mine" }\n');
    write(path.join(a.config, "opencode.jsonc"), '{ "model": "mine" }\n');
    await push({ settings: settings(), roots: getRoots() });

    expect(JSON.parse(read(path.join(a.config, "opencode.jsonc"))).model).toBe("mine");
    const committed = execFileSync("git", ["show", "HEAD:opencode.jsonc"], {
      cwd: repo(a),
      encoding: "utf8",
    });
    expect(JSON.parse(committed).model).toBe("shared");
  });

  it("leaves the config untouched when no overrides exist", async () => {
    const a = makeMachine("a");
    useMachine(a);
    const original = '{\n  // a comment survives\n  "model": "shared",\n}\n';
    write(path.join(a.config, "opencode.jsonc"), original);
    await push({ settings: settings(), roots: getRoots() });

    expect(read(path.join(a.config, "opencode.jsonc"))).toBe(original);
  });

  it("never commits the overrides or settings files", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(settingsPath(a.config), '{ "repo": {} }\n');
    write(overridesFile(a), '{ "x": 1 }\n');
    // Leftover 3.x names in the config folder are never config either.
    write(path.join(a.config, "opencode-sync.overrides.jsonc"), '{ "x": 1 }\n');
    write(path.join(a.config, "opencode-sync.jsonc"), '{ "repo": {} }\n');
    await push({ settings: settings(), roots: getRoots() });

    const files = tracked(a);
    expect(files).not.toMatch(/overrides\.jsonc/);
    expect(files).not.toMatch(/opencode-sync\.jsonc|machine\.jsonc/);
  });
});

describe("pushing onto remote work", () => {
  const skill = (m: Machine, name: string) => path.join(m.agents, name, "SKILL.md");

  it("writes rebased skills out and never deletes them on the next push", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });

    // A installs skill X and publishes it.
    useMachine(a);
    write(skill(a, "x"), "x\n");
    await push({ settings: settings(), roots: getRoots() });

    // B has its own unpublished skill Y and pushes, rebasing onto A.
    useMachine(b);
    write(skill(b, "y"), "y\n");
    const rebased = await push({ settings: settings(), roots: getRoots() });
    expect(rebased.changed).toBe(true);
    expect(read(skill(b, "x"))).toBe("x\n");
    expect(read(skill(b, "y"))).toBe("y\n");

    // A second push from B must not stage X as deleted.
    write(path.join(b.config, "command", "b.md"), "b\n");
    await push({ settings: settings(), roots: getRoots() });
    expect(tracked(b)).toMatch(/_agents\/x\/SKILL\.md/);
    expect(tracked(b)).toMatch(/_agents\/y\/SKILL\.md/);

    useMachine(a);
    await pull({ settings: settings(), roots: getRoots() });
    for (const m of [a, b]) {
      expect(read(skill(m, "x"))).toBe("x\n");
      expect(read(skill(m, "y"))).toBe("y\n");
    }
    expect(tracked(a)).toMatch(/_agents\/x\/SKILL\.md/);
    expect(tracked(a)).toMatch(/_agents\/y\/SKILL\.md/);
  });

  it("fast-forwards and writes out remote work when nothing local changed", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });

    useMachine(a);
    write(skill(a, "x"), "x\n");
    await push({ settings: settings(), roots: getRoots() });

    useMachine(b);
    const result = await push({ settings: settings(), roots: getRoots() });
    expect(result.changed).toBe(true);
    expect(read(skill(b, "x"))).toBe("x\n");
  });

  it("finishes an interrupted write-out on the next pull", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });

    useMachine(a);
    write(skill(a, "x"), "x\n");
    await push({ settings: settings(), roots: getRoots() });

    // Simulate a push that integrated A's commit but stopped before stage-out.
    useMachine(b);
    execFileSync("git", ["pull", "--rebase", "origin", "main"], { cwd: repo(b), stdio: "pipe" });
    expect(fs.existsSync(skill(b, "x"))).toBe(false);

    await pull({ settings: settings(), roots: getRoots() });
    expect(read(skill(b, "x"))).toBe("x\n");
  });
});

describe("extra paths", () => {
  const useHome = (m: Machine): string => {
    const home = path.join(path.dirname(m.config), "home");
    fs.mkdirSync(home, { recursive: true });
    process.env.SYNC_HOME = home;
    return home;
  };

  it("keeps the shared copy when a machine does not have the source", async () => {
    const extra = settings({ extraPaths: [".tool/config.json"] });
    const a = makeMachine("a");
    useMachine(a);
    const homeA = useHome(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(homeA, ".tool", "config.json"), '{ "key": 1 }\n');
    await push({ settings: extra, roots: getRoots() });

    // B never had the tool installed and pushes its own change.
    const b = makeMachine("b");
    useMachine(b);
    const homeB = useHome(b);
    await pull({ settings: settings(), roots: getRoots() });
    write(path.join(b.config, "command", "b.md"), "b\n");
    await push({ settings: extra, roots: getRoots() });
    expect(fs.existsSync(path.join(homeB, ".tool", "config.json"))).toBe(false);
    expect(tracked(b)).toMatch(/_extra\/tool_config\.json/);

    const c = makeMachine("c");
    useMachine(c);
    const homeC = useHome(c);
    await pull({ settings: extra, roots: getRoots() });
    expect(read(path.join(homeC, ".tool", "config.json"))).toBe('{ "key": 1 }\n');
  });

  it("writes a file entry without touching its siblings", async () => {
    const extra = settings({ extraPaths: [".tool/config.json"] });
    const a = makeMachine("a");
    useMachine(a);
    const homeA = useHome(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(homeA, ".tool", "config.json"), "shared\n");
    await push({ settings: extra, roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    const homeB = useHome(b);
    write(path.join(homeB, ".tool", "runtime.db"), "local\n");
    await pull({ settings: extra, roots: getRoots() });
    expect(read(path.join(homeB, ".tool", "config.json"))).toBe("shared\n");
    expect(read(path.join(homeB, ".tool", "runtime.db"))).toBe("local\n");
  });

  it("writes a directory entry without deleting local-only files", async () => {
    const extra = settings({ extraPaths: [".tool"] });
    const a = makeMachine("a");
    useMachine(a);
    const homeA = useHome(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(homeA, ".tool", "config.json"), "shared\n");
    await push({ settings: extra, roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    const homeB = useHome(b);
    write(path.join(homeB, ".tool", "cache", "runtime.db"), "local\n");
    await pull({ settings: extra, roots: getRoots() });
    expect(read(path.join(homeB, ".tool", "config.json"))).toBe("shared\n");
    expect(read(path.join(homeB, ".tool", "cache", "runtime.db"))).toBe("local\n");
  });
});

describe("status", () => {
  it("reports an unconfigured machine", () => {
    const a = makeMachine("a");
    useMachine(a);
    delete process.env.SYNC_REMOTE_URL;
    const result = status({ settings: { ...DEFAULT_SETTINGS }, roots: getRoots() });
    expect(result.configured).toBe(false);
  });

  it("does not report the override difference as uncommitted work", async () => {
    // The config on disk always differs from the committed version once
    // overrides are in use. Reporting that as pending work would show a warning
    // that the user can never clear.
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), '{ "model": "shared", "theme": "dark" }\n');
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    write(overridesFile(b), '{ "model": "mine" }\n');
    await pull({ settings: settings(), roots: getRoots() });

    // The live file carries the override; the working copy keeps the shared form.
    expect(JSON.parse(read(path.join(b.config, "opencode.jsonc"))).model).toBe("mine");
    const porcelain = execFileSync("git", ["status", "--porcelain"], {
      cwd: repo(b),
      encoding: "utf8",
    });
    expect(porcelain.trim()).toBe("");

    expect(status({ settings: settings(), roots: getRoots() }).dirty).toBe(0);
  });

  it("still reports a real edit made alongside an override", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), '{ "model": "shared", "theme": "dark" }\n');
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    write(overridesFile(b), '{ "model": "mine" }\n');
    await pull({ settings: settings(), roots: getRoots() });

    // A change to a key the overrides do not claim is genuine pending work.
    write(path.join(b.config, "opencode.jsonc"), '{ "model": "mine", "theme": "light" }\n');
    expect(status({ settings: settings(), roots: getRoots() }).dirty).toBeGreaterThan(0);
  });

  it("reports pending incoming commits", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });

    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), '{ "next": true }\n');
    await push({ settings: settings(), roots: getRoots() });

    useMachine(b);
    const result = status({ settings: settings(), roots: getRoots() });
    expect(result.behind).toBeGreaterThan(0);
    expect(result.ahead).toBe(0);
  });
});

describe("OpenCode 2 machine files", () => {
  it("isolates runtime files in either direction including removed ancestors and force", async () => {
    const a = makeMachine("a");
    const b = makeMachine("b");
    const local = [
      "prompt-media/test.png",
      "sync-trash/entry/data",
      ".skill-upstream-snapshot.json",
      ".autosync-state.json",
      ".gemini-cli-check.json",
      ".terminal-font-check.json",
      "startup-sync-toast.json",
      "latest/tui/tabs.json",
      "misc/locks/session.lock",
      "misc/pty/record",
      "gemini-api-download/pending",
    ];
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    for (const rel of local) write(path.join(a.state, rel), "machine-a");
    write(path.join(a.state, "model.json"), "{}\n");
    write(path.join(a.agents, "example", "SKILL.md"), "text\n");
    write(path.join(a.agents, "example", "scratch", "pyvenv.cfg"), "marker\n");
    write(path.join(a.agents, "example", "scratch", "payload"), "generated\n");
    write(path.join(a.state, "kv.json"), "old-ui");
    write(path.join(a.config, "tui.json"), "old-ui");
    await push({ settings: settings() });
    expect(tracked(a)).toContain("_state/kv.json");
    expect(tracked(a)).not.toContain("scratch/");
    for (const rel of local) expect(tracked(a)).not.toContain(`_state/${rel}`);
    // A pre-upgrade peer still has a tracked media entry.
    write(path.join(repo(a), "_state/prompt-media/test.png"), "old upload");
    execFileSync("git", ["add", "-f", "_state/prompt-media/test.png"], { cwd: repo(a) });
    execFileSync("git", ["commit", "-qm", "old files"], { cwd: repo(a) });
    execFileSync("git", ["push", "-q", "origin", "main"], { cwd: repo(a) });
    useMachine(b);
    for (const rel of [...local, "kv.json"]) write(path.join(b.state, rel), "machine-b");
    write(path.join(b.config, "tui.json"), "machine-b");
    write(path.join(b.agents, "example", "cache", "pyvenv.cfg"), "machine-b");
    const options = { settings: settings({ compatibility: { v2Only: true } }) };
    for (const force of [false, true]) {
      await pull({ ...options, force });
      for (const rel of [...local, "kv.json"])
        expect(read(path.join(b.state, rel))).toBe("machine-b");
      expect(read(path.join(b.config, "tui.json"))).toBe("machine-b");
      expect(read(path.join(b.agents, "example", "cache", "pyvenv.cfg"))).toBe("machine-b");
      await push({ ...options, force });
      for (const rel of local) expect(tracked(b)).not.toContain(`_state/${rel}`);
      expect(read(path.join(repo(b), "_state/kv.json"))).toBe("old-ui");
    }
  }, 45000);
  it("never commits the service record, locks or per-machine histories", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.config, "service.json"), '{ "password": "FAKE" }\n');
    write(path.join(a.state, "service.json"), '{ "password": "FAKE" }\n');
    write(path.join(a.state, "prompt-history.jsonl"), "{}\n");
    write(path.join(a.state, "frecency.jsonl"), "{}\n");
    write(path.join(a.state, "locks", "x.lock"), "1\n");
    write(path.join(a.state, "model.json"), "{}\n");

    await push({ settings: settings(), roots: getRoots() });

    const files = tracked(a);
    expect(files).not.toMatch(/service\.json/);
    expect(files).not.toMatch(/prompt-history|frecency|locks/);
    expect(files).toMatch(/_state\/model\.json/);
    expect(read(path.join(a.config, "service.json"))).toContain("FAKE");
  });

  it("untracks machine files an older version committed, keeping the local copies", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    await push({ settings: settings(), roots: getRoots() });
    // What 3.2.0 did: the files went in with everything else.
    write(path.join(a.config, "service.json"), '{ "password": "A" }\n');
    write(path.join(repo(a), "service.json"), '{ "password": "A" }\n');
    write(path.join(repo(a), "_state", "service.json"), '{ "password": "A" }\n');
    execFileSync("git", ["add", "-f", "service.json", "_state/service.json"], { cwd: repo(a) });
    execFileSync("git", ["commit", "-qm", "old version"], { cwd: repo(a) });
    execFileSync("git", ["push", "-q", "origin", "main"], { cwd: repo(a) });

    write(path.join(a.config, "command", "x.md"), "x\n");
    await push({ settings: settings(), roots: getRoots() });

    expect(tracked(a)).not.toMatch(/service\.json/);
    expect(read(path.join(a.config, "service.json"))).toContain('"A"');
  });

  it("keeps this machine's service record when pulling a commit that still has another's", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });
    write(path.join(b.config, "service.json"), '{ "password": "B" }\n');

    useMachine(a);
    write(path.join(repo(a), "service.json"), '{ "password": "A" }\n');
    execFileSync("git", ["add", "-f", "service.json"], { cwd: repo(a) });
    execFileSync("git", ["commit", "-qm", "old version"], { cwd: repo(a) });
    execFileSync("git", ["push", "-q", "origin", "main"], { cwd: repo(a) });

    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });
    expect(read(path.join(b.config, "service.json"))).toContain('"B"');

    const c = makeMachine("c");
    useMachine(c);
    await pull({ settings: settings(), roots: getRoots() });
    expect(fs.existsSync(path.join(c.config, "service.json"))).toBe(false);
  });

  it("never writes another machine's state service record or locks", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(path.join(a.state, "model.json"), '{ "m": 1 }\n');
    await push({ settings: settings(), roots: getRoots() });
    write(path.join(repo(a), "_state", "service.json"), '{ "password": "A" }\n');
    execFileSync("git", ["add", "-f", "_state/service.json"], { cwd: repo(a) });
    execFileSync("git", ["commit", "-qm", "old version"], { cwd: repo(a) });
    execFileSync("git", ["push", "-q", "origin", "main"], { cwd: repo(a) });

    const b = makeMachine("b");
    useMachine(b);
    write(path.join(b.state, "service.json"), '{ "password": "B" }\n');
    write(path.join(b.state, "locks", "held.lock"), "1\n");
    await pull({ settings: settings(), roots: getRoots() });

    expect(read(path.join(b.state, "model.json"))).toContain('"m": 1');
    expect(read(path.join(b.state, "service.json"))).toContain('"B"');
    expect(fs.existsSync(path.join(b.state, "locks", "held.lock"))).toBe(true);
  });

  it("shares cli.json without this machine's plugin paths", async () => {
    const a = makeMachine("a");
    useMachine(a);
    write(path.join(a.config, "opencode.jsonc"), "{}\n");
    write(
      path.join(a.config, "cli.json"),
      JSON.stringify({
        theme: "tokyonight",
        plugins: [
          "file:///C:/Users/fake/.config/opencode/plugins/x-tui/tui.js",
          "some-npm-tui-plugin",
        ],
      }),
    );
    await push({ settings: settings(), roots: getRoots() });

    const b = makeMachine("b");
    useMachine(b);
    await pull({ settings: settings(), roots: getRoots() });
    const cli = JSON.parse(read(path.join(b.config, "cli.json")));
    expect(cli).toEqual({ theme: "tokyonight", plugins: ["some-npm-tui-plugin"] });
  });
});
