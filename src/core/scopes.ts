import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { visit } from "jsonc-parser";
import { rejectLink } from "./fsx.js";
import { git } from "./git.js";
import { hostAlias, sanitizeAlias } from "./host.js";
import { editProperty } from "./jsonc-edit.js";
import { parseJsonc } from "./jsonc.js";
import { appliedProjection } from "./repo.js";
import { POLICY_FILE, type Settings } from "./settings.js";

// Resolve against the current checkout, not the settings read before clone/reset.
// These are distribution rules, not access control: every clone has the history.
export interface Restrictions {
  skills: Set<string>;
  keepSkills: Set<string>;
  keepKeys: Set<string>;
  machine: string;
  decisions: ItemDecision[];
  paths: string[];
  extraPaths: Set<string>;
  keys: Map<string, string[][]>;
}

export type ItemKind = "mcp" | "skills";
export interface ItemDecision {
  kind: ItemKind;
  name: string;
  audience: boolean | string[];
  /** null means every eligible alias; [] means none. */
  targets: string[] | null;
  decision: "share" | "independent" | "excluded";
  reason: "selected" | "local-only" | "category-off" | "not-selected" | "legacy-scope";
}

export function keyId(file: string, key: string[]) {
  return JSON.stringify([file, key]);
}

const unsafeKeys = new Set(["__proto__", "prototype", "constructor"]);
const skillName = /^[\p{L}\p{N}_@-][\p{L}\p{N}\p{M}@._-]*$/u;

function validateAlias(alias: string): string {
  if (
    typeof alias !== "string" ||
    alias !== sanitizeAlias(alias) ||
    [".", "..", "unknown"].includes(alias)
  ) {
    throw new Error("Invalid machine alias");
  }
  return alias;
}

// JSON.parse silently lets the final copy win. An ambiguous selector must not
// turn an opt-out into a wider audience. Never echo policy values on errors.
export function parsePolicy(text: string) {
  const stack: Set<string>[] = [];
  visit(
    text.replace(/^\uFEFF/, ""),
    {
      onObjectBegin: () => {
        stack.push(new Set());
      },
      onObjectEnd: () => {
        stack.pop();
      },
      onObjectProperty: (name) => {
        const seen = stack.at(-1);
        if (seen?.has(name)) throw new Error("Duplicate scope policy key");
        seen?.add(name);
      },
      onError: () => {
        throw new Error("Invalid scope policy JSONC");
      },
    },
    { allowTrailingComma: true },
  );
  return record(parseJsonc(text));
}

