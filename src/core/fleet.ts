import { hostAlias, sanitizeAlias } from "./host.js";
import type { Settings } from "./settings.js";

// All facts and executable adapters are supplied by the local installation.
// Nothing in the checkout can assert ownership, enrol a host or name a hook.
export const preservationGates = [
  "P01",
  "P02",
  "P03",
  "P04",
  "P05",
  "P06",
  "P07",
  "P08",
  "P09",
  "P10",
  "P11",
  "P12",
  "P13",
] as const;
type Gate = (typeof preservationGates)[number];
export interface MachineFacts {
  hostname: string;
  fingerprint: string;
}
export interface Binding extends MachineFacts {
  alias: string;
  automatic: boolean;
}

export function resolveBinding(bindings: Binding[], facts: MachineFacts): Binding | undefined {
  if (!facts.hostname?.trim() || !facts.fingerprint?.trim()) return;
  const matches = bindings.filter(
    (b) =>
      b.hostname.toLowerCase() === facts.hostname.toLowerCase() &&
      b.fingerprint === facts.fingerprint,
  );
  const match = matches[0];
  if (
    matches.length !== 1 ||
    !match ||
    match.alias !== sanitizeAlias(match.alias) ||
    ["unknown", ".", ".."].includes(match.alias)
  )
    return;
  if (bindings.filter((b) => b.alias === match.alias).length !== 1) return;
  return match;
}

export interface HandoverEvidence {
  owner: "legacy" | "independent" | "shadow";
  /** The local handover epoch compared to the active, separately enforced fence. */
  epoch: string;
  activeEpoch: string;
  fenced: boolean;
  pendingReconciliation: boolean;
  agreedHead: string;
  observedCutoverHead: string;
  evidence: Partial<Record<Gate, string>>;
}

export function handoverBlockers(proof?: HandoverEvidence): string[] {
  const missing: string[] = preservationGates.filter((id) => !proof?.evidence?.[id]?.trim());
  if (!proof || !proof.epoch || proof.epoch !== proof.activeEpoch || proof.fenced !== true)
    missing.push("writer-fence");
  if (
    !proof ||
    proof.pendingReconciliation !== false ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(proof.agreedHead) ||
    proof.agreedHead !== proof.observedCutoverHead
  )
    missing.push("agreed-baseline");
  if (proof?.owner !== "independent") missing.push("writer-owner");
  return missing;
}

export interface FleetAdapter {
  /** Read-only, refreshed under the lock and immediately before publication. */
  observe: () => { facts: MachineFacts; bindings: Binding[]; handover: HandoverEvidence };
  /** Private, bounded maintenance. The adapter owns per-operation deadlines. */
  maintenance: (now: number, automatic: boolean) => void;
  /** Opaque private projections. The public code never handles site-specific data. */
  beforeStage: () => void;
  afterApply: () => void;
}

export function requireOwner(settings: Settings, adapter?: FleetAdapter, automatic = false) {
  if (!settings.compatibility?.fleet) return;
  if (
    !adapter ||
    [adapter.observe, adapter.maintenance, adapter.beforeStage, adapter.afterApply].some(
      (fn) => typeof fn !== "function",
    )
  )
    throw new Error("Fleet profile requires a local integration");
  const { facts, bindings, handover } = adapter.observe();
  const binding = resolveBinding(bindings, facts);
  if (
    !binding ||
    binding.alias !== hostAlias(settings.machineAlias) ||
    (automatic && binding.automatic !== true)
  )
    throw new Error("Machine is not enrolled for this operation");
  const blocked = handoverBlockers(handover);
  if (blocked.length) throw new Error(`Handover blocked: ${blocked.join(", ")}`);
  if (settings.autosync.autoUpdate || settings.sessions.enabled || settings.includeCredentials)
    throw new Error("Fleet profile requires independent updates and private state owners");
  if (!settings.compatibility.preserveMetadata)
    throw new Error("A fleet handover cannot rewrite repository metadata");
  return adapter;
}
