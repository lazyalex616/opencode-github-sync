import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type ParseError, parse } from "jsonc-parser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePolicy, projectKeys, resolvePolicy } from "../src/core/scopes.js";
import { POLICY_FILE, defaultSettings } from "../src/core/settings.js";

const policy = {
  groups: { desks: ["studio", "office"], team: ["@desks", "office", "lab"] },
  items: {
    mcp: { "layout.preview": ["@team", "mobile"], "@local": false },
    skills: { "layout.preview": false, "@demo": true },
  },
};

describe("item audiences", () => {
  it("removes only the property and its comma while preserving nearby comments and valid JSONC", () => {
    for (const body of ['"a":1,', '"keep":2, "a":1', '"a":1, "keep":2', '"a":1 /* , */,']) {
      const text = `{\r\n// outside\r\n"object":{/* inside */${body}// end\r\n},\r\n}\r\n`;
      const output = projectKeys(text, [["object", "a"]]);
      const errors: ParseError[] = [];
      const value = parse(output, errors, { allowTrailingComma: true });
      expect(errors).toEqual([]);
      expect(value.object).toEqual(body.includes("keep") ? { keep: 2 } : {});
      expect(output).toContain("// outside\r\n");
      expect(output).toContain("/* inside */");
      expect(output).toContain("// end\r\n");
    }
  });
  it("expands nested groups and literal short names independently, leaving other names alone", () => {
    const view = resolvePolicy(policy, defaultSettings(), "office");
    expect(view.decisions[0]).toMatchObject({
      decision: "share",
      targets: ["lab", "mobile", "office", "studio"],
    });
    expect(view.decisions[2]).toMatchObject({ decision: "independent", targets: [] });
    expect(view.decisions[3]).toMatchObject({ decision: "share", targets: null });
    expect([...view.skills]).toEqual(["layout.preview"]);
    expect(view.keys.get("opencode.json")).toEqual([
      ["mcp", "servers", "@local"],
      ["mcp", "@local"],
    ]);
    expect(resolvePolicy({}, defaultSettings(), "mobile").decisions).toEqual([]);
  });

  it("unions duplicate legacy selectors, then intersects the audience on both MCP shapes", () => {
    const select = (machine: string) => ({
      machines: [machine],
      skills: ["@demo"],
      keys: { "opencode.jsonc": [["mcp", "servers", "layout.preview"]] },
    });
    const combined = {
      ...policy,
      scopes: { one: select("lab"), two: select("studio"), three: select("other") },
    };
    const outside = resolvePolicy(combined, defaultSettings(), "mobile");
    expect(outside.keys.get("opencode.json")).toContainEqual(["mcp", "layout.preview"]);
    expect(outside.decisions[0]).toMatchObject({
      decision: "excluded",
      reason: "legacy-scope",
      targets: ["lab", "studio"],
    });
    expect(outside.skills.has("@demo")).toBe(true);
    expect(resolvePolicy(combined, defaultSettings(), "studio").decisions[0]?.decision).toBe(
      "share",
    );
    const disabled = defaultSettings();
    disabled.includeSkills = false;
    disabled.categories.config = false;
    expect(
      resolvePolicy(policy, disabled, "studio").decisions.some((d) => d.decision === "share"),
    ).toBe(false);
  });

  it.each([
    { items: { mcp: { x: [] } } },
    { items: { mcp: { x: null } } },
    { items: { mcp: { x: "studio" } } },
    { items: { mcp: { x: ["@missing"] } } },
    { items: { skills: { x: [1] } } },
    { items: { skills: { "../dir": true } } },
    { items: { skills: { x: ["office "] } } },
    { items: { skill: { x: true } } },
    { items: null },
    { groups: { a: ["@b"], b: ["@a"] } },
    { groups: { a: [] } },
    { groups: { "": ["lab"] } },
    { scopes: { test: { machines: [], skills: ["x"] } } },
  ])("rejects an ambiguous selector %j", (p) => {
    expect(() => resolvePolicy(p, defaultSettings(), "studio")).toThrow();
  });

  it("rejects ambiguous identity and duplicate keys instead of broadening access", () => {
    expect(() => resolvePolicy(policy, defaultSettings(), "desk room")).toThrow(/alias/);
    expect(() => parsePolicy('{"items":{"mcp":{"x":false,"x":true}}}')).toThrow(/Duplicate/);
    expect(() => parsePolicy('{"items": BAD_LITERAL}')).toThrow(/^Invalid scope policy JSONC$/);
  });
});

describe("scope CLI", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  it("previews a different machine without exposing values, migrating or altering any file", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "scope-"));
    const live = path.join(home, "opencode");
    const tool = path.join(home, "opencode-sync");
    const repo = path.join(tool, "repo");
    const argv = process.argv;
    try {
      fs.mkdirSync(live);
      fs.mkdirSync(repo, { recursive: true });
      fs.writeFileSync(path.join(live, "opencode-sync.jsonc"), "{}");
      fs.writeFileSync(path.join(repo, POLICY_FILE), JSON.stringify(policy));
      fs.writeFileSync(
        path.join(repo, "opencode.json"),
        '{"mcp":{"layout.preview":{"command":["SYNTHETIC_PAYLOAD"]}}}',
      );
      vi.stubEnv("SYNC_CONFIG_ROOT", live);
      vi.stubEnv("SYNC_TOOL_ROOT", tool);
      vi.stubEnv("OPENCODE_SYNC_HOST_ALIAS", "studio");
      const snapshot = () =>
        fs
          .readdirSync(home, { recursive: true, encoding: "utf8" })
          .sort()
          .map((rel) => {
            const file = path.join(home, rel);
            const stat = fs.statSync(file);
            return [rel, stat.mtimeMs, stat.isFile() ? fs.readFileSync(file, "utf8") : null];
          });
      const before = snapshot();
      process.argv = [process.execPath, "opencode-sync", "scope", "--machine", "roaming"];
      const output = vi.spyOn(console, "log").mockImplementation(() => {});
      await import("../src/cli/index.js");
      const json = output.mock.calls[0]?.[0];
      expect(json).not.toContain("SYNTHETIC_PAYLOAD");
      expect(JSON.parse(json)).toMatchObject({
        machine: "roaming",
        items: expect.arrayContaining([
          expect.objectContaining({ name: "layout.preview", reason: "not-selected" }),
        ]),
      });
      expect(snapshot()).toEqual(before);
      expect(process.env.OPENCODE_SYNC_HOST_ALIAS).toBe("studio");
    } finally {
      process.argv = argv;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
