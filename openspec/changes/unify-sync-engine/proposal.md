# Proposal

## Why

Most scheduled invocations find nothing to transfer. Multiple sync implementations also disagree about which machines own a file. A fast scheduler is useful only if it preserves the existing merge, recovery and offline behavior and prevents an excluded machine from undoing a peer's work.

## What Changes

- Measure actual sync phases, intentional waiting and Git/network work independently, using bounded local diagnostics.
- Add an optional per-user Go scheduler. Coalesce filesystem events and perform cheap remote checks. Invoke the existing Node core on real changes, uncertainty, maintenance or a full-check deadline. Keep timer-only operation available.
- Expose named MCP and skill decisions, machine groups and readable previews in the shared policy workflow. Separate distribution from enablement, respect local edits and prevent excluded devices from propagating deletes.
- Bring the safety properties of an established configuration-root sync workflow into the independent working-copy model. Preserve capabilities behind explicit compatibility boundaries and provide a read-only migration assessment before any handover.

## Capabilities

### New Capabilities

- `sync-observability`: comparable, payload-free cycle and phase measurements.
- `item-distribution`: item-level policy, preview and safe group transitions.
- `background-scheduling`: bounded, event-driven scheduling and existing worker compatibility.
- `fleet-continuity`: legacy workflow preservation, adoption checks and single-writer recovery.

### Modified Capabilities

None. This repository has no previously archived OpenSpec capabilities.

## Impact

Changes affect the CLI, config projections, skill mirror and registry, autosync, packaging and isolated tests. Native builds add a Go toolchain dependency for maintainers only. No automatic opt-in, repository relocation, installation of a system service, public release, or change to provider authorization is part of applying this change.
