# Tasks

## 1. Establish a measurable baseline

- [x] 1.1 Inventory the prior workflow and the current branch, and record the preservation contract and observable migration gates in the project plan.
- [x] 1.2 Add bounded local cycle measurements. Verify that a no-op, a delayed push and a failure are distinguishable and no input values enter measurements.
- [x] 1.3 Reduce duplicate network work in the ordinary no-change path without weakening remote verification. Check Git call counts against a local bare repository and document how to read the measurements.

## 2. Resolve audiences and preserve local work

- [x] 2.1 Add `items.mcp` and `items.skills` with all, off, inherit and selected groups. Test aliases, invalid selectors, group cycles and interaction with existing restrictions.
- [x] 2.2 Provide a read-only policy explanation for a chosen machine and document both a simple and grouped policy. Verify that inspection never changes files or exposes server values.
- [x] 2.3 Apply MCP decisions in both directions, retaining disabled state, local-only entries, comments and overrides. Test literal names, both config files, policy-only join/leave, sibling updates and force.
- [x] 2.4 Apply skill decisions to the live skill stores, both lock directions and upstream maintenance. Test distinct local contents, a hidden upstream install, a missing source and deletion of the last shared skill.
- [x] 2.5 Exercise two members and one nonmember in synthetic Git homes. Verify converged content after a third-machine push, membership change and interrupted sync.

## 3. Separate scheduling from reconciliation

- [x] 3.1 Define a versioned Node worker contract and a local opt-in gate. Test mismatches, pause, an occupied lock and rechecking the quiet window before a write.
- [x] 3.2 Implement Go scheduling for event bursts, independent remote and maintenance deadlines, contention, retry and periodic full reconciliation. Verify with a fake clock including an idle hour and a change during work.
- [x] 3.3 Connect a native watcher and bounded read-only remote probe to the worker. Test atomic saves, lost watches, unchanged and changed refs, failure and shutdown without installing a service.
- [x] 3.4 Add a reproducible optional native build and a documented compatibility fallback. Verify Go tests, vet, platform builds and a bounded synthetic Node/Go protocol round trip.

## 4. Protect the migration boundary

- [x] 4.1 Protect machine-only state and guard stale/missing skill sources. Verify excluded state is neither uploaded nor removed locally in regular and forced flows.
- [x] 4.2 Add a read-only legacy adoption assessment. Validate with a synthetic config-root worktree containing ordinary files, mirrors, local edits and a competing writer. Confirm the index and source are unchanged.
- [x] 4.3 Prove compatibility of fleet identity, legacy merge/recovery rules, maintenance and command surfaces against the preservation ledger. Document any retained private dependency and prevent cutover while a row lacks evidence.
- [x] 4.4 Rehearse adoption, shadow comparison and rollback with isolated homes including an offline peer. Verify that exactly one owner can publish at each transition and that user edits survive.

## 5. Review

- [x] 5.1 Update both languages of the README and changelog and verify documented syntax against the implementation. Inspect the diff for accidental private identifiers or environment-specific paths.
- [x] 5.2 Run strict OpenSpec validation, lint, typecheck, build and the isolated full regression suite. Record exact results and unmet parity gates in the handoff.

## Workflow follow-up

- Archive only after all tracked work has evidence. Release, publication, real pilot, fleet cutover and decommissioning the old implementation are separate operator decisions.
