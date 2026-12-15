# Sync settings

[README](../README.md) · [简体中文](./configuration.zh-CN.md) · [Setup and CLI](./setup.md) · [Troubleshooting](./troubleshooting.md)

Run `opencode-sync` and open **What to sync** to select categories, set session limits or add paths. Use the manifest for individual files and overrides for individual OpenCode settings.

## File locations

<p align="center">
  <img src="./images/en/02-how-it-works.png" alt="Selected OpenCode files pass through a separate working copy on the way to and from GitHub" width="800">
</p>

Version 4 keeps its Git working copy in `~/.config/opencode-sync/repo/`. OpenCode reads its usual files. During a normal sync, a config file edited after the tool read it stays local until the next push.

| Default location | Repository path | What travels |
| --- | --- | --- |
| `~/.config/opencode/` | Root | Files selected by the manifest |
| `~/.agents/skills/` | `_agents/` | Skills and the lock data from `~/.agents/.skill-lock.json` |
| `~/.local/state/opencode/` | `_state/` | Model cache and other shared interface state |
| `~/.local/share/opencode/` | `_data/` | `sync-state.json`, project and migration metadata, optional credentials |
| Selected conversations | `_sessions/` | One compressed file per session, off by default |
| `extraPaths` | `_extra/` | Additional files or folders you select relative to your home directory |

The database, service records, prompt history, recent-file lists, terminal state and locks stay local. The shared copy of OpenCode 2's `cli.json` omits file URLs for plugins in the local OpenCode plugin folder.

## Manifest

Run `opencode-sync manifest` to see the rules and unlisted entries. This example shares scripts except drafts and excludes one agent on this computer. Push to share the new rules.

```sh
opencode-sync manifest add scripts/
opencode-sync manifest exclude scripts/drafts/
opencode-sync manifest local-exclude agents/personal.md
```

`add` and `exclude` edit `opencode-sync.manifest` at the repository root. The first edit starts with the built-in list. If you create the file yourself, it **replaces** that list. By default, the list covers `opencode.json(c)`, `tui.json(c)`, `cli.json`, `package.json`, root Markdown files, agents, commands, plugins, tools, modes, themes and skills.

- Use one rule per line, relative to `~/.config/opencode/`. A leading `+` includes a path and `-` excludes it. End a folder with `/`. A single `*` matches within one path segment and `**` spans folders.
- The last match wins. Shared rules come first, then this machine's `local-add` and `local-exclude` rules, then exclusions for disabled categories. Unmatched files stay local. Reserved files such as `service.json` and symlinks are skipped.
- Excluding a file stops it from syncing in both directions. Copies already in the repository can remain there.

## Shared policy and local settings

Scheduled passes append a `cycle` JSON record to the rotating local autosync log. Compare `outcome` (`blocked`, `unchanged`, `changed`, `failed`), `elapsedMs`, `phasesMs` and `git` call counts. Time waiting for a publication slot is not CPU time. Git durations overlap the phases that invoke Git; do not add them together. With no staged changes and matching local, tracking and remote heads, expect one `ls-remote` and no `fetch` or `push`.

Edit `opencode-sync.policy.jsonc` in the working copy and push to share defaults. For example, this policy leaves state on each computer and installs downloaded skills from their sources.

```jsonc
{
  "includeState": false,
  "upstreamSkills": { "enabled": true, "updateHours": 24 }
}
```

The tool reads built-in defaults, then shared policy, then `~/.config/opencode-sync/machine.jsonc`. A value explicitly set on this machine wins. The menu omits values that match the policy when saving. The pause and other runtime data live in `state.json` alongside the machine file.

| Scope | Settings |
| --- | --- |
| Shared or local | `includeSkills`, `includeState` (both on), `extraPaths`, `categories` (`config`, `instructions`, `agents`, `commands`, `plugins`), `sessions`, `guard`, `upstreamSkills` |
| Local only | `repo`, `machineAlias`, `manifest`, `proxy`, `language`, `notifications`, `autosync`, `autoPullOnStartup`, `autoPushOnIdle`, `includeCredentials`, `openaiRefreshLease` |

Review a repository's policy before linking. It can enable session sync and add paths. If the policy disables state or sessions, the next push from a machine following it also stops tracking the corresponding folder in Git. Local data stays in place.

The large-change guard pauses a push above these limits. Only the per-file limit applies on the first push to an empty repository.

