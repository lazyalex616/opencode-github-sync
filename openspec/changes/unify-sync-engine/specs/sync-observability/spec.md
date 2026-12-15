# Sync observability

## Purpose

Operators can distinguish the cost of starting a worker from waiting for peers, reading files, transferring data and applying changes.

## ADDED Requirements

### Requirement: Measure by phase and outcome
Each measured cycle SHALL report elapsed time, action and outcome, intentional delay, scan, maintenance, stage-in and write-out time, and counts and durations of Git commands grouped by operation. Nested durations SHALL NOT be presented as additive or as CPU usage.

#### Scenario: A no-change cycle
- **WHEN** the scheduled worker finishes without transferring any changes
- **THEN** its record distinguishes no change from a transfer, a blocked cycle and an error
- **AND** remote operations can be counted without parsing translated log messages

#### Scenario: Staggered publication
- **WHEN** two machines publish the same input after different delays
- **THEN** a reader can distinguish the wait from the work on each machine

### Requirement: Diagnostics stay local and do not alter sync results
Timing diagnostics MUST be bounded and local, omit file contents, paths, command arguments and message text, and never cause a successful sync to fail.

#### Scenario: Diagnostic output unavailable
- **WHEN** diagnostics cannot be written
- **THEN** the original worker outcome and lock release behavior are preserved

#### Scenario: Git fails with private text in the error
- **WHEN** a Git invocation fails
- **THEN** the measurement contains only a classification, counts and durations, not the arguments or error text
