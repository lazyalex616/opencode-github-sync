import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { applyEdits, modify } from "jsonc-parser";
import { rejectLink } from "./fsx.js";
import { hostAlias } from "./host.js";
import { parseJsonc } from "./jsonc.js";
import { POLICY_FILE, type Settings } from "./settings.js";

// Resolve against the current checkout, not the settings read before clone/reset.
// These are distribution rules, not access control: every clone has the history.
export interface Restrictions {
  skills: Set<string>;
  paths: string[];
  extraPaths: Set<string>;
  keys: Map<string, string[][]>;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid scope policy: expected an object");
  }
  return value as Record<string, unknown>;
}

function strings(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.some((v) => typeof v !== "string" || !v.trim() || /[\r\n\0]/.test(v))
  ) {
    throw new Error("Invalid scope policy: expected a list of names");
  }
  return value;
}

export function restrictions(root: string, settings: Settings): Restrictions {
  const file = path.join(root, POLICY_FILE);
  rejectLink(file, "source");
  const policy = fs.existsSync(file) ? record(parseJsonc(fs.readFileSync(file, "utf8"))) : {};
  const groups = record(policy.groups ?? {});
  const alias = hostAlias(settings.machineAlias);
  const resolved = new Map<string, boolean>();
  function member(name: string, seen = new Set<string>()): boolean {
    if (!name.startsWith("@")) return name === alias;
    const group = name.slice(1);
    if (resolved.has(group)) return resolved.get(group) === true;
    if (!Object.hasOwn(groups, group) || seen.has(group)) {
      throw new Error(`Unknown or cyclic machine group: ${name}`);
    }
    const allowed = strings(groups[group])
      .map((n) => member(n, new Set(seen).add(group)))
      .includes(true);
    resolved.set(group, allowed);
    return allowed;
  }

  const result: Restrictions = {
    skills: new Set(),
    paths: [],
    extraPaths: new Set(),
    keys: new Map(),
  };
  const selectors = new Map<string, { allowed: boolean; block: () => void }>();
  for (const raw of Object.values(record(policy.scopes ?? {}))) {
    const scope = record(raw);
    for (const field of Object.keys(scope)) {
      if (!["machines", "skills", "paths", "extraPaths", "keys"].includes(field)) {
        throw new Error(`Unsupported scope field: ${field}`);
      }
    }
    const allowed = strings(scope.machines)
      .map((n) => member(n))
      .includes(true);
    function limit(id: string, block: () => void) {
      selectors.set(id, { allowed: allowed || !!selectors.get(id)?.allowed, block });
    }
    for (const skill of strings(scope.skills ?? [])) {
      if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(skill))
        throw new Error("Invalid scoped skill name");
      limit(`skill:${skill}`, () => result.skills.add(skill));
    }
    for (const pattern of strings(scope.paths ?? [])) {
      limit(`path:${pattern}`, () => result.paths.push(pattern));
    }
    for (const extra of strings(scope.extraPaths ?? [])) {
      limit(`extra:${extra}`, () => result.extraPaths.add(extra));
    }
    for (const [file, keys] of Object.entries(record(scope.keys ?? {}))) {
      if (!["opencode.json", "opencode.jsonc"].includes(file) || !Array.isArray(keys)) {
        throw new Error("Scoped keys require opencode.json or opencode.jsonc");
      }
      for (const rawKey of keys) {
        const key = strings(rawKey);
        if (!key.length || key.some((k) => ["__proto__", "prototype", "constructor"].includes(k))) {
          throw new Error("Invalid scoped key path");
        }
        limit(JSON.stringify([file, key]), () => {
          result.keys.set(file, [...(result.keys.get(file) ?? []), key]);
        });
      }
    }
  }
  for (const { allowed, block } of selectors.values()) if (!allowed) block();
  return result;
}

function at(data: unknown, key: string[]): unknown {
  let value = data;
  for (const part of key) {
    if (value === undefined) return undefined;
    const parent = record(value);
    if (!Object.hasOwn(parent, part)) return undefined;
    value = parent[part];
  }
  return value;
}

// Pull omits restricted keys. Push restores their shared values even when the
// local parent is absent. Work on JSONC ranges so unrelated comments survive.
export function projectKeys(input: string, keys: string[][], shared?: string): string {
  let text = input;
  const source = shared === undefined ? {} : parseJsonc(shared);
  for (const key of keys) {
    const desired = at(source, key);
    if (isDeepStrictEqual(at(parseJsonc(text), key), desired)) continue;
    text = applyEdits(text, modify(text, key, desired, {}));
    if (!isDeepStrictEqual(at(parseJsonc(text), key), desired)) {
      throw new Error("Could not safely project scoped config key");
    }
  }
  return text;
}
