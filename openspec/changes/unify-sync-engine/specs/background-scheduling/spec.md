# Background scheduling

## Purpose

Keep opted-in machines current while the application is closed without repeating full synchronization work on idle machines.

## ADDED Requirements

### Requirement: Avoid idle work
The optional native scheduler SHALL coalesce file events and check the selected remote branch on a separate deadline. An unchanged check outside a full-check or maintenance deadline MUST NOT start a reconciliation worker or wait for a publication slot.

#### Scenario: Idle interval
- **WHEN** the known branch tip is unchanged and no local work or maintenance is due
- **THEN** one scheduled remote check results in zero full worker starts

#### Scenario: Repeated atomic saves
- **WHEN** a file is saved, replaced and saved again during the quiet window
- **THEN** the scheduler waits for the last change to settle before dispatching a single reconciliation

### Requirement: Maintain convergence
Missed events, unavailable watches, restarting the scheduler and returning from sleep SHALL be covered by a periodic full reconciliation. A failed check MUST NOT be mistaken for an unchanged branch. A change observed during an active worker MUST remain pending until covered by successful work.

#### Scenario: Dropped event
- **WHEN** a change has no matching watcher notification
- **THEN** the next eligible full check reconciles it

#### Scenario: Offline remote
- **WHEN** the remote fails several times and then becomes available
- **THEN** retries back off, the old known head is not advanced on failure, and a new remote head wakes the worker

#### Scenario: Worker busy
- **WHEN** another event arrives after dispatch but before the worker exits
- **THEN** the scheduler retains it and never starts a concurrent writer

### Requirement: One authoritative core
The existing worker SHALL enforce enrolment, pause, backoff, quiet time, lock ownership, change limits and recovery for all automatic runs. A scheduler message MUST NOT invoke force, select arbitrary commands, or grant a machine new permissions.

#### Scenario: Pause during wait
- **WHEN** the machine is paused while waiting for a stagger slot
- **THEN** the worker rechecks admission and does not publish or project changes

#### Scenario: Version mismatch
- **WHEN** the scheduler and worker have incompatible protocol versions
- **THEN** the request fails without applying a change, and the timer-based workflow remains available

### Requirement: Independently due maintenance
The system SHALL distinguish low-frequency maintenance from ordinary file changes, with machine-local deadlines and no competing automatic writers.

#### Scenario: Frequent edits
- **WHEN** several successful changes are published before a maintenance interval expires
- **THEN** no repeated maintenance is performed merely because of those changes

#### Scenario: Quiet machine
- **WHEN** maintenance is due on an otherwise quiet enrolled machine
- **THEN** due work is considered without requiring a user to edit a file or open the application