| Limit | Default |
| --- | --- |
| `guard.maxFiles` | 300 new files |
| `guard.maxBytes` | 10 MiB total for added and modified files |
| `guard.maxFileBytes` | 2 MiB per file |

`guard.skipDirs` defaults to `node_modules`, `.venv`, `venv`, `__pycache__`, `dist` and `.cache`.

## Optional native scheduling

Existing installations use `autosync.scheduler: "timer"` (also the default when omitted). To try native scheduling in an **already linked, separate checkout**, set `"autosync": {"enabled":true,"scheduler":"native","settleSeconds":30}` in the local `machine.jsonc`. The timer will decline work. The CLI and plugin keep using the same transaction lock. The remote policy cannot opt a machine in.

From a source checkout with Node, Git and Go 1.23 or later, run `npm run build` and `npm run build:native`. Invoke the printed executable with `-cli <absolute path to dist/cli/index.js>`; `-node <absolute path to node>` is optional. `-once` runs one bounded startup transaction **including real synchronization**. Without it the process watches until stopped. No daemon, task or native executable is installed by npm. Windows builds use the GUI subsystem and suppress child consoles. To fall back, stop the companion, restore `"scheduler":"timer"` and use the existing OS timer (`opencode-sync autosync enable` if it was never installed).

Protocol 1 uses a bounded JSON request on stdin and one reply per worker. After a read-only plan, startup, settled edits, changed refs, due maintenance and a 15-minute backstop can wake Node. A 60-second remote check uses `git ls-remote` on the local checkout's `origin`. If a configured proxy is not available in the launch environment (`OPENCODE_SYNC_PROXY` or HTTPS proxy), Node handles remote work at the backstop. Busy, paused, unconfirmed or failed runs retain pending work. A worker rechecks the 50-second send/receive floors and waits for a stagger slot only for a native publication. The companion reports counts, not filenames or command lines. Run `go test ./...` and `go vet ./...` in `companion/`; set `SYNC_TEST_CLI` to the built absolute CLI path to include the temporary local-remote integration test.

## MCP and skill audiences

Set `machineAlias` separately in each computer's `machine.jsonc`. In `opencode-sync.policy.jsonc` at the root of the sync checkout, `{"items":{"mcp":{"preview":["studio"]},"skills":{"preview":false}}}` shares the server with `studio` and keeps each computer's skill independent. Names are literal, including `.` and `@`. For several machines, use a group:

```jsonc
{
  "groups": { "design": ["studio", "office"] },
  "items": {
    "mcp": { "layout.preview": ["@design"], "personal": false },
    "skills": { "render": ["studio"], "writing": true }
  }
}
```

Omit an entry to inherit existing rules. `true` permits all otherwise eligible machines, `false` leaves independent copies alone, and a nonempty list selects machines or `@groups`. Existing scope restrictions and disabled categories still apply. A group can reference another group but not itself. Machines outside a selection do not upload missing entries as deletions. Previously applied, unchanged copies can be withdrawn to recovery. A different local value stays local. The rule distributes configuration, not access to Git history. MCP `disabled` remains independent. No server package is installed or started by a rule.

`opencode-sync scope` explains explicit item rules for the local alias. `opencode-sync scope --machine office` previews those rules as `office` without changing the machine, staging files or exposing server commands. `targets` lists eligible aliases after group expansion and legacy item limits (`null`: all, `[]`: none). `reason` includes local category switches from the computer running the preview. File manifest filters still apply. Keep the previous `scopes` syntax for arbitrary keys, paths or extra files. Upgrade every reader before introducing new policy keys.

The older form `{"scopes":{"design":{"machines":["studio"],"skills":["render"],"keys":{"opencode.jsonc":[["mcp","servers","layout.preview"]]},"paths":["commands/design/"],"extraPaths":[".tool/design.json"]}}}` still works. Use unsigned patterns for `paths` and exact entries for `extraPaths`. Repeated, identical legacy selectors take the union of aliases. The explicit item audience further restricts it. A stale scoped force-push is refused. On rejoining, a conflicting independent local value needs a decision rather than being silently published.

## Assess an existing worktree

`opencode-sync assess` reads the local index, counts pending edits, reports uncovered roots, proposed manifest lines, legacy mirrors and possible competing writers. It compares against the separate checkout if present. It does not fetch, modify the index, migrate, run maintenance or grant permission to switch. The ordinary 3.x upgrade path is reserved for identified installations. Conflicting ownership, unknown paths and offline writers need reconciliation before a handover.

