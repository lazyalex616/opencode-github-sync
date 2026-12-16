import { afterEach, describe, expect, it, vi } from "vitest";
import { sanitizeAlias } from "../src/core/host.js";
import { resolvePolicy } from "../src/core/scopes.js";
import { defaultSettings } from "../src/core/settings.js";

describe("CJK machine aliases", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps distinct Chinese and Japanese aliases stable and usable", () => {
    const aliases = ["办公室电脑", "家里电脑", "ノート"].map(sanitizeAlias);
    expect(aliases).not.toContain("unknown");
    expect(new Set(aliases).size).toBe(aliases.length);
    for (const alias of aliases) expect(sanitizeAlias(alias)).toBe(alias);
  });

  it("distinguishes mixed Japanese names from their ASCII suffix", () => {
    expect(sanitizeAlias("ノートPC")).not.toBe(sanitizeAlias("PC"));
  });

  it("shares a targeted item only with the selected CJK machine", () => {
    vi.stubEnv("OPENCODE_SYNC_HOST_ALIAS", undefined);
    const office = sanitizeAlias("办公室电脑");
    const home = sanitizeAlias("家里电脑");
    const policy = { items: { skills: { demo: [office] } } };
    const resolve = (machineAlias: string) =>
      resolvePolicy(policy, { ...defaultSettings(), machineAlias, includeSkills: true });

    expect(resolve(office).decisions[0]?.decision).toBe("share");
    expect(resolve(home).decisions[0]?.decision).toBe("excluded");
  });
});
