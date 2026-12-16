# Changelog

[简体中文](./CHANGELOG.zh-CN.md)

## 4.1.1

- Machine aliases now preserve Chinese and Japanese characters so item rules can distinguish devices correctly. (#23)

## 4.1.0

Upgrade all computers that share the repository before enabling item rules. Older clients do not enforce them. Native scheduling is opt-in and built from source.

- Add independent `items.mcp` and `items.skills` audiences, literal names, nested groups and read-only `scope --machine` previews. Preserve JSONC comments, local-only copies, locks and disabled servers on membership changes.
- Add an optional source-built Go scheduler and a versioned Node worker. Coalesce saves, skip idle worker launches, retry failed checks and reconcile missed events. The Node timer remains the default.
- Record bounded, local cycle timings and Git call counts. Skip redundant network work when all three branch tips agree and there are no staged changes.
- Add read-only `assess`, explicit compatibility settings and handover checks. Protect machine-local state, generated dependencies and edits made during a sync. Require an independent checkout when changing repository identity.
- Scope skills, selected OpenCode keys, manifest patterns and extra paths to machine aliases or groups.
- Reconcile skill deletions against the last completed sync, even when the last skill disappears. Retire unchanged copies into recovery and preserve local edits.
- Run push and pull previews in a disposable checkout. A first-link preview no longer applies remote files, and a linked preview leaves the working tree, index and tracking refs alone.
- Leave explicitly independent skill junctions under installer control. Respect byte-exact attachments during ownership checks and preserve individually reviewed, already tracked UI preferences in the optional fleet profile.

### CI
- Run the test and installer matrices on Ubuntu and Windows only. macOS support in the CLI and plugin is unchanged.
- Exercise the optional Go scheduler with the built CLI on both platforms and verify the packed entry points.

### Documentation
- Added diagrams for the Git working copy, autosync decisions, local overrides and session transfer in both languages.
- Shortened the [quick start](./README.md) and split the reference into illustrated guides for [setup](./docs/setup.md), [settings](./docs/configuration.md) and [recovery](./docs/troubleshooting.md).

## 4.0.0

Implements the full proposal of #14. The first run upgrades a 3.x machine on its own (see **Upgrading** below); 3.4 and 4.0 machines can share one repository while you upgrade them one by one.

### Changed
- **`~/.config/opencode` is no longer a git repository.** The working copy moves to `~/.config/opencode-sync/repo`, a folder the tool owns. Before each sync the listed config files are copied in; after git has brought in other machines' work, the result is copied back. A live file is only replaced if nobody edited it since it was read; a local edit made in between is kept and shared on the next push.
- **Deny by default.** Only files a manifest lists are synced from `~/.config/opencode`. The shared list is `opencode-sync.manifest` at the root of the repository (`+path`, `-path`, `*`, `**`, a trailing `/` for a folder, last match wins); without it a built-in default lists what OpenCode itself reads. A helper script, or a file a new OpenCode release writes there, stays local until it is added. Each machine can add its own lines (`manifest` in its settings), and a category switched off becomes `-` rules for that machine.
- **The tool's own files leave the config folder.** Settings are `~/.config/opencode-sync/machine.jsonc`, overrides `overrides.jsonc`, runtime bookkeeping (autosync state and the pause) `state.json`, plus `logs/` and the sync lock. The shared policy (`opencode-sync.policy.jsonc`) stays at the root of the repository.

### Added
- `opencode-sync manifest [list | add | exclude | local-add | local-exclude] <path>`.
- `opencode-sync status` shows how many entries of the config folder are not synced; `manifest` lists them.
- Preview channel: a version with a pre-release suffix is published under `next` and marked as a GitHub pre-release. A stable install never updates to a preview; a preview install follows the newer of `next` and `latest`.

### Upgrading
- Automatic on the first run: `.git` and the mirror folders are renamed into `~/.config/opencode-sync/repo`, the settings and overrides are copied into the tool's home, and the old 3.x files go to the recovery folder. If the repository shared a root file or folder the default manifest does not list, a manifest that keeps sharing it is written. OpenCode's own files are not touched, and any failure undoes the move.
- A 3.x machine with auto-update switched on moves to 4.0 by itself on its next daily check; others upgrade with `npm install -g opencode-github-sync@latest`.
- 3.4 and 4.0 machines can share one repository while you upgrade; the repository format is unchanged.
- See [Roll back to 3.4.1](./docs/troubleshooting.md#roll-back-to-341) to undo the migration.

### Contributors
- @Ivony — proposed the restructure in #14

## 3.4.1

### Fixed
- **`install.ps1` finds Node.js installed through nvm-windows 2 (#17).** nvm-windows 2, which `scoop install nvm` installs, puts `npm` on PATH as `npm.exe` in its shim folder, with no `npm.cmd`. The installer only looked for `npm.cmd`, so it reported Node.js as missing and offered to install it with winget. It now uses the first `npm.cmd` or `npm.exe` on PATH for every npm call, and still never `npm.ps1`, which a Restricted execution policy blocks. A CI job now installs Node.js through scoop and nvm-windows and runs the installer against it.

### Contributors
- @abrown28 — reported #17

## 3.4.0

### Added
- **State sync in the menu (#12).** "What to sync → Categories" now has a checkbox for the state folder (`~/.local/state/opencode`: UI state and model lists), so `includeState` no longer needs a hand edit.
- **Shared sync policy (#14).** `opencode-sync.policy.jsonc` in the config folder is committed, unlike the settings file, so every machine reads the same intended scope. It may set `includeSkills`, `includeState`, `extraPaths`, `categories`, `sessions`, `guard` and `upstreamSkills`; repository, alias, proxy, language, autosync timing and credentials in it are ignored. Effective settings are defaults, then the policy, then this machine's own file, so a value set locally always wins, and the menu only saves values that differ from the policy. When the policy turns state or sessions off, a machine following it removes `_state/` or `_sessions/` from the repository index on its next push (files on disk are untouched).
- **Downloaded skills from upstream (opt-in).** With `upstreamSkills.enabled`, skills installed with the `skills` CLI from a remote source leave the repository. Machines share one small record per skill in `_upstream/` instead, and each autosync run installs what other machines added, moves what they removed into the recovery folder (never `skills remove`), and updates from upstream every `updateHours` (default 24). Hand-written skills and downloaded skills taken over locally (`"sourceType": "local"` or a `localOwned` note in `.skill-lock.json`) stay repository-synced, and a takeover recorded anywhere wins over an upstream record in the lock-file merge.

### Fixed
- **The state folder no longer breaks a sync while OpenCode is running (#13).** Pulling replaced `~/.local/state/opencode` as a whole by renaming folders, which fails with `EPERM`/`EBUSY` on Windows while OpenCode holds files open there. State is now mirrored file by file in both directions; a file that is locked or vanishes mid-copy is retried, then skipped for this run and reported, instead of failing the sync.
- **More machine-local state stays local (#13).** `_state/pty/` (background-service terminal records), `_state/latest/tui/` (open tabs and highlights), `locks/` at any depth and every `*.lock` are ignored, never copied in either direction, and removed from the index if an older version committed them, so they stop churning between machines.
- **A push no longer stops on a rebase conflict that a merge resolves.** Integrating remote commits tries a rebase first and falls back to a merge when the rebase conflicts; it stops only when the merge conflicts too, naming the conflicted files. A rebase that fails for another reason reports git's own message instead of a generic error.
- **Skill notes merge on their own.** `.gitattributes` marks `_agents/**/references/**/*.md` and `_agents/**/lessons-learned.md` as `merge=union`, so two machines appending to the same notes keep both additions. Config files (JSON/JSONC) still stop on a conflict.
- **Failure notifications reach the desktop from a task that runs while signed out.** Such a task runs in a session with no desktop, where the toast always failed silently. The toast is now handed to the signed-in user's session through a one-shot scheduled task started hidden through `wscript.exe`, so no window flashes.

### Contributors
- @cardin — reported #12
- @Ivony — reported #13 and #14

## 3.3.1

### Fixed
- **A session from a repository checked out at a different path lands in that repository (#10).** OpenCode 2 lists only the current project's sessions, and 3.3.0 found a session's project by its folder alone. When the same repository lived at `~/code/app` on one machine and `D:/work/app` on another, the session was parked in the home folder's project and never showed up in `/session` inside the repository. OpenCode 2 gives a repository the same project id on every machine (from its remote URL, else `.git/opencode`, else its first commit), so an imported session now goes to this machine's project with that id, in the same subfolder when it exists here.
- **Parked sessions move into their repository later.** A session that arrived before the repository was cloned or opened on this machine was parked in the home folder's project and stayed there. The next pull after OpenCode has opened the repository here moves it into the repository's project. Only the session's location changes.

### Contributors
- @spock64 — reported #10

## 3.3.0

OpenCode 2 support. [Upgrade each machine](./docs/troubleshooting.md#opencode-2) before or together with OpenCode 2.

### Security
- **OpenCode 2's `service.json` is never committed.** OpenCode 2 writes it into the config folder (service settings and a password) and into the state folder (URL, process id and a password). The config folder is the repository, so 3.2.0 committed the first, and the state mirror carried the second. Both are now ignored, removed from the repository on the next push, and this machine's own copy survives pulling an older commit that still has another machine's. Lock files, prompt history and recent-file lists (`_state/locks/`, `prompt-history.jsonl`, `frecency.jsonl`) are machine-local for the same reason. The files stay in the repository's history; the password only opens the local background service on that machine.

### Added
- **OpenCode 2 sessions.** Sessions are exported from and imported into OpenCode 2's own tables (`session_v2`, `session_message`, `session_part`, instruction and attachment rows, and the message counter a continued conversation needs). A fresh OpenCode 2 database has no `session` table, so 3.2.0 failed every push there with `no such table: session`. OpenCode 2 sessions travel as format 2 shards; OpenCode 1 and OpenCode 2 machines can share a repository, each importing its own kind and leaving the other's recent shards in place.
- **Imported sessions show up in `/session`.** OpenCode 2 lists only the current project's sessions, so each imported session is placed in the project OpenCode 2 uses for its folder on this machine, creating it the way OpenCode 2 would. A folder under the other machine's home folder is matched to the same folder under this one; a folder this machine does not have puts the session in the home folder's project.
- **`opencode-sync repair-sessions [--apply]`** moves sessions OpenCode 2 migrated from 1.x into the project where `/session` looks for them (the synthetic `global` project and stale project rows of the same repository hide them). Preview by default.
- **Credentials on OpenCode 2.** OpenCode 2 keeps accounts in its database and reads `auth.json` at most once (a database it creates fresh never reads it). With credential sync on, the account picked in OpenCode is written to `auth.json` before a push, and incoming accounts are applied to the database after a pull; a running OpenCode sees them on its next request. A renewed OAuth token updates the account in place, the later expiry wins a conflict, an account missing from an incoming copy never logs a machine out, and logging out on a machine removes the account from the shared copy. Change detection keeps only hashes, in `opencode-sync-credentials.json` next to the database.
- **One machine renews a shared ChatGPT login.** Refreshing an OpenAI OAuth login invalidates its old refresh token, so machines sharing one login logged each other out. With credential sync on, the scheduled job now claims `refs/leases/openai` in the sync repository (an atomic compare-and-swap on the server) and only the winner refreshes, three days before expiry; the next sync hands the new token to the others. Set `"openaiRefreshLease": false` to turn it off.
- **`cli.json`** (OpenCode 2's interface preferences) is part of the main config. Plugin entries that point into this machine's global plugins folder, which the 1.x-to-2 migration writes there, are dropped before sharing; OpenCode 2 finds those plugins without them.

### Changed
- OpenCode 2 reloads configuration by itself, so the restart hint now says a restart is needed only on OpenCode 1 or after a plugin changed.
- The database is opened with a 10-second busy timeout, because OpenCode 2's background service keeps it open.
- Repository links point to `lazyalex616/opencode-github-sync` (the account was renamed; the old links redirect).

### Fixed
- A received OpenCode 2 session is no longer exported back by the machine that received it.

## 3.2.0

### Added
- **One-line installers.** `install.ps1` (Windows PowerShell 5.1 and PowerShell 7) and `install.sh` (macOS, Linux) check for Node.js 18+ and git, offer to install a missing one through winget, Homebrew or the system package manager (they ask first and never install silently), run `npm install -g opencode-github-sync@latest`, and open the menu. `--mode`, `--repo`, `--interval`, `--lang`, `--proxy` and `--yes` run the whole setup non-interactively. Under `curl | sh` questions are read from the terminal, and on Windows the menu runs as its own process so it gets the keyboard.
- **Interactive menu.** `opencode-sync` with no arguments (or `opencode-sync menu`) opens a menu with arrow keys, hotkeys and checkboxes, and falls back to numbered prompts whenever input is not a terminal. Every existing subcommand still works and stays scriptable. First run offers: install the command only, link a repository, or link and make this the primary device with autosync. When the machine and the repository differ, it shows the differences and lets you pick a side; the losing side's files go to a recovery folder.
- **English and Simplified Chinese** for every menu and command string, detected from `OPENCODE_SYNC_LANG`, `LC_ALL`/`LC_MESSAGES`/`LANG` or the system locale, and switchable with `--lang` or from the menu.
- **Autosync driven by the operating system.** `opencode-sync autosync install|uninstall|enable|disable|status|run|reset|pause|resume`. Task Scheduler on Windows (logon, unlock, remote connect and a repeating timer; hidden through `conhost --headless` or a UTF-16 VBScript launcher), launchd on macOS, a systemd user timer on Linux with a crontab fallback. Each run pushes only when the synced trees have been quiet for a settle period, and otherwise receives only when this machine has nothing of its own in flight. Machines are staggered so they do not collide, failures back off from 30 to 60 minutes without ever giving up, a lost push race is retried rather than counted, and a desktop notification appears only when backing off starts and when it recovers.
- **What to sync** as checkboxes: main config, instruction files, agents, commands, plugins, skills, credentials and sessions. A switched-off category stays local in both directions.
- **Large-change guard.** A push that adds more than 300 files, more than 10 MB, or any file over 2 MB waits for confirmation (thresholds are adjustable). Autosync never confirms: it records a failure and notifies. The first push into an empty repository carries the whole existing setup, so only the single-file limit applies there. Generated directories (`node_modules`, `.venv`, `venv`, `__pycache__`, `dist`, `.cache`) are never staged.
- **Restore a file from history**, with the replaced version kept in the recovery folder.
- **Device list** built from commit history, and renaming this machine.
- **Network proxy** for git, gh and npm, applied to child processes only.
- **Preview** of what a sync would change before running it.
- **Support bundle** export with tokens, passwords and URL credentials removed.
- **Update** menu: check npm, upgrade, and an optional daily auto-update run by the autosync job.

### Changed
- When autosync is on, the plugin no longer pushes on idle (it still pulls at startup), so it never races the scheduled job.
- Sync commits carry an `Opencode-Sync-Device` trailer naming the machine.
- `link` accepts any git URL or local path in addition to `owner/name`.
- A forced pull, and the first pull onto a machine that already has files, copy the files they replace into `opencode-sync-recovery` under the data directory first. This covers new folders, non-ASCII file names, and local skills and extra-path files that the forced pull removes or overwrites.

### Fixed
- A push that loses a race with another machine rebases and retries up to three times instead of failing. A protected branch or a declined hook is reported as a failure rather than retried.
- The first push from a machine whose config directory is not yet a repository now writes the remote's skills out before staging, so it can no longer publish every skill it lacks as a deletion.
- Git runs with `core.quotepath=off` and English messages, so non-ASCII file names count toward the large-change guard and a lost push race is recognised on a localized git.

### Contributors
- @vitaly74 — OpenCode 2 plugin entrypoint (#6, 3.1.0)
- @aquelejota — deterministic shard export and working session tests (#5), analysis of #2, #3 and #4 (3.1.0)
- @logser13 — reported #2, #3 and #4 with reproductions and tested fixes (3.1.x)

## 3.1.1

### Fixed
- A push that rebased onto other machines' commits now writes the merged result out to the real directories (`~/.agents/skills`, state, data, extra paths). Previously the new files landed only in the repository, a later pull saw nothing incoming and skipped the write-out, and the next push staged the stale local tree and deleted another machine's new skills. A push with nothing local now fast-forwards and writes out the same way.
- The commit last written out is recorded in `.git/info/opencode-sync-stage-out`. When HEAD has moved past it (for example a push that stopped after the rebase), the next push or pull writes the repository out before doing anything else, so the gap can no longer be published as deletions.
- An `extraPaths` source that does not exist on this machine no longer deletes the shared repository copy. It is skipped and reported; other machines keep receiving it.
- Writing out a directory `extraPaths` entry no longer deletes local files that are not in the repository copy, so a tool's runtime files beside its synced config survive a pull. `--force` still makes it an exact copy. File entries continue to replace only that file.

## 3.1.0

### Added
- **OpenCode 2 support.** One package now loads on both OpenCode 1.x and 2.x. Thanks @vitaly74 (#6). How it works:
  - The default export is a single object that satisfies both loaders. OpenCode 2 looks for `{ id, setup }`: `setup(ctx)` registers the `opencode_sync` tool through `ctx.tool.transform`, subscribes to `session.idle` through `ctx.event.subscribe` for the optional idle push, and runs the startup pull. OpenCode 1.x (1.3.4 and later) sees the same object's `id` and `server()` and calls `server()` once, so the plugin is registered exactly once.
  - No dependency on `@opencode/plugin`; the V2 context is used structurally.
  - **Config key.** OpenCode 1.x reads only `"plugin"` and silently drops `"plugins"`. OpenCode 2 accepts both keys. The [plugin setup guide](./docs/setup.md#opencode-plugin) uses `"plugin": ["opencode-github-sync"]` for compatibility. Register the plugin only once because 2.x loads both lists.
  - Plugin cache pruning reads both keys, so a mixed fleet where some machines are on 1.x and some on 2.x keeps every plugin either version needs.
  - OpenCode 1.0–1.3.3 iterate every export and call each as a function, which the new object default export cannot satisfy. Stay on 3.0.1 there.

### Fixed
- Session import no longer cascade-deletes sessions. `INSERT OR REPLACE` deletes the conflicting row before inserting, so replacing a shared project row cascaded through `ON DELETE CASCADE` and removed every session imported before it. It is replaced by a real `INSERT ... ON CONFLICT DO UPDATE` upsert that never deletes and keeps newer-`time_updated`-wins per row. Reported with a tested fix by @logser13, cascade analysis by @aquelejota (#2).
- The synthetic `global` project is machine-specific, so it is no longer exported, and importing an older shard that carries it never overwrites the local row. Reported by @logser13, confirmed by @aquelejota (#4).
- Session shard export is deterministic: an unchanged session produces a byte-identical shard, so it no longer shows up as a change on every push. Reported by @logser13 (#3), fixed by @aquelejota (#5).
- The session tests now actually run under vitest; previously `node:sqlite` failed to load there and every session test returned early. Found and fixed by @aquelejota (#5).
- Plugin cache pruning reads both the `plugin` and `plugins` keys and understands `[spec, options]` tuples and `{ package }` objects, so a plugin listed in either form is no longer pruned from the cache. Follow-up to @vitaly74's #6.

### Changed
- The minimum supported OpenCode 1.x is now 1.3.4. OpenCode 1.0–1.3.3 cannot load this release; stay on 3.0.1 there.

### Contributors
- @vitaly74 — OpenCode 2 plugin entrypoint (#6)
- @aquelejota — deterministic shard export and working session tests (#5), analysis of #2, #3 and #4
- @logser13 — reported #2, #3 and #4 with reproductions and tested fixes

## 3.0.1

### Fixed
- `status` no longer reports the config file as uncommitted work on machines that use per-machine overrides. The file on disk is *supposed* to differ from the committed version once overrides are in play, so plain `git status` flagged it as modified forever — a warning the user could never clear. The config is now compared with overrides subtracted, so only genuine edits count.
- `git status --porcelain` output is parsed by pattern rather than at a fixed column offset. Output is trimmed before parsing, which removed the leading column of an unstaged entry and shifted every field after it, silently yielding a truncated filename.

## 3.0.0

Complete rewrite. The previous release was a set of shell-wrapped Node scripts; this is a typed library with two entry points and a real test suite.

### Added
- **OpenCode plugin.** Startup pull, optional push on idle, and an `opencode_sync` tool. The CLI remains, because a plugin cannot repair the configuration that stops the plugin from loading.
- **Per-machine overrides.** `opencode-sync.overrides.jsonc` is deep-merged into the config after every pull and subtracted again before every push, so an overridden key is invisible to sync in both directions.
- **Selective session sync.** Sessions are exported one at a time as gzipped JSON shards, selected by time window, explicit include list, project directory and per-session size cap. Import is a transactional upsert; the newer `time_updated` wins.
- `opencode-sync init` / `link` for one-command setup through the GitHub CLI.
- `--dry-run` on push and pull.
- `extraPaths` for syncing arbitrary additional files.
- Cross-platform CI on Node 20/22/24 across Linux, macOS and Windows.

### Changed
- Rewritten in TypeScript, published to npm as `opencode-github-sync`.
- New terminal UI with colour that degrades correctly for pipes, `NO_COLOR` and non-truecolor terminals.
- Commit messages now use a stable pseudonym rather than the raw hostname, so a corporate asset tag can never reach the repository.
- Line endings are pinned to LF in the worktree; `text=auto` alone was rewriting shell scripts inside skills to CRLF on Windows.
- Credential syncing is opt-in and refused on public repositories.

### Removed
- Whole-database session sync and the Git LFS dependency. Committing `opencode.db` stops being viable once it passes a gigabyte, and copying it alongside a live write-ahead log risks capturing torn data.
- The shell/`.cmd` wrapper scripts, replaced by a real `bin` entry.

### Fixed
- A push is now verified by reading the remote head back; `git push` can exit zero without the remote moving.
- Symlinks and Windows junctions are refused instead of followed.
- File and directory replacements are atomic, so an interrupted sync cannot leave a half-written config.
- Nested `.git` directories left behind by skill installs are stripped from the staging copy, so skill contents are committed as files rather than as unusable gitlinks.
- A cross-process lock prevents concurrent syncs from the plugin, the CLI and multiple OpenCode windows.
