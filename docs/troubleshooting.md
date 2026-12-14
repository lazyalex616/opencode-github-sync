# Troubleshooting and upgrades

[README](../README.md) · [简体中文](./troubleshooting.zh-CN.md) · [Setup and CLI](./setup.md) · [Sync settings](./configuration.md)

## Check both machines

Run these commands where you made the change and where you expected it to arrive.

```sh
opencode-sync status
opencode-sync autosync status
```

Compare the repository and branch first. Check for pending commits on the source
machine, then check the last successful run on the destination. Open **Diagnostics**
in the `opencode-sync` menu for repository access, scheduled jobs and recent logs.

| Symptom | What to try |
| --- | --- |
| Command missing after install | Run `npm prefix -g`. Add that directory on Windows or its `bin` subdirectory on macOS and Linux to `PATH`. Reopen the terminal. |
| PowerShell blocks scripts | Use `npm.cmd install -g opencode-github-sync` and `opencode-sync.cmd` if your Node installation provides these wrappers. |
| Installer waits for input in CI | Choose an [installer mode](./setup.md#unattended-setup) and pass the repository for `link` or `auto`. Use `--yes` only if the installer may install missing dependencies. |
| GitHub rejects access | Check that the account can write to the private repository. If you use GitHub CLI, sign in again with `gh auth login -h github.com`. |
| Network times out | Set **Network proxy** in the menu or pass `--proxy` to the installer (`-Proxy` on Windows). |
| Autosync appears idle | Check for a pause or a retry delay. Recent edits can hold a push for a minute. If the job is missing, run `opencode-sync autosync enable`. |
| One file never arrives | Check `opencode-sync manifest` and **What to sync** on both machines. A [local override](./configuration.md#opencode-overrides) can also hide a shared value. |

## When sync stops

**Unpushed commits.** Run `opencode-sync push` on the machine reporting them.
Pull stops here to protect its local commits.

**Pull conflict.** If the error mentions a stash, your edits are in the Git
working copy at `~/.config/opencode-sync/repo`. Follow the printed instructions
to inspect the stash. Keep it until you have verified the recovered files.

**Large push.** Run `opencode-sync push --dry-run` and check for build output
or private files. Set `OPENCODE_SYNC_VERBOSE=1` to see the complete file list.
The default limits are 300 new files, 10 MiB total and 2 MiB per file. Only
the per-file limit applies to an empty repository. Autosync cannot approve
an exception. Use `opencode-sync push --allow-large` only after review.

## Restore a configuration

<p align="center">
  <img src="./images/en/05-safety-net.png" alt="Pause autosync, restore one file, test locally, then push and resume" width="800">
</p>

If OpenCode no longer starts, the standalone `opencode-sync` menu still works.

1. Pause autosync on this machine while you investigate.
2. Choose **Restore a file from history**, select the affected config file and
   pick a known good version. Decline the immediate push and test it locally.
3. Once OpenCode starts, push the fix and resume autosync.

**Only if the remote copy is correct**, `opencode-sync pull --force` can replace
all listed config files. It can also remove local files and discard unpushed
commits. Back up work you need first. A forced push can overwrite other machines’
commits on the remote.

Look in `~/.local/share/opencode/opencode-sync-recovery/<time>-<reason>/` for
copies of replaced config files from a restore, a forced pull or a first link
where you chose the repository. These copies do not preserve Git history.

## Upgrade from 3.x to 4.0

```sh
npm install -g opencode-github-sync@latest
opencode-sync status
```

With automatic updates enabled, a 3.x machine can upgrade at its next daily
check. Machines running 3.4 and 4.0 can share the repository during the rollout.
The first CLI, plugin or scheduled run migrates each machine separately.

| Previously under `~/.config/opencode/` | Now under `~/.config/opencode-sync/` |
| --- | --- |
| `.git` and the mirror folders | `repo/` |
| `opencode-sync.jsonc` | `machine.jsonc` |
| `opencode-sync.overrides.jsonc` | `overrides.jsonc` |

OpenCode’s config files stay in place. Migration preserves previously shared
paths through a manifest when needed. If the move fails, check the reported
path before retrying. A nonempty destination can contain another working copy.

### Roll back to 3.4.1

1. Disable autosync and automatic updates, close OpenCode and back up both
   directories above. Keep the 4.x plugin disabled during rollback.
2. Run `npm install -g opencode-github-sync@3.4.1`. Reverse the moves in the
   table, including the mirrored folders. Copy the settings and overrides back
   under their old names. Preserve the shared policy and manifest if present.
3. Move the remaining 4.x directory aside. Review `opencode-sync push --dry-run`
   before syncing again. **3.4 ignores the manifest**, so local files could
   become shared.

## OpenCode 2

Upgrade opencode-github-sync to at least 3.3 on every machine before switching
to OpenCode 2. With npm 12, install using
`npm install -g @opencode/cli --allow-scripts=@opencode/cli`. Start OpenCode
once to migrate your local data.

**Missing sessions or logins.** Check [sync settings](./configuration.md#sessions) on
both machines and run `node --version`. Node.js 24 includes [SQLite](https://nodejs.org/api/sqlite.html#sqlite)
without a flag. For logins, select the intended account in OpenCode, push from
that machine, then pull on the other one.

**A session is missing from `/session`.** Open the matching project first.
An imported session may appear under your home directory until the next
import. For older sessions still missing after migration, run
`opencode-sync repair-sessions` to preview project changes. If they look
correct, run `opencode-sync repair-sessions --apply`.

**Synced OpenCode 2 with 3.2.x?** `service.json` and `_state/service.json` may
contain a local service password. A push with 3.3 or newer removes the files
from the current branch, but earlier commits can still contain them.
Follow [GitHub’s sensitive data guide](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)
and coordinate cleanup across all machines.
