# Setup and CLI

[README](../README.md) · [简体中文](./setup.zh-CN.md) · [Sync settings](./configuration.md) · [Troubleshooting](./troubleshooting.md)

## Install

Each machine needs Git and Node.js 18+. For sessions or OpenCode 2 credentials, use a Node.js release with built-in SQLite enabled, such as Node.js 24.

```sh
npm install -g opencode-github-sync
opencode-sync
```

**Missing Git or Node.js?** The installers check for both, ask before installing missing tools, then install the CLI and open its menu in a terminal.

**macOS and Linux**

```sh
curl -fsSL https://raw.githubusercontent.com/lazyalex616/opencode-github-sync/main/install.sh | sh
```

**Windows PowerShell 5.1 or PowerShell 7**

```powershell
irm https://raw.githubusercontent.com/lazyalex616/opencode-github-sync/main/install.ps1 | iex
```

## First sync

<p align="center">
  <img src="./images/en/03-pick-your-setup.png" alt="The menu offers CLI only, manual sync and autosync" width="800">
</p>

Sign in with [GitHub CLI](https://cli.github.com/) using `gh auth login` to create a repository or link one by `owner/name`. To link an existing repository without `gh`, use its full Git URL and make sure Git has access.

1. **Start on the machine with the setup you want to share.** Run `opencode-sync`, choose **Link a repository**, then **Create a new private repository on GitHub**. An empty repository receives the first push immediately.
2. **On the next machine**, choose **Link a repository** → **Use an existing repository** and select the same one. If the files differ, choose **Show the differences first**, then decide which version to keep. Choosing the repository saves replaced config files to [recovery](./troubleshooting.md).
3. **Check the result** with `opencode-sync status`. OpenCode 2 reloads config automatically. Restart OpenCode 1, or either version after a plugin change.

To start with autosync, choose the third option on the first screen of each machine you want to schedule. The first option defers setup.

**Using commands instead?** `init` and `link` save the connection. Run the second command in each pair to transfer files. Replace `you` with the repository owner.

| Machine | Connect | Transfer |
| --- | --- | --- |
| First | `opencode-sync init my-opencode-config` | `opencode-sync push` |
| Next | `opencode-sync link you/my-opencode-config` | `opencode-sync pull` |

`init` reuses a matching repository if it exists. Use the menu to compare files before connecting two existing setups.

## Unattended setup

For a new machine with the CLI installed, replace `you/my-opencode-config` and run the following command.

```sh
opencode-sync setup --mode auto --repo you/my-opencode-config --interval 10
```

**If files differ, setup uses the repository’s version by default.** Only pass `--prefer local` to `opencode-sync setup` if you intend to publish this machine’s version instead. An empty repository always receives the local files.

To install and link in one step, use the installer for your platform.

```sh
curl -fsSL https://raw.githubusercontent.com/lazyalex616/opencode-github-sync/main/install.sh | sh -s -- --mode auto --repo you/my-opencode-config
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/lazyalex616/opencode-github-sync/main/install.ps1))) -Mode auto -Repo you/my-opencode-config
```

| Shell | PowerShell | Installer behavior |
| --- | --- | --- |
| `--mode` | `-Mode` | `cli` installs only, `link` also syncs once, `auto` also enables autosync |
| `--repo` | `-Repo` | Required for `link` and `auto`. Use a Git URL or `owner/name`. The latter can create a missing private repo via `gh` |
| `--interval` | `-Interval` | Minutes between runs, minimum 2, default 5 |
| `--lang` | `-Lang` | `en` or `zh-CN` |
| `--proxy` | `-Proxy` | HTTP(S) proxy during installation, saved when linking with `link` or `auto` |
| `--yes` | `-Yes` | Allow the installer to install missing prerequisites unattended |
| `--package` | `-Package` | npm package spec, default `opencode-github-sync@latest` |
| `--dry-run` | `-DryRun` | Print the planned commands without installing |

## Daily commands

<details>
<summary>View the menu and keyboard shortcuts</summary>

<p align="center">
  <img src="./images/en/06-menu.png" alt="Menu with sync status and keyboard shortcuts, including 1 to sync, 2 to choose files and r to restore" width="710">
</p>

</details>

Run `opencode-sync` or `opencode-sync menu`. Use arrows or hotkeys to navigate, Space to toggle, Enter to confirm and Esc to go back. **Sync now** includes a preview. **What to sync** controls files and sessions. **Uninstall** lets you remove the schedule, unlink and remove the CLI while keeping your OpenCode config.

| Command | Use it to |
| --- | --- |
| `opencode-sync status` | Check pending changes, commits ahead or behind, and unlisted files |
| `opencode-sync push` | Send local changes and integrate incoming commits |
| `opencode-sync pull` | Receive changes without publishing local edits |
| `opencode-sync manifest` | Inspect active file rules and unlisted paths |
| `opencode-sync overrides` | Create or locate the local override file |
| `opencode-sync config` | Print this machine’s settings |
| `opencode-sync --help` | List all commands, including session controls |

- Add `--dry-run` to `push` or `pull` to preview a transfer in a temporary checkout. The first link reports the repository size without applying it. A preview does not migrate an older installation, update your working copy, transfer sessions or publish. Use `assess` for an existing configuration repository.
- Review a blocked push before using `push --allow-large` to bypass the size guard.
- `push --force` can overwrite remote changes. `pull --force` can discard local work. Both require typing `yes` unless you pass `--yes`. See [recovery](./troubleshooting.md) first.
- Pass `--lang en` or `--lang zh-CN` for one run.

## Autosync

<p align="center">
  <img src="./images/en/04-autosync.png" alt="Defaults for the schedule, quiet period and retry delay" width="800">
</p>

Enable it separately on each machine. The OS runs the job even when OpenCode is closed. It waits for 60 seconds of quiet before pushing and can receive changes while you edit if nothing local is pending. After three consecutive failures it waits 30 minutes, then up to an hour between retries.

| After `opencode-sync autosync` | Effect |
| --- | --- |
| `enable --interval 5` / `disable` | Turn sync on or off and register or remove the job |
| `status` / `run` | Inspect the schedule and last result, or request a run under the usual checks |
| `pause 2` / `pause tomorrow` / `resume` | Pause for two hours or until tomorrow morning, or resume |
| `reset` | Clear the failure counter |
| `install` / `uninstall` | Register or remove the job without changing the enabled setting |

- **Windows** uses Task Scheduler and also syncs on sign-in, unlock and Remote Desktop reconnect. Set up signed-out runs as administrator. Use an SSH remote if your HTTPS login depends on Windows Credential Manager, which is unavailable to the signed-out task.
- **macOS** uses a launchd agent.
- **Linux** uses a systemd user timer with cron as a fallback.

## OpenCode plugin

After linking, add the package to the existing `plugin` list in `~/.config/opencode/opencode.json` or `opencode.jsonc`.

```json
{ "plugin": ["opencode-github-sync"] }
```

OpenCode 1.3.4+ and 2.x accept this key. On 2.x you can use `plugins` instead. Register the package only once. OpenCode 1.0–1.3.3 requires `opencode-github-sync@3.0.1`.

The plugin pulls on startup and exposes `opencode_sync` for `status`, `push` and `pull`. In [machine settings](./configuration.md), set `autoPullOnStartup` to `false` to skip startup pulls, or `autoPushOnIdle` to `true` to send changes when a session goes idle. Autosync disables idle pushes.

## Environment variables

| Variable | Effect |
| --- | --- |
| `OPENCODE_SYNC_LANG` | Set the interface language |
| `OPENCODE_SYNC_HOST_ALIAS` | Set the device name in sync commits |
| `OPENCODE_SYNC_PROXY` | Set a proxy for Git, `gh` and npm |
| `OPENCODE_SYNC_VERBOSE=1` | Show full file lists and error stacks |
| `SYNC_REMOTE_URL` | Override the configured remote |
| `NO_COLOR=1` | Disable terminal colors |

## Development

From a checkout of this project, run `npm ci`, `npm run check` (lint, type checking and tests), then `npm run build`.
