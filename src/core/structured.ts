import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { rejectLink } from "./fsx.js";
import { git } from "./git.js";
import { withData } from "./overrides.js";
import { parsePolicy } from "./scopes.js";
import { isLocalOwned } from "./upstream.js";

type ObjectData = Record<string, unknown>;
const object = (v: unknown): v is ObjectData => !!v && typeof v === "object" && !Array.isArray(v);
const own = (data: ObjectData, key: string) => (Object.hasOwn(data, key) ? data[key] : undefined);

function modelList(key: string, base: unknown[], a: unknown[], b: unknown[]) {
  const id = (item: unknown) => {
    if (!object(item) || typeof item.providerID !== "string" || typeof item.modelID !== "string")
      throw new Error("Unknown model entry");
    return JSON.stringify([item.providerID, item.modelID]);
  };
  const union = new Map<string, unknown>();
  const before = new Set(base.map(id));
  const left = new Set(a.map(id));
  const right = new Set(b.map(id));
  for (const entry of [...a, ...b]) {
    const name = id(entry);
    if (key === "favorite" && before.has(name) && !(left.has(name) && right.has(name))) continue;
    if (!union.has(name)) union.set(name, entry);
  }
  const result = [...union.values()];
  return key === "recent" ? result.slice(0, Math.max(base.length, a.length, b.length)) : result;
}

function newer(a: ObjectData, b: ObjectData, registry = false) {
  const time = (v: ObjectData) =>
    Date.parse(String(registry ? v.at : (v.updatedAt ?? v.installedAt)));
  const first = time(a);
  const second = time(b);
  if (Number.isFinite(first) && Number.isFinite(second) && first !== second)
    return first > second ? a : b;
}

// Typed exceptions belong to specific data shapes. In particular an arbitrary
// config array can be an argv; never concatenate it as if it were UI history.
export function mergeStructured(
  file: string,
  baseText: string,
  oursText: string,
  theirsText: string,
): string {
  const state = /^_state\/(?:[^/]+\/)*[^/]+\.json$/.test(file);
  const model = file === "_state/model.json";
  const registry = /^_upstream\/[a-zA-Z0-9@._-]+\.json$/.test(file);
  const lock = file === "_agents/.skill-lock.json";
  if (
    !state &&
    !registry &&
    !lock &&
    !["cli.json", "opencode.json", "opencode.jsonc"].includes(file)
  )
    throw new Error("No built-in merge for this file");
  const base = parsePolicy(baseText);
  const ours = parsePolicy(oursText);
  const theirs = parsePolicy(theirsText);
  function merge(old: unknown, a: unknown, b: unknown, keys: string[]): unknown {
    if (equal(a, b)) return a;
    if (equal(old, a)) return b;
    if (equal(old, b)) return a;
    if (
      lock &&
      keys.length === 1 &&
      keys[0] === "version" &&
      typeof a === "number" &&
      typeof b === "number"
    )
      return Math.max(a, b);
    if (lock && keys.length === 2 && keys[0] === "skills" && object(a) && object(b)) {
      if (isLocalOwned(a) !== isLocalOwned(b)) return isLocalOwned(a) ? a : b;
      const record = newer(a, b);
      if (record) return record;
    }
    if (registry && keys.length === 0 && object(a) && object(b)) {
      const record = newer(a, b, true);
      if (record) return record;
    }
    if (
      model &&
      keys.length === 2 &&
      keys[0] === "variant" &&
      typeof a === "string" &&
      typeof b === "string"
    ) {
      if (a === "default") return b;
      if (b === "default") return a;
    }
    if ((state || file === "cli.json") && Array.isArray(a) && Array.isArray(b)) {
      if (model && keys.length === 1 && (keys[0] === "favorite" || keys[0] === "recent"))
        return modelList(keys[0], Array.isArray(old) ? old : [], a, b);
      if (state) return [...new Map([...a, ...b].map((v) => [JSON.stringify(v), v])).values()];
    }
    if (object(a) && object(b) && (object(old) || old === undefined)) {
      const result: ObjectData = {};
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (["__proto__", "prototype", "constructor"].includes(key))
          throw new Error("Unsupported key");
        const data = merge(own(old ?? {}, key), own(a, key), own(b, key), [...keys, key]);
        if (data !== undefined) result[key] = data;
      }
      return result;
    }
    throw new Error(`Conflicting edits in ${file} at ${JSON.stringify(keys)}`);
  }
  const merged = merge(base, ours, theirs, []) as ObjectData;
  return withData(oursText, ours, merged);
}

/** Resolve an entire set or none. Never install a Git driver, or take a
 * command from .gitattributes. Unknown files leave the ordinary conflict. */
export function resolveStructured(root: string, files: string[], commit: boolean): boolean {
  if (!files.length) return false;
  try {
    const plan = files.map((file) => {
      if (file.split("/").some((p) => !p || p === "." || p === ".." || /[\\:]/.test(p)))
        throw new Error("Invalid conflict path");
      const read = (stage: number) => {
        const r = git(["show", `:${stage}:${file}`], { cwd: root, raw: true });
        if (!r.ok && stage === 1 && file.startsWith("_upstream/")) return "{}";
        if (!r.ok) throw new Error("Absent conflict stage");
        return r.stdout;
      };
      const text = mergeStructured(file, read(1), read(2), read(3));
      let target = root;
      for (const part of file.split("/")) {
        target = path.join(target, part);
        rejectLink(target, "target");
      }
      return { target, text };
    });
    for (const { target, text } of plan) fs.writeFileSync(target, text);
    if (!git(["--literal-pathspecs", "add", "--", ...files], { cwd: root }).ok) return false;
    return commit
      ? git(["commit", "--no-edit"], { cwd: root }).ok
      : git(["reset", "-q", "HEAD", "--", ...files], { cwd: root }).ok;
  } catch {
    return false;
  }
}
