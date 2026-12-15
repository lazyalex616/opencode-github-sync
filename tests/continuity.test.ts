import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assessLayout } from "../src/core/assess.js";
import { defaultDeps, runAutosync } from "../src/core/autosync.js";
import {
  type FleetAdapter,
  type HandoverEvidence,
  handoverBlockers,
  preservationGates,
  resolveBinding,
} from "../src/core/fleet.js";
import { evaluateGuard } from "../src/core/guard.js";
import { parseJsonc } from "../src/core/jsonc.js";
import { ensureMigrated } from "../src/core/migrate.js";
import { type Roots, repoDir, toolRoot } from "../src/core/paths.js";
import { listRecovery, pruneManagedRecovery, saveToRecovery } from "../src/core/recovery.js";
import { readStageOutMark, untrackMachineFiles } from "../src/core/repo.js";
import { silentReporter } from "../src/core/reporter.js";
import { resolvePolicy } from "../src/core/scopes.js";
import { defaultSettings, saveSettings } from "../src/core/settings.js";
import { createStageContext, stageIn, stageOut } from "../src/core/stage.js";
import { mergeStructured } from "../src/core/structured.js";
import { pull, push } from "../src/core/sync.js";
import { planRegistryMigration } from "../src/core/upstream.js";

let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "ogs-continuity-"));
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

function machine(id: string): Roots {
  const base = path.join(home, id);
  const roots = {
    config: path.join(base, "config"),
    data: path.join(base, "data"),
    state: path.join(base, "state"),
    cache: path.join(base, "cache"),
    agents: path.join(base, "agents", "skills"),
  };
  for (const dir of Object.values(roots)) fs.mkdirSync(dir, { recursive: true });
  return roots;
}

function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function git(root: string, ...args: string[]) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
}

function legacy() {
  const roots = machine("legacy");
  const c = roots.config;
  git(c, "init", "-q", "-b", "main");
  git(c, "config", "user.name", "test");
  git(c, "config", "user.email", "fixture@example.invalid");
  git(c, "remote", "add", "origin", path.join(home, "local.git"));
  write(
    path.join(c, "opencode.jsonc"),
    '{"mcp":{"servers":{"layout.preview":{"disabled":true,"command":["SYNTHETIC_PAYLOAD"]}}}}',
  );
  write(path.join(c, "notes.md"), "original\n");
  write(path.join(c, "scripts", "helper.js"), "throw new Error('must never run');");
  write(path.join(c, "memory", "local.txt"), "SYNTHETIC_PAYLOAD");
  write(path.join(c, "_agents", "example", "SKILL.md"), "skill\n");
  write(path.join(c, "_state", "prompt-media", "message.png"), "local");
  write(path.join(c, "_tool", "pref.json"), "{}");
  git(c, "add", "-A");
  git(c, "commit", "-qm", "initial");
  return roots;
}

function snapshot(root: string) {
  return fs
    .readdirSync(root, { recursive: true, encoding: "utf8" })
    .sort()
    .map((rel) => {
      const file = path.join(root, rel);
      const stat = fs.lstatSync(file);
      return [
        rel,
        stat.mtimeMs,
        stat.isFile() ? createHash("sha256").update(fs.readFileSync(file)).digest("hex") : null,
      ];
    });
}

