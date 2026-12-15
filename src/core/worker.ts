import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  type AutosyncDeps,
  NATIVE_FLOOR_MS,
  SETTLE_SKIP_DIRS,
  SETTLE_SKIP_FILES,
  backoffRemainingMs,
  maintenanceDelay,
  readState,
  runAutosync,
  untrackedTrees,
} from "./autosync.js";
import { requireOwner } from "./fleet.js";
import { git } from "./git.js";
import { checkLayout } from "./layout.js";
import { MACHINE_STATE_DIRS, MACHINE_STATE_FILES, retainedTuiFiles } from "./local-state.js";
import { MANIFEST_FILE } from "./manifest.js";
import { type Roots, repoDir } from "./paths.js";
import { headCommit, readStageOutMark } from "./repo.js";
import { parsePolicy, restrictions } from "./scopes.js";
import {
  POLICY_FILE,
  type Settings,
  loadSettings,
  overridesPath,
  repoBranch,
  repoUrl,
  settingsPath,
} from "./settings.js";
import { localLockPath } from "./upstream.js";

// One bounded request on stdin, one JSON response. No arguments, file data,
// commands, identities, remotes or exception text cross this boundary.
const VERSION = 1;
const MAX_REQUEST = 1024;
const MAX_RESPONSE = 64 * 1024;
const reasons = [
  "plan",
  "startup",
  "change",
  "remote",
  "maintenance",
  "full",
  "resume",
  "watch",
] as const;
interface Request {
  version: 1;
  reason: (typeof reasons)[number];
  generation: number;
}

export function decodeRequest(input: string): Request {
  if (Buffer.byteLength(input) > MAX_REQUEST) throw new Error("Request too large");
  const request = JSON.parse(input);
  // Reject duplicate properties too (JSON.parse alone takes the final one).
  parsePolicy(input);
  if (
    !request ||
    request.version !== VERSION ||
    !reasons.includes(request.reason) ||
    !Number.isSafeInteger(request.generation) ||
    request.generation < 0 ||
    Object.keys(request).length !== 3
  )
    throw new Error("Invalid worker request");
  return request;
}

function workerPlan(roots: Roots, settings: Settings, now: number) {
  checkLayout(roots, false, settings.compatibility?.fleet);
  const repo = repoDir(roots);
  const branch = repoBranch(settings);
  const remote = repoUrl(settings);
  if (
    !remote ||
    !fs.existsSync(path.join(repo, ".git")) ||
    fs.existsSync(path.join(roots.config, ".git"))
  )
    throw new Error("Independent linked checkout required");
  if (branch.length > 256 || !git(["check-ref-format", `refs/heads/${branch}`], { cwd: repo }).ok)
    throw new Error("Invalid branch");
  const origin = git(["remote", "get-url", "origin"], { cwd: repo });
  if (
    !origin.ok ||
    origin.stdout !== remote ||
    git(["symbolic-ref", "--short", "HEAD"], { cwd: repo }).stdout !== branch
  )
    throw new Error("Checkout does not match this machine");
  const scope = restrictions(repo, settings);
  const state = readState(roots);
  const head = headCommit(repo);
  const known =
    head &&
    readStageOutMark(repo) === head &&
    git(["rev-parse", "--verify", `refs/remotes/origin/${branch}`], { cwd: repo }).stdout === head
      ? head
      : "";
  const wake = path.join(path.dirname(settingsPath(roots.config)), "resume.signal");
  const watch = [
    roots.config,
    wake,
    settingsPath(roots.config),
    overridesPath(roots.config),
    path.join(repo, POLICY_FILE),
    path.join(repo, MANIFEST_FILE),
    ...untrackedTrees(
      roots,
      {
        ...settings,
        extraPaths: settings.extraPaths.filter((entry) => !scope.extraPaths.has(entry)),
      },
      process.env.SYNC_HOME || os.homedir(),
    ),
    ...["sync-state.json", "storage/project", "storage/migration"].map((f) =>
      path.join(roots.data, f),
    ),
  ];
  if (settings.includeSkills) watch.push(localLockPath(roots));
  if (settings.includeState) watch.push(roots.state);
  const quietMs = Math.round(settings.autosync.settleSeconds * 1000);
  if (
    watch.length > 256 ||
    watch.some((f) => !path.isAbsolute(f) || f === path.parse(f).root) ||
    !Number.isSafeInteger(quietMs) ||
    quietMs < 0 ||
    quietMs > 3600000
  )
    throw new Error("Invalid native settings");
  // A private proxy never belongs in protocol output. Without the same proxy
  // in the launch environment, leave network work to the periodic Node pass.
  const envProxy =
    process.env.OPENCODE_SYNC_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy;
  const pollMs = settings.proxy && settings.proxy !== envProxy ? 0 : 60000;
  const plan = {
    repo,
    branch,
    control: settingsPath(roots.config),
    wake,
    ignorePaths: [
      retainedTuiFiles(repo, settings).size
        ? path.join(roots.state, "latest", "tui", "tabs.json")
        : path.join(roots.state, "latest", "tui"),
      ...[...scope.skills].map((name) => path.join(roots.agents, name)),
    ],
    head: known,
    watch: [...new Set(watch)],
    ignoreDirs: [
      ...new Set([...SETTLE_SKIP_DIRS, ...settings.guard.skipDirs, ...MACHINE_STATE_DIRS]),
    ],
    ignoreFiles: [...new Set([...SETTLE_SKIP_FILES, ...MACHINE_STATE_FILES])],
    pollMs,
    quietMs,
    fullMs: 900000,
    maintenanceMs: maintenanceDelay(settings, state, now) ?? -1,
  };
  if (Buffer.byteLength(JSON.stringify(plan)) > MAX_RESPONSE - 512)
    throw new Error("Plan too large");
  return plan;
}