Optional `compatibility` settings belong exclusively in `machine.jsonc`. `v2Only` keeps retired V1 UI files local and guards against losing multiple `cli.json` settings at once. `structuralMerge` attempts three-way merges of supported JSON/JSONC conflicts, retaining unresolved same-key conflicts. `recovery` also records normal replacements; only its unchanged, inventoried sets expire after seven days. `registeredInstalls` grants qualifying new/updated skills a separate 100 MiB budget, retaining the per-file cap. `preserveMetadata` leaves an existing repository's metadata and historical machine-only entries in place. `legacyMirrors` maps existing paths such as `"_tool/pref.json"` to a locally configured `extraPaths` entry. `fleet` is for a separately supplied programmatic adapter: it blocks writes without validated identity, a verified writer fence, an agreed head and evidence for every retained integration. The standard CLI never loads site code from policy.

## OpenCode overrides

Run `opencode-sync overrides` to create or locate `~/.config/opencode-sync/overrides.jsonc`. To disable a shared MCP server on this machine, put this in the file.

```jsonc
{
  "mcp": {
    "playwright": { "enabled": false }
  }
}
```

On pull, overrides merge into `opencode.json` or `opencode.jsonc`. Objects merge by key, arrays and scalar values replace the original, and `null` removes a key. On push, overridden keys revert to the repository values in the shared copy. With no overrides, the tool preserves comments and formatting.

## Sessions

<p align="center">
  <a href="./images/en/10-session-transfer.png"><img src="./images/en/10-session-transfer.png" width="880" alt="Each selected session travels as a separate compressed file. Import keeps the newer compatible session and skips busy OpenCode 2 sessions. Both databases stay local."></a>
</p>

**Use a private repository you trust.** Sessions and credentials are both off by default. Anyone who can read the repository can read synced data, including older revisions. For sessions and OpenCode 2 credentials, use Node.js 24 or another release with [`node:sqlite`](https://nodejs.org/api/sqlite.html#sqlite) enabled.

```sh
opencode-sync sessions enable
opencode-sync sessions list
```

Enable sync on each participating machine. Use `opencode-sync sessions disable` to stop. Under **What to sync → Session settings**, adjust the default export window of 7 days, 50 most recently updated sessions and 5 MiB per compressed file.

- In `sessions`, set `days`, `maxSessions`, `maxSessionBytes` or restrict exports with `directories`. These filters apply to exports. Pull imports compatible sessions from the repository.
- `opencode-sync sessions include <id>` bypasses the time, count and directory filters. The size limit still applies. `opencode-sync sessions exclude <id>` takes precedence over inclusion.
- OpenCode 1 and 2 can share a repository. Each imports its own session format. The newer session wins, and a busy OpenCode 2 session stays untouched. If a replacement would lose local messages, OpenCode 2's local copy goes to the recovery folder first.
- OpenCode 2 matches the local folder or repository, even across different checkout paths. If a session appears under the home project, open the repository locally. The next session import can then move it to the right project. See [troubleshooting](./troubleshooting.md) for missing sessions.

## Credentials

Enable **What to sync → Choose what to sync → Credentials** on each machine sharing logins, or set `"includeCredentials": true` locally. This puts `auth.json` and `account.json` in Git. A push from a machine with credentials off removes the shared files from the current revision. Earlier revisions remain in history.

OpenCode 1 reads the shared file directly. On OpenCode 2, sync copies the active account between the database and `auth.json`. If both sides changed, the later OAuth expiry wins. An account missing from an incoming file stays signed in locally.

For a shared ChatGPT login, autosync uses a Git lease so one machine can renew the login within three days of expiry. Another machine can take over after 15 minutes. Set `"openaiRefreshLease": false` to disable this on a machine.

## Upstream skills

Enable `upstreamSkills.enabled` on all machines using the [shared policy](#shared-policy-and-local-settings). For skills installed from a remote source with the `skills` CLI, the repository keeps an install record in `_upstream/`. Autosync installs missing skills, moves removed ones to the recovery folder and checks for updates every `updateHours` (24 by default). Pinned versions stay pinned.

Handwritten skills still travel through Git. To keep your edits to a downloaded skill, set `"sourceType": "local"` or `"localOwned": true` on its entry in `~/.agents/.skill-lock.json`.