describe("legacy assessment", () => {
  it("retains only explicitly selected, previously tracked UI preferences for a fleet", () => {
    const old = legacy();
    const roots = machine("target");
    const repo = old.config;
    const pref = (root: string, name: string) => path.join(root, "latest/tui", name);
    const mirror = path.join(repo, "_state");
    write(pref(mirror, "view.json"), "old");
    write(pref(mirror, "other.json"), "other");
    git(repo, "add", "_state");
    git(repo, "commit", "-qm", "prior preferences");
    const s = defaultSettings();
    s.includeSkills = false;
    s.compatibility = {
      fleet: true,
      preserveMetadata: true,
      v2Only: true,
      retainedTuiFiles: ["view.json", "new.json"],
    };
    for (const name of ["view.json", "new.json", "other.json", "tabs.json"]) {
      write(pref(roots.state, name), "local");
    }
    const ctx = createStageContext(repo, s, silentReporter, false, roots);
    stageIn(ctx);
    git(repo, "add", "-A");
    untrackMachineFiles(repo, true, s);
    expect(git(repo, "diff", "--cached", "--name-only")).toBe("_state/latest/tui/view.json");
    expect(fs.existsSync(pref(mirror, "new.json"))).toBe(false);
    expect(fs.existsSync(pref(mirror, "tabs.json"))).toBe(false);
    write(pref(mirror, "view.json"), "incoming");
    stageOut(ctx);
    expect(fs.readFileSync(pref(roots.state, "view.json"), "utf8")).toBe("incoming");
    for (const name of ["tabs.json", "new.json", "other.json"]) {
      expect(fs.readFileSync(pref(roots.state, name), "utf8")).toBe("local");
    }
    for (const name of ["tabs.json", "service.json", "../view.json"]) {
      s.compatibility.retainedTuiFiles = [name];
      expect(() => stageIn(ctx)).toThrow(/Invalid retained/);
    }
  });

  it("reports coverage, scoped differences and a busy owner without writing the index or running integrations", async () => {
    const roots = legacy();
    const c = roots.config;
    write(path.join(c, ".opencode-sync.lock"), "other writer");
    write(path.join(c, "notes.md"), "staged edit");
    git(c, "add", "notes.md");
    write(path.join(c, "notes.md"), "unstaged edit");
    const target = repoDir(roots);
    write(
      path.join(target, "opencode-sync.policy.jsonc"),
      '{"items":{"mcp":{"layout.preview":false},"skills":{"example":false}}}',
    );
    write(path.join(target, "notes.md"), "original\n");
    const before = snapshot(home);
    const report = assessLayout(roots);
    expect(report).toMatchObject({
      canSwitch: false,
      worktree: true,
      competing: true,
      tracked: 7,
      groups: { manifest: 2, mirrors: 1, localOnly: 1, unclassified: 3 },
      shadow: { sourceOnly: 1, different: 1, mcpExcluded: 1, skillsExcluded: 1 },
    });
    expect(report.blockers).toEqual(
      expect.arrayContaining([
        "competing-writer",
        "local-edits",
        "unclassified-content",
        "verify-integrations",
      ]),
    );
    expect(report.proposedManifest).toEqual(["+memory/", "+scripts/"]);
    expect(JSON.stringify(report)).not.toMatch(
      /SYNTHETIC_PAYLOAD|local\.git|staged edit|helper\.js/,
    );
    expect(() => ensureMigrated(roots)).toThrow(/assess/);
    await expect(push({ roots })).rejects.toThrow(/assess/);
    await expect(pull({ roots, force: true })).rejects.toThrow(/assess/);
    expect(snapshot(home)).toEqual(before);
  });

  it("does not mistake an arbitrary config-root checkout for a 3.x install", () => {
    const roots = legacy();
    write(path.join(roots.config, "opencode-sync.jsonc"), '{"repo":{"url":"file:///local"}}');
    const before = snapshot(home);
    expect(() => ensureMigrated(roots)).toThrow(/assess/);
    expect(fs.existsSync(toolRoot(roots))).toBe(false);
    expect(snapshot(home)).toEqual(before);
  });

  it("blocks a first link to a legacy branch before writing its files into a clean home", async () => {
    const old = legacy();
    const remote = path.join(home, "local.git");
    git(home, "init", "--bare", "-b", "main", remote);
    write(path.join(old.config, "scripts/autosync-config.json"), "{}");
    git(old.config, "add", "-A");
    git(old.config, "commit", "-qm", "older owner");
    git(old.config, "push", "-q", "origin", "main");
    const roots = machine("fresh");
    const settings = defaultSettings();
    settings.repo.url = remote;
    saveSettings(settings, roots.config);
    await expect(pull({ roots })).rejects.toThrow(/assess/);
    expect(fs.readdirSync(roots.config)).toEqual([]);
    expect(git(home, "--git-dir", remote, "rev-parse", "main")).toBe(
      git(old.config, "rev-parse", "HEAD"),
    );
  });
});