type WorkerStatus = "ready" | "ok" | "disabled" | "deferred" | "failed" | "rejected";
interface Reply {
  version: 1;
  generation: number;
  status: WorkerStatus;
  elapsedMs: number;
  retryMs: number;
  changed?: boolean;
  plan?: ReturnType<typeof workerPlan>;
}

export async function workerReply(
  input: string,
  roots: Roots,
  create: (settings: Settings) => AutosyncDeps,
): Promise<Reply> {
  const start = performance.now();
  let generation = 0;
  const result = (status: WorkerStatus, retryMs = 0): Reply => ({
    version: VERSION,
    generation,
    status,
    elapsedMs: Math.round(performance.now() - start),
    retryMs,
  });
  let request: Request;
  try {
    request = decodeRequest(input);
    generation = request.generation;
  } catch {
    return result("rejected");
  }
  try {
    const settings = loadSettings(roots.config);
    if (settings.autosync.scheduler !== "native" || settings.autosync.enabled !== true)
      return result("disabled");
    const deps = create(settings);
    requireOwner(settings, deps.fleet, true);
    const delay = (s: Settings) =>
      Math.min(
        3600000,
        Math.ceil(
          Math.max(
            0,
            s.autosync.pausedUntil - deps.now(),
            backoffRemainingMs(readState(roots), deps.now()),
          ),
        ),
      );
    const plan = workerPlan(roots, settings, deps.now());
    if (request.reason === "plan") return { ...result("ready", delay(settings)), plan };
    if (delay(settings)) return result("deferred", delay(settings));
    const run = await runAutosync(deps, request.reason, "native");
    const latest = loadSettings(roots.config);
    requireOwner(latest, deps.fleet, true);
    if (!latest.autosync.enabled || latest.autosync.scheduler !== "native")
      return result("disabled");
    if (!run.ok) return result("failed", Math.max(5000, delay(latest)));
    if (run.action === "skip") {
      const state = readState(roots);
      const last = request.reason === "remote" ? state.lastReceiveAt : state.lastAttemptAt;
      const throttle = last && last <= deps.now() ? NATIVE_FLOOR_MS - (deps.now() - last) : 0;
      return result(
        "deferred",
        Math.min(3600000, Math.max(2000, run.retryMs ?? 0, delay(latest), throttle)),
      );
    }
    const next = workerPlan(roots, latest, deps.now());
    if (!next.head) return result("failed", 5000);
    return { ...result("ok"), plan: next, changed: !!run.changed };
  } catch {
    return result("failed", 30000);
  }
}

export async function workerStdin(roots: Roots, create: (settings: Settings) => AutosyncDeps) {
  let input = "";
  for await (const chunk of process.stdin) {
    input += chunk.toString("utf8");
    if (Buffer.byteLength(input) > MAX_REQUEST) break;
  }
  const reply = await workerReply(input, roots, create);
  process.stdout.write(`${JSON.stringify(reply)}\n`);
}
