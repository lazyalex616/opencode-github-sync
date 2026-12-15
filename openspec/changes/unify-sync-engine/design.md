# Design

## Context

The public client keeps a dedicated Git checkout alongside a machine-only settings directory. An earlier workflow tracked the application config directory itself and mirrored external trees under it. They have different locks, metadata authors and deletion rules. The current development branch adds path filters and JSON key scopes, but treats any excluded key present on disk as removable. A normal timer can also check for remote work and fetch the same branch again in one pass.

## Goals / Non-Goals

- Keep the TypeScript/Node.js core as the only component that stages, merges, publishes, projects, recovers or runs maintenance. Allow cheap native scheduling without making Go a prerequisite for CLI or plugin use.
- Make per-item sharing explicit, previewable and safe through normal and force flows. Preserve existing defaults for repositories without these policies.
- Preserve private behavior by mapping responsibilities, not by importing one operator's installation into a public package. No running scripts from policy, automatic account changes, production task installation or live migration.

## Decisions

### 1. Measure before switching scheduling owners

Instrument scheduled passes at the worker boundary. Use monotonic elapsed time and a fixed vocabulary for phases and Git operations. An asynchronous context belongs to exactly one cycle. Reuse local log rotation. Do not record filenames, URLs, arguments, errors or content in the measurement. Count nested Git costs independently rather than subtracting unrelated timers. A cold-start number alone cannot predict end-to-end performance.

### 2. One evaluator for files, skills and MCP keys

The shared `opencode-sync.policy.jsonc` gains `items.mcp` and `items.skills`. Values are `true`, `false`, or a nonempty list of aliases / `@group` references. An absent entry inherits normal handling. Explicit `false` means independent on each machine, including an existing installation. It is not a fleet deletion. Machine-local categories and older restrictions can narrow, never widen, that choice. Validate the entire shape before staging. Policy cannot supply executables, change a client identity or switch on autosync.

Resolve against the checkout before staging and again after integration. Handle both global config filenames, literal dotted names, native and legacy MCP paths, bundled skill directories and the external skill root. Keep `disabled` and the full server object as data. Avoid package installation as a side effect of an MCP rule. Respect all filtering in upstream reconcile, force, mark-based deletion, lock files and availability previews.

Use range edits for JSONC. Restore protected keys from the shared side on publication. On projection preserve independent entries; compare managed entries with the last applied shared version before retracting. A mismatch is a local edit, not consent to overwrite it. Keep an unknown identity conservative. A local policy change that expands membership must not treat a formerly invisible item as a local deletion. Older `scopes` arrays remain supported. Git history is shared; this is not an access-control mechanism.

### 3. A native scheduling client, not a second sync engine

Use an opt-in Go companion and a versioned Node worker entry. The caller selects the installed executable and local working roots. Resolve paths as argument arrays, never shell source. Node supplies a bounded plan containing only the selected branch, local watch paths, known head, deadlines and flags. The scheduler is a user process with no listener; a Windows build must not steal focus. No live subscription is installed by building or upgrading the package.

The scheduler combines file events, a read-only remote-tip check, maintenance deadlines and a periodic reconciliation deadline. Coalesce into a dirty generation; do not clear a generation that advanced during dispatch. Failed probes are unknown, not clean. Invalidated watches and wake from sleep must converge by a bounded full check. Keep the previous remote watermark until the worker confirms reconciliation. No unverified worker response can advance it. Avoid polling the whole tree. A full rewrite in Go would duplicate the highest-risk code; starting Node on every tick would retain most idle costs.

The Node worker validates the request, re-reads opt-in, timing, pause, quiet time and backoff, and enters the same lock as the timer, plugin and CLI. A remote-only wake may use the existing full reconciliation when a local change is pending. If a prior fetch is reusable, validate its remote, branch and tip before consuming it. Publication races still use bounded retries. Keep low-frequency work on its own clock; work that affects sync input still runs before staging on the winning worker. The legacy timer remains the default. A foreground pilot and a timer must never be concurrent schedulers for one profile.

### 4. Preserve behavior through a compatibility boundary

Keep the independent checkout model; do not add a second implicit sync root. Offer a read-only layout assessment with counts and named categories for manifest coverage, runtime exclusions, legacy mirrors, identity, integration and writer conflicts. An unclassified legacy repository blocks adoption rather than being fed to the ordinary upgrade code. Rehearsals use disposable local bare repositories and synthetic homes. The worker must not treat an unreadable directory as a request to remove an entire skill tree.

Map the legacy control plane (enrolment, scheduling, quiet windows, notifications, locks), data plane (metadata, incremental mirror, structural conflicts, recovery, last-applied proofs), and private maintenance separately. Preserve old entry points behind the same owner. Keep existing opt-in boundaries unchanged. Built-in operations are selected by typed policy; site-only integrations remain locally owned and individually accounted for. The handover stays blocked while any capability lacks parity evidence.

## Risks / Trade-offs

- Missed watch events or atomically replaced directories → refresh watches and retain a full-check deadline; include overflow and resume fixtures.
- A slow remote or a lost push → timeouts, separate retry lanes and pending changes until acknowledged. Never treat a network failure as convergence.
- A missing or malformed client identity → do not install or retract restricted data. Preserve edits and require a valid selection for the next projection.
- Native runtime divergence → typed protocol, synthetic round trips, fallback timer and per-platform checks. No source compilation on end-user machines as a side effect of npm install.
- Mixed client generations → deploy policy readers before enabling new rules. A policy is not a mechanism for denying repository access.

## Migration Plan

1. Run synthetic comparisons, including a last-skill deletion, policy-only join/leave, an interrupted projection, independent overrides, a missing watch and an offline peer.
2. Prepare a manifest, identity mapping and integration parity checklist separate from the public fixtures. Compare only isolated projections and keep a read-only shadow result.
3. Require explicit operator approval before changing any real repository, trigger, installation or published version. Quiesce old writers, include offline machines, reconcile pending edits, agree on a head and designate one owner. Otherwise remain on the original workflow.
4. On a failed handover, pause the new writer, preserve intervening edits, reconcile the agreed head and return ownership to the old path. Never run both writers or erase the old implementation as part of adopting the new one.