describe("compatibility profile", () => {
  const binding = {
    hostname: "desktop",
    fingerprint: "example-fingerprint",
    alias: "desk",
    automatic: true,
  };
  function proof(head: string): HandoverEvidence {
    return {
      owner: "independent",
      epoch: "new",
      activeEpoch: "new",
      fenced: true,
      pendingReconciliation: false,
      agreedHead: head,
      observedCutoverHead: head,
      evidence: Object.fromEntries(preservationGates.map((id) => [id, `fixture:${id}`])),
    };
  }

  it("matches host and fingerprint together and refuses incomplete or ambiguous enrolment", async () => {
    const clone = { ...binding, hostname: "portable", alias: "travel" };
    expect(resolveBinding([binding, clone], { ...clone, hostname: "PORTABLE" })).toBe(clone);
    expect(resolveBinding([binding], clone)).toBeUndefined();
    expect(resolveBinding([binding], { ...binding, fingerprint: "changed" })).toBeUndefined();
    expect(resolveBinding([binding, { ...binding, alias: "duplicate" }], binding)).toBeUndefined();
    expect(resolveBinding([binding, { ...clone, alias: "desk" }], binding)).toBeUndefined();
    const handover = proof("a".repeat(40));
    delete handover.evidence.P11;
    expect(handoverBlockers(handover)).toEqual(["P11"]);
    const roots = machine("pending");
    const settings = defaultSettings();
    settings.machineAlias = "desk";
    settings.compatibility = { fleet: true };
    settings.autosync.enabled = true;
    const effects: string[] = [];
    const fleet: FleetAdapter = {
      observe: () => ({ facts: binding, bindings: [{ ...binding, automatic: false }], handover }),
      beforeStage: () => effects.push("stage"),
      afterApply: () => effects.push("apply"),
      maintenance: () => effects.push("maintenance"),
    };
    const deps = defaultDeps(roots, { home, fleet, loadSettings: () => settings, log: () => {} });
    await expect(push({ roots, settings, fleet })).rejects.toThrow(/P11/);
    await expect(push({ roots, settings })).rejects.toThrow(/local integration/);
    expect((await runAutosync(deps)).reason).toMatch(/not enrolled/);
    expect(effects).toEqual([]);
    expect(fs.existsSync(toolRoot(roots))).toBe(false);
  });

  it("rehearses one publisher, a fenced offline client, a failed projection and rollback with pending edits", async () => {
    const old = legacy();
    const remote = path.join(home, "local.git");
    git(home, "init", "--bare", "-b", "main", remote);
    // This disposable remote stands in for a server-enforced writer fence. A
    // stale client does not consult the new code, so client checks alone fail.
    git(remote, "config", "receive.advertisePushOptions", "true");
    const owner = path.join(remote, "active-owner");
    const hook = path.join(remote, "hooks", "pre-receive");
    write(hook, '#!/bin/sh\ntest "$(cat active-owner)" = "$GIT_PUSH_OPTION_0"\n');
    fs.chmodSync(hook, 0o755);
    write(owner, "old");
    git(old.config, "config", "push.pushOption", "old");
    git(old.config, "push", "-qu", "origin", "main");
    const head = git(old.config, "rev-parse", "HEAD");
    const offline = path.join(home, "offline");
    git(home, "clone", "-q", remote, offline);
    git(offline, "config", "push.pushOption", "old");
    write(path.join(offline, "unpublished.md"), "offline work\n");
    git(offline, "add", "unpublished.md");
    git(
      offline,
      "-c",
      "user.name=test",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-qm",
      "pending",
    );

    const roots = machine("candidate");
    const settings = defaultSettings();
    const extra = path.join(home, "user", "pref.json");
    settings.repo.url = remote;
    settings.manifest = ["+scripts/", "+memory/"];
    settings.machineAlias = binding.alias;
    settings.extraPaths = [extra];
    settings.compatibility = {
      fleet: true,
      legacyMirrors: { "_tool/pref.json": extra },
      v2Only: true,
      recovery: true,
      preserveMetadata: true,
    };
    settings.autosync.scheduler = "native";
    settings.autosync.enabled = true;
    settings.autosync.settleSeconds = 0;
    saveSettings(settings, roots.config);
    const handover = proof(head);
    handover.owner = "shadow";
    const calls: string[] = [];
    let interrupted = false;
    const fleet: FleetAdapter = {
      observe: () => ({ facts: binding, bindings: [binding], handover }),
      maintenance: () => calls.push("maintain"),
      beforeStage: () => calls.push("stage"),
      afterApply: () => {
        calls.push("apply");
        if (interrupted) throw new Error("interrupted apply");
      },
    };
    const options = { roots, settings, fleet };
    const before = snapshot(old.config);
    const initial = assessLayout(roots, handover, old.config);
    expect(initial.groups.unclassified).toBe(0);
    expect(initial.blockers).toContain("writer-owner");
    await expect(push(options)).rejects.toThrow(/writer-owner/);
    expect(calls).toEqual([]);
    expect(snapshot(old.config)).toEqual(before);
    handover.owner = "independent";
    handover.fenced = false;
    await expect(pull(options)).rejects.toThrow(/writer-fence/);
    write(owner, "new");
    handover.fenced = true;
    expect(() => git(offline, "push", "-q", "origin", "main")).toThrow();
    expect(git(remote, "rev-parse", "main")).toBe(head);
    await pull(options);
    const checkout = repoDir(roots);
    git(checkout, "config", "push.pushOption", "new");
    expect(readStageOutMark(checkout)).toBe(head);
    const comparison = assessLayout(roots, handover, old.config);
    expect(comparison.shadow).toMatchObject({
      equal: 4,
      different: 0,
      sourceOnly: 0,
      targetOnly: 0,
      mcpDifferent: 0,
    });
    expect(comparison.mirrorDiff.equal).toBe(1);
    expect(fs.readFileSync(extra, "utf8")).toBe("{}");
    expect(fs.existsSync(path.join(roots.state, "prompt-media/message.png"))).toBe(false);
    expect(calls).toEqual(["apply"]);
    // An owner change between scanning and publication is checked again.
    write(path.join(roots.config, "notes.md"), "candidate edit\n");
    await expect(
      push({
        ...options,
        beforePublish: async () => {
          handover.activeEpoch = "other";
        },
      }),
    ).rejects.toThrow(/writer-fence/);
    expect(git(remote, "rev-parse", "main")).toBe(head);
    expect(readStageOutMark(checkout)).toBe(head);
    handover.activeEpoch = "new";
    interrupted = true;
    await expect(push(options)).rejects.toThrow(/interrupted apply/);
    expect(readStageOutMark(checkout)).toBe(head);
    interrupted = false;
    const deps = defaultDeps(roots, { home, fleet, sleep: async () => {}, notify: () => false });
    expect(await runAutosync(deps, "full", "native")).toMatchObject({ ok: true, action: "push" });
    expect(calls).toContain("maintain");
    expect(git(remote, "show", "main:notes.md")).toBe("candidate edit");
    expect(git(remote, "merge-base", head, "main")).toBe(head);
    expect(readStageOutMark(checkout)).toBe(git(remote, "rev-parse", "main"));
    expect(git(remote, "diff", "--name-only", head, "main")).toBe("notes.md");
    write(path.join(roots.config, "new-local.md"), "keep across rollback\n");
    handover.owner = "legacy";
    handover.activeEpoch = "rollback";
    write(owner, "old");
    await expect(push(options)).rejects.toThrow(/writer-owner/);
    expect(fs.readFileSync(path.join(roots.config, "new-local.md"), "utf8")).toContain(
      "keep across rollback",
    );
    git(old.config, "pull", "--ff-only", "-q", "origin", "main");
    expect(fs.readFileSync(path.join(old.config, "notes.md"), "utf8").trim()).toBe(
      "candidate edit",
    );
    git(
      offline,
      "-c",
      "user.name=test",
      "-c",
      "user.email=fixture@example.invalid",
      "pull",
      "--rebase",
      "origin",
      "main",
    );
    git(offline, "push", "-q", "origin", "main");
    expect(git(remote, "show", "main:unpublished.md")).toBe("offline work");
    expect(git(remote, "show", "main:notes.md")).toBe("candidate edit");
  }, 45000);

  it("merges independent keys through Git while preserving JSONC and reporting same-leaf conflicts", async () => {
    const remote = path.join(home, "merge.git");
    git(home, "init", "--bare", "-b", "main", remote);
    const settings = defaultSettings();
    settings.repo.url = remote;
    settings.compatibility = { structuralMerge: true, recovery: true, v2Only: true };
    const a = { roots: machine("first"), settings };
    const b = { roots: machine("other"), settings };
    const file = (m: typeof a) => path.join(m.roots.config, "opencode.jsonc");
    const save = (m: typeof a, x: number, y: number) =>
      write(file(m), `{\n// note\n"first":${x},"other":${y},\n}\n`);
    save(a, 0, 0);
    await push(a);
    await pull(b);
    save(a, 1, 0);
    save(b, 0, 2);
    await push(a);
    await push(b);
    expect(parseJsonc(git(remote, "show", "main:opencode.jsonc"))).toEqual({ first: 1, other: 2 });
    expect(fs.readFileSync(file(b), "utf8")).toContain("// note");
    await pull(a);
    save(a, 3, 2);
    save(b, 1, 4);
    await push(a);
    await pull(b);
    expect(parseJsonc(fs.readFileSync(file(b), "utf8"))).toEqual({ first: 3, other: 4 });
    await push(b);
    save(b, 3, 5);
    save(a, 3, 6);
    await push(b);
    await expect(push(a)).rejects.toThrow(/opencode\.jsonc/);
    expect(parseJsonc(fs.readFileSync(file(a), "utf8")).other).toBe(6);
    expect(parseJsonc(git(remote, "show", "main:opencode.jsonc")).other).toBe(5);
  }, 45000);

  it("respects model favorites, variants, state sets, lock ownership and upstream tombstones", () => {
    const merge = (file: string, base: object, a: object, b: object) =>
      parseJsonc(mergeStructured(file, JSON.stringify(base), JSON.stringify(a), JSON.stringify(b)));
    const one = { providerID: "demo", modelID: "one" };
    const two = { providerID: "demo", modelID: "two" };
    const three = { providerID: "demo", modelID: "three" };
    expect(
      merge(
        "_state/model.json",
        { favorite: [one] },
        { favorite: [two], variant: { one: "default" }, recent: [one, two] },
        { favorite: [one, three], variant: { one: "fast" }, recent: [three] },
      ),
    ).toEqual({ favorite: [two, three], variant: { one: "fast" }, recent: [one, two] });
    expect(merge("_state/misc.json", { list: [] }, { list: [1] }, { list: [2] }).list).toEqual([
      1, 2,
    ]);
    expect(merge("cli.json", {}, { theme: "day" }, { keys: { save: "s" } })).toEqual({
      theme: "day",
      keys: { save: "s" },
    });
    expect(
      merge(
        "_agents/.skill-lock.json",
        {},
        { skills: { a: { localOwned: true } } },
        { skills: { a: { source: "remote" } }, version: 2 },
      ).skills.a,
    ).toEqual({ localOwned: true });
    const entry = { sourceUrl: "https://example.invalid/a", ref: "tag" };
    const x = { state: "installed" as const, at: "2025-01-01", by: "peer", entry };
    const removed = { state: "removed" as const, at: "2025-01-02", by: "peer" };
    expect(merge("_upstream/a.json", {}, x, removed)).toEqual(removed);
    const scope = resolvePolicy(
      { items: { skills: { hidden: false } } },
      defaultSettings(),
      "desk",
    );
    const plan = planRegistryMigration({ skills: { a: x, b: removed, hidden: x } }, scope);
    expect([...plan.keys()]).toEqual(["_upstream/a.json", "_upstream/b.json"]);
    expect(plan.get("_upstream/a.json")?.entry?.ref).toBe("tag");
    expect(plan.get("_upstream/b.json")?.state).toBe("removed");
    expect(() => merge("opencode.jsonc", {}, { x: 1 }, { x: 2 })).toThrow(/Conflicting edits/);
    expect(() => merge("_data/private.json", {}, { x: 1 }, { y: 2 })).toThrow(/No built-in/);
  });

  it("recovers dropped CLI keys without losing concurrent new settings, and prunes only owned, unchanged recovery files", async () => {
    const roots = machine("desk");
    const settings = defaultSettings();
    const remote = path.join(home, "local.git");
    git(home, "init", "--bare", "-b", "main", remote);
    settings.repo.url = remote;
    settings.compatibility = { recovery: true, v2Only: true };
    const file = path.join(roots.config, "cli.json");
    write(file, '{"theme":"light","shortcuts":{},"ui":"on"}');
    await push({ roots, settings });
    write(file, '{"theme":"dark","other":1}');
    await push({ roots, settings });
    expect(parseJsonc(git(remote, "show", "main:cli.json"))).toEqual({
      theme: "dark",
      other: 1,
      shortcuts: {},
      ui: "on",
    });
    const original = listRecovery(roots)[0]!;
    expect(parseJsonc(fs.readFileSync(path.join(original, "cli.json"), "utf8"))).toEqual({
      theme: "dark",
      other: 1,
    });
    const at = new Date(Date.now() - 8 * 86400000);
    const keep = saveToRecovery(roots, "manual", [{ source: file, rel: "cli.json" }], at)!;
    const edited = saveToRecovery(roots, "edited", [{ source: file, rel: "cli.json" }], at, true)!;
    write(path.join(edited, "extra.txt"), "keep");
    const remove = saveToRecovery(
      roots,
      "owned",
      [{ source: file, rel: "path/cli.json" }],
      at,
      true,
    )!;
    expect(pruneManagedRecovery(roots)).toBe(1);
    expect(fs.existsSync(remove)).toBe(false);
    expect(listRecovery(roots).sort()).toEqual([original, keep, edited].sort());
  });

  it("accounts only for a newly registered skill and keeps the single-file cap", () => {
    const root = legacy().config;
    const lock = "_agents/.skill-lock.json";
    const rel = "_agents/kit/file.txt";
    write(
      path.join(root, lock),
      JSON.stringify({ skills: { kit: { source: "demo", skillFolderHash: "test" } } }),
    );
    write(path.join(root, rel), "x".repeat(1000));
    git(root, "add", "-A");
    const files = [
      { path: lock, kind: "added" as const },
      { path: rel, kind: "added" as const },
    ];
    const limits = { ...defaultSettings().guard, maxFiles: 1, maxFileBytes: 900 };
    expect(evaluateGuard(root, files, limits, true)).toMatchObject({
      addedFiles: 1,
      installBytes: 1000,
      reasons: ["file"],
    });
    git(root, "commit", "-qm", "registered");
    expect(evaluateGuard(root, files, limits, true).reasons).toContain("files");
  });
});
