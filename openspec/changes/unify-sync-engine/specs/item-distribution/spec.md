# Item distribution

## Purpose

Share selected MCP registrations and skills between the machines that use them while keeping unrelated configuration synchronized everywhere it is already eligible.

## ADDED Requirements

### Requirement: Independent audiences
Operators SHALL be able to choose for each MCP and each skill independently: inherit existing rules, share on every eligible machine, keep local, or select exact machine aliases and named groups. An item choice MUST NOT override a disabled category or turn on an MCP, install its executable or activate autosync.

#### Scenario: Same name, different item kinds
- **WHEN** a disabled MCP called `layout.preview` is shared with two workstations and the skill of that name is local only
- **THEN** only those workstations receive that literal server name with its disabled flag intact
- **AND** the skill stays independent, including its installation record

#### Scenario: Conflicting selectors
- **WHEN** an older scope and a new item rule both restrict an item
- **THEN** only machines permitted by both can receive or upload it

#### Scenario: Invalid policy
- **WHEN** an audience has an invalid type, an empty list, an unknown group or a cycle
- **THEN** the sync fails before applying the affected content instead of expanding the audience

### Requirement: Inspect without applying
The client SHALL explain the computed item policy and target aliases without exposing server arguments or skill contents. Inspection MUST NOT install tools, migrate the checkout, run synchronization or alter machine settings.

#### Scenario: Preview as another machine
- **WHEN** an operator previews an item for a laptop
- **THEN** the operator sees the policy decision for that laptop and the current machine does not change identity

### Requirement: Bidirectional isolation
An excluded machine MUST NOT publish, overwrite or delete the shared representation of a restricted item, including during a forced operation. It SHALL still exchange ordinary sibling settings. The rule applies to supported config files, skill directories, locks and upstream maintenance.

#### Scenario: Missing item, present sibling
- **WHEN** a laptop without a scoped MCP edits a model setting and pushes
- **THEN** both workstations keep their MCP, the model change arrives, and unrelated comments remain intact

#### Scenario: Local-only changes
- **WHEN** an independent MCP or skill differs on two machines and both sync
- **THEN** each machine retains its own copy and neither publishes it to the other

#### Scenario: Downloaded skill
- **WHEN** maintenance runs outside a downloaded skill's group
- **THEN** it neither acquires that skill nor publishes its absence as a removal

### Requirement: Safe membership transitions
Joining a group SHALL deliver the item even if only the policy changed. Leaving SHALL retract only a proven managed copy that has not been customized, keeping recoverable data. Ambiguous ownership, identity failure or concurrent edits MUST NOT trigger destructive cleanup.

#### Scenario: Leave and rejoin
- **WHEN** one workstation leaves and later rejoins a group without another change to the item
- **THEN** an unchanged managed copy disappears on departure, the other workstation retains it, and it returns on rejoin

#### Scenario: Edited or unknown copy
- **WHEN** an excluded machine already owns a different registration or locally edited skill
- **THEN** the local copy survives a sibling change and cannot replace the shared item

#### Scenario: Last shared skill deleted
- **WHEN** a member removes the last synchronized skill and another member receives that removal
- **THEN** the next push does not resurrect an unchanged copy or remove a never-shared skill