function mcpPaths(name: string) {
  const paths = [["mcp", "servers", name]];
  if (name !== "servers") paths.push(["mcp", name]);
  return paths;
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

export function readScopePolicy(root: string): Record<string, unknown> {
  const file = path.join(root, POLICY_FILE);
  rejectLink(file, "source");
  return fs.existsSync(file) ? parsePolicy(fs.readFileSync(file, "utf8")) : {};
}

export function restrictions(root: string, settings: Settings, preview?: string): Restrictions {
  return resolvePolicy(readScopePolicy(root), settings, preview);
}

export function restrictionsAt(root: string, settings: Settings, ref: string): Restrictions {
  const tree = git(["ls-tree", ref, "--", POLICY_FILE], { cwd: root });
  if (!tree.ok) throw new Error("Cannot read policy tree");
  if (!tree.stdout) return resolvePolicy({}, settings);
  if (!tree.stdout.startsWith("100")) throw new Error("Expected a regular policy file");
  const policy = git(["show", `${ref}:${POLICY_FILE}`], { cwd: root });
  if (!policy.ok) throw new Error("Cannot read policy at commit");
  return resolvePolicy(parsePolicy(policy.stdout), settings);
}

export function previousRestrictions(
  root: string,
  settings: Settings,
  mark?: string,
): Restrictions | undefined {
  const proof = appliedProjection(root, mark);
  if (!proof || !mark) return;
  if (proof.machine !== hostAlias(settings.machineAlias)) {
    if (proof.policy || fs.existsSync(path.join(root, POLICY_FILE)))
      throw new Error("Machine alias changed since last projection; verify the machine binding");
    return;
  }
  if (!proof.policy) return resolvePolicy({}, settings);
  return restrictionsAt(
    root,
    {
      ...settings,
      includeSkills: proof.skills,
      categories: { ...settings.categories, config: proof.config },
    },
    mark,
  );
}

/** During the handover an item is publishable only if all three views allow
 * it. A missing, previously hidden copy must first arrive from the checkout. */
export function publicationScope(
  current: Restrictions,
  ...views: (Restrictions | undefined)[]
): Restrictions {
  const scope: Restrictions = {
    ...current,
    skills: new Set(current.skills),
    keepSkills: new Set(current.keepSkills),
    keys: new Map(current.keys),
    paths: current.paths.slice(),
    extraPaths: new Set(current.extraPaths),
  };
  for (const view of views) {
    if (!view) continue;
    for (const name of view.skills) scope.skills.add(name);
    // A restriction inherited for publication alone cannot authorize removal.
    for (const name of view.skills)
      if (!current.skills.has(name) || view.keepSkills.has(name)) scope.keepSkills.add(name);
    for (const pattern of view.paths) if (!scope.paths.includes(pattern)) scope.paths.push(pattern);
    for (const extra of view.extraPaths) scope.extraPaths.add(extra);
    for (const [file, keys] of view.keys) {
      const all = [...(scope.keys.get(file) ?? [])];
      for (const key of keys) if (!all.some((k) => isDeepStrictEqual(k, key))) all.push(key);
      scope.keys.set(file, all);
    }
  }
  return scope;
}

export function resolvePolicy(
  policy: Record<string, unknown>,
  settings: Settings,
  preview?: string,
): Restrictions {
  const groups = record(policy.groups === undefined ? {} : policy.groups);
  const configured = process.env.OPENCODE_SYNC_HOST_ALIAS ?? settings.machineAlias;
  const alias =
    preview !== undefined
      ? validateAlias(preview)
      : (policy.items !== undefined || policy.scopes !== undefined) && configured !== undefined
        ? validateAlias(configured)
        : hostAlias(settings.machineAlias);
  const resolved = new Map<string, string[]>();
  function expand(name: string, seen = new Set<string>()): string[] {
    if (!name.startsWith("@")) {
      return [validateAlias(name)];
    }
    const group = name.slice(1);
    const members = resolved.get(group);
    if (members) return members;
    if (
      !group.trim() ||
      group.startsWith("@") ||
      !Object.hasOwn(groups, group) ||
      seen.has(group)
    ) {
      throw new Error(`Unknown or cyclic machine group: ${name}`);
    }
    const targets = [
      ...new Set(strings(groups[group]).flatMap((n) => expand(n, new Set(seen).add(group)))),
    ];
    if (!targets.length) throw new Error(`Empty machine group: ${name}`);
    resolved.set(group, targets);
    return targets;
  }
  for (const group of Object.keys(groups)) expand(`@${group}`);

  const result: Restrictions = {
    skills: new Set(),
    keepSkills: new Set(),
    keepKeys: new Set(),
    machine: alias,
    decisions: [],
    paths: [],
    extraPaths: new Set(),
    keys: new Map(),
  };
  function restrictKey(file: string, key: string[], keep = false) {
    const paths = result.keys.get(file) ?? [];
    if (!paths.some((p) => isDeepStrictEqual(p, key))) result.keys.set(file, [...paths, key]);
    if (keep) result.keepKeys.add(keyId(file, key));
  }
  const selectors = new Map<string, { members: Set<string>; block: () => void }>();
  for (const raw of Object.values(record(policy.scopes === undefined ? {} : policy.scopes))) {
    const scope = record(raw);
    for (const field of Object.keys(scope)) {
      if (!["machines", "skills", "paths", "extraPaths", "keys"].includes(field)) {
        throw new Error(`Unsupported scope field: ${field}`);
      }
    }
    const members = strings(scope.machines).flatMap((n) => expand(n));
    if (!members.length) throw new Error("Empty machine selection");
    function limit(id: string, block: () => void) {
      // A repeated legacy selector names additional recipients of that selector.
      const union = selectors.get(id)?.members ?? new Set<string>();
      for (const member of members) union.add(member);
      selectors.set(id, { members: union, block });
    }
    for (const skill of strings(scope.skills ?? [])) {
      if (!skillName.test(skill) || unsafeKeys.has(skill))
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
        if (!key.length || key.some((k) => unsafeKeys.has(k))) {
          throw new Error("Invalid scoped key path");
        }
        limit(keyId(file, key), () => restrictKey(file, key));
      }
    }
  }
  for (const { members, block } of selectors.values()) if (!members.has(alias)) block();
  const items = record(policy.items === undefined ? {} : policy.items);
  for (const [kind, entries] of Object.entries(items)) {
    if (kind !== "mcp" && kind !== "skills") throw new Error(`Invalid item kind: ${kind}`);
    for (const [name, raw] of Object.entries(record(entries))) {
      if (
        !name.trim() ||
        /[\r\n\0]/.test(name) ||
        unsafeKeys.has(name) ||
        (kind === "skills" && !skillName.test(name))
      )
        throw new Error(`Invalid ${kind} item name`);
      const audience = typeof raw === "boolean" ? raw : strings(raw);
      if (Array.isArray(audience) && !audience.length)
        throw new Error(`Empty ${kind} selection; use false for local-only`);
      let targets =
        audience === true
          ? null
          : audience === false
            ? []
            : [...new Set(audience.flatMap((n) => expand(n)))].sort();
      const independent = audience === false;
      const selected = targets === null || targets.includes(alias);
      const intersect = (id: string) => {
        const rule = selectors.get(id);
        if (rule)
          targets =
            targets === null
              ? [...rule.members].sort()
              : targets.filter((t) => rule.members.has(t));
      };
      if (kind === "skills") intersect(`skill:${name}`);
      else
        for (const file of ["opencode.jsonc", "opencode.json"]) {
          for (const key of mcpPaths(name)) {
            for (let i = 1; i <= key.length; i++) intersect(keyId(file, key.slice(0, i)));
          }
        }
      const disabled = kind === "skills" ? !settings.includeSkills : !settings.categories.config;
      const excluded = disabled || (targets !== null && !targets.includes(alias));
      if (kind === "skills") {
        if (excluded) result.skills.add(name);
        if (independent || disabled) result.keepSkills.add(name);
      } else {
        for (const file of ["opencode.jsonc", "opencode.json"]) {
          for (const key of mcpPaths(name)) {
            if (excluded) restrictKey(file, key, independent || disabled);
          }
        }
      }
      result.decisions.push({
        kind,
        name,
        audience,
        targets,
        decision: independent ? "independent" : excluded ? "excluded" : "share",
        reason: independent
          ? "local-only"
          : disabled
            ? "category-off"
            : !selected
              ? "not-selected"
              : excluded
                ? "legacy-scope"
                : "selected",
      });
    }
  }
  for (const skill of result.skills) result.paths.push(`skills/${skill}/`, `skill/${skill}/`);
  return result;
}

