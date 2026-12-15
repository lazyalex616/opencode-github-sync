# Fleet continuity

## Purpose

Allow an established fleet to adopt the shared engine without losing existing user behavior, private integrations, uncommitted work or recovery history.

## ADDED Requirements

### Requirement: Preserve existing capabilities by contract
Each legacy responsibility MUST have a named destination and evidence before a live handover. User-local preferences, maintenance, startup behavior, merge rules, notification conventions, per-device exclusions and legacy command entry points MUST remain available. Public installations MUST NOT require a private module or receive private data.

#### Scenario: Unmapped integration
- **WHEN** the operator reviews a source tree with a private responsibility that lacks a verified equivalent
- **THEN** the migration report identifies it as unresolved and does not authorize replacing the old writer

#### Scenario: Unmodified installation
- **WHEN** a current timer-based installation updates without opting into a fleet profile or native scheduling
- **THEN** existing CLI and plugin workflows still work and no native scheduler is registered

### Requirement: Inspect migration without changing the source
The adoption assessment SHALL compare the tracked layout against the target manifest, flag unclassified content and conflicting owners, and never print file contents. A live config-root repository MUST NOT be treated as an ordinary first link or silently migrated.

#### Scenario: Legacy worktree
- **WHEN** a legacy configuration repository has a scripts tree, a separate skill mirror and uncommitted work
- **THEN** assessment leaves files, index and remotes unchanged and reports uncovered roots and worktree conflicts

### Requirement: Single-writer handover
An unattended client MUST NOT enable a second writer over a legacy worktree. Shadow evaluation SHALL not publish or invoke side-effecting extensions. A migration rehearsal MUST demonstrate recovery to the previous agreed state without losing intervening edits.

#### Scenario: A stale or offline writer returns
- **WHEN** ownership cannot be established or an old client may still publish
- **THEN** handover remains blocked and the existing system remains authoritative

### Requirement: Preserve machine-local data and recoverable edits
Machine-only state, generated skill dependencies and runtime artifacts MUST NOT become shared by an upgrade. The sync engine SHALL preserve changes made since the last applied baseline, and fail safely on stale or missing evidence instead of inferring fleet-wide deletion.

#### Scenario: Empty skill source after an interruption
- **WHEN** the repository contains a skill but the source is absent with no valid record of application
- **THEN** unattended publication does not erase the skill

#### Scenario: Local state churn
- **WHEN** a machine records new prompt media or maintenance state
- **THEN** it neither publishes those bytes nor replaces another machine's local copies
