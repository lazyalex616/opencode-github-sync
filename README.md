<h1 align="center">opencode-github-sync</h1>

<p align="center">
  Sync OpenCode settings, agents and skills across computers with a private GitHub repo.
</p>

<p align="center">
  <img src="./docs/images/en/01-hero.png" width="640" alt="A laptop and a desktop share one Git repository">
</p>

<p align="center">
  <a href="./README.zh-CN.md">简体中文</a> &nbsp;·&nbsp;
  <a href="https://www.npmjs.com/package/opencode-github-sync">npm</a> &nbsp;·&nbsp;
  <a href="./CHANGELOG.md">Changelog</a> &nbsp;·&nbsp;
  <a href="./LICENSE">MIT</a>
</p>

## Quick start

Each computer needs Git and Node.js 18+ on Windows, macOS or Linux.

Sign in with [GitHub CLI](https://cli.github.com/) using `gh auth login` to create a repo or link by name. You can also [link by Git URL](./docs/setup.md#first-sync).

```sh
npm install -g opencode-github-sync
opencode-sync
```

<img src="./docs/images/icons/laptop.png" width="24" alt="" align="absmiddle"> **First computer** — Choose **Link a repository** → **Create a new private repository on GitHub**. The tool pushes this computer’s setup to the new repo.

<img src="./docs/images/icons/desktop.png" width="24" alt="" align="absmiddle"> **Next computer** — Choose **Link a repository** → **Use an existing repository**. Pick the same repo. Choose **Show the differences first** to compare before replacing files.

## Everyday commands

<img src="./docs/images/icons/status.png" width="22" alt="" align="absmiddle"> `opencode-sync status` &nbsp; See pending changes.

<img src="./docs/images/icons/push.png" width="22" alt="" align="absmiddle"> `opencode-sync push` &nbsp; Send edits and receive updates.

<img src="./docs/images/icons/pull.png" width="22" alt="" align="absmiddle"> `opencode-sync pull` &nbsp; Receive updates only.

<img src="./docs/images/icons/autosync.png" width="22" alt="" align="absmiddle"> `opencode-sync autosync enable` &nbsp; Enable background sync.

[Autosync](./docs/setup.md#autosync) runs every five minutes by default, even with OpenCode closed. The [plugin](./docs/setup.md#opencode-plugin) pulls on startup.

## What gets shared

Choose categories in **What to sync**. Run [`opencode-sync manifest`](./docs/configuration.md#manifest) to inspect file rules.

| Data | Default |
| --- | :---: |
| <img src="./docs/images/icons/config.png" width="22" alt="" align="absmiddle"> Settings, themes, instructions and agents | On |
| <img src="./docs/images/icons/extensions.png" width="22" alt="" align="absmiddle"> Skills, commands, plugins and tools | On |
| <img src="./docs/images/icons/state.png" width="22" alt="" align="absmiddle"> Model cache and project metadata | On |
| <img src="./docs/images/icons/sessions.png" width="22" alt="" align="absmiddle"> [Sessions](./docs/configuration.md#sessions) from the last 7 days, up to 50 | Off |
| <img src="./docs/images/icons/credentials.png" width="22" alt="" align="absmiddle"> [Login credentials](./docs/configuration.md#credentials) for your providers | Off |
| <img src="./docs/images/icons/local.png" width="22" alt="" align="absmiddle"> Database, service records and prompt history | Local |

OpenCode 1 and 2 can share a repo. Each imports its own session format. We recommend Node.js 24 for sessions and OpenCode 2 logins.

**Check your config for secrets.** Keys written directly in shared files are visible in Git history even with credential sync off. Keep machine-specific settings in [local overrides](./docs/configuration.md#opencode-overrides).

## Guides

<table align="center">
  <tr>
    <td align="center" width="33%">
      <a href="./docs/setup.md"><img src="./docs/images/terminal.png" width="84" alt=""><br><strong>Setup</strong></a><br>
      <sub>Installers, autosync and plugin</sub>
    </td>
    <td align="center" width="33%">
      <a href="./docs/configuration.md"><img src="./docs/images/folder.png" width="84" alt=""><br><strong>Settings</strong></a><br>
      <sub>File rules and local overrides</sub>
    </td>
    <td align="center" width="33%">
      <a href="./docs/troubleshooting.md"><img src="./docs/images/restore.png" width="84" alt=""><br><strong>Recovery</strong></a><br>
      <sub>Troubleshooting and upgrades</sub>
    </td>
  </tr>
</table>
