import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

type Phase = "wait" | "scan" | "maintenance" | "stageIn" | "writeOut";
type Outcome = { action: "push" | "pull" | "receive" | "skip"; ok?: boolean; changed?: boolean };
const kinds = ["ls-remote", "fetch", "push", "pull", "merge", "commit", "add", "diff"];

function counters() {
  return {
    phasesMs: { wait: 0, scan: 0, maintenance: 0, stageIn: 0, writeOut: 0 },
    git: {} as Record<string, { calls: number; ms: number }>,
  };
}

const active = new AsyncLocalStorage<ReturnType<typeof counters>>();
const elapsed = (start: number) => Math.round(performance.now() - start);

// Only closed-vocabulary fields go into this record. In particular do not log
// branch names, errors, arguments or the arbitrary trigger supplied by a caller.
export async function measureCycle<T extends Outcome>(
  log: (line: string) => void,
  run: () => Promise<T>,
): Promise<T> {
  const metrics = counters();
  const start = performance.now();
  let action: Outcome["action"] = "skip";
  let outcome = "failed";
  try {
    const result = await active.run(metrics, run);
    action = result.action;
    if (result.ok !== false) {
      outcome = action === "skip" ? "blocked" : result.changed ? "changed" : "unchanged";
    }
    return result;
  } finally {
    try {
      log(
        `cycle ${JSON.stringify({ version: 1, action, outcome, elapsedMs: elapsed(start), ...metrics })}`,
      );
    } catch {
      // Optional diagnostics must never mask the worker result.
    }
  }
}

export function timed<T>(phase: Phase, work: () => T): T {
  const metrics = active.getStore();
  if (!metrics) return work();
  const start = performance.now();
  try {
    return work();
  } finally {
    metrics.phasesMs[phase] += elapsed(start);
  }
}

export async function timedAsync<T>(phase: Phase, work: () => Promise<T>): Promise<T> {
  const metrics = active.getStore();
  if (!metrics) return work();
  const start = performance.now();
  try {
    return await work();
  } finally {
    metrics.phasesMs[phase] += elapsed(start);
  }
}

export function startGitTimer(command: string | undefined) {
  const metrics = active.getStore();
  if (!metrics) return;
  const kind = command && kinds.includes(command) ? command : "other";
  metrics.git[kind] ??= { calls: 0, ms: 0 };
  const stat = metrics.git[kind];
  stat.calls++;
  const start = performance.now();
  return () => {
    stat.ms += elapsed(start);
  };
}