/** On a local-only rule or a divergent value, the live side is authoritative
 * for this key on this machine only. Dropping a key requires a matching base. */
export function projectLocalKeys(
  file: string,
  shared: string,
  local: string | undefined,
  scope: Restrictions,
  previous?: Restrictions,
  prior?: string,
): string {
  const keys = scope.keys.get(file);
  if (!keys) return shared;
  const current = local === undefined ? {} : parsePolicy(local);
  const base = prior === undefined ? {} : parsePolicy(prior);
  const retain = keys.filter((key) => {
    const mine = valueAt(current, key);
    if (mine === undefined) return false;
    return (
      scope.keepKeys.has(keyId(file, key)) ||
      !previous ||
      previous.keys.get(file)?.some((k) => isDeepStrictEqual(k, key)) ||
      !isDeepStrictEqual(mine, valueAt(base, key))
    );
  });
  return projectKeys(projectKeys(shared, keys), retain, local);
}

export function valueAt(data: unknown, key: string[]): unknown {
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
  const source = shared === undefined ? {} : parsePolicy(shared);
  let current = parsePolicy(text);
  for (const key of keys) {
    const desired = valueAt(source, key);
    if (isDeepStrictEqual(valueAt(current, key), desired)) continue;
    text = editProperty(text, key, desired);
    current = parsePolicy(text);
    if (!isDeepStrictEqual(valueAt(current, key), desired)) {
      throw new Error("Could not safely project scoped config key");
    }
  }
  return text;
}
