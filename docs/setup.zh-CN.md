# 安装与命令行

[返回首页](../README.zh-CN.md) · [English](./setup.md) · [同步设置](./configuration.zh-CN.md) · [故障排查](./troubleshooting.zh-CN.md)

## 安装

每台电脑都需要 Git 和 Node.js 18 或更高版本。同步会话或 OpenCode 2 的登录凭据需要内置 SQLite 支持，建议使用 Node.js 24。

```sh
npm install -g opencode-github-sync
opencode-sync
```

**还没装好 Git 或 Node.js？** 下面的脚本会检查环境，征得同意后补装缺少的工具，再安装命令行程序并在终端打开菜单。

**macOS 和 Linux**

```sh
curl -fsSL https://raw.githubusercontent.com/lazyalex616/opencode-github-sync/main/install.sh | sh
```

**Windows PowerShell 5.1 或 PowerShell 7**

```powershell
irm https://raw.githubusercontent.com/lazyalex616/opencode-github-sync/main/install.ps1 | iex
```

## 首次同步

<p align="center">
  <img src="./images/zh-CN/03-pick-your-setup.png" alt="首次运行可选只装命令、手动同步或自动同步" width="800">
</p>

新建仓库或用 `owner/name` 关联仓库前，请先运行 `gh auth login` 登录 [GitHub CLI](https://cli.github.com/)。没有安装 `gh` 时，也可以输入已有仓库的完整 Git 地址，前提是本机 Git 有访问权限。

1. **先在配置齐全的电脑上操作。** 运行 `opencode-sync`，选择「关联一个仓库」→「在 GitHub 上新建一个私有仓库」。仓库为空时，工具会立即推送本机配置。
2. **在另一台电脑上**选择「关联一个仓库」→「用已有的仓库」，选中同一个仓库。遇到差异时，选「先看看哪里不一样」，再决定保留哪一份。选择「以仓库为准」会先将被替换的配置文件存入[恢复目录](./troubleshooting.zh-CN.md)。
3. **运行 `opencode-sync status` 检查结果。** OpenCode 2 会自动加载新配置。使用 OpenCode 1 或修改了插件时，请重启 OpenCode。

想同时开启自动同步，就在相应电脑的首屏选第三项。第一项只安装命令，留待以后设置。

**习惯用命令行？** `init` 和 `link` 只保存关联信息，每行的第二条命令才会传输文件。请将 `you` 换成仓库所有者的用户名或组织名。

| 电脑 | 关联仓库 | 传输文件 |
| --- | --- | --- |
| 第一台 | `opencode-sync init my-opencode-config` | `opencode-sync push` |
| 其他电脑 | `opencode-sync link you/my-opencode-config` | `opencode-sync pull` |

如果已有同名仓库，`init` 会直接使用它。两边都有配置时，建议通过菜单先比较差异。

## 无人值守安装

新电脑已装好命令行工具时，把 `you/my-opencode-config` 换成自己的仓库名，执行以下命令。

```sh
opencode-sync setup --mode auto --repo you/my-opencode-config --interval 10
```

**首次同步遇到差异时，默认以仓库为准。** 确定要用本机版本覆盖仓库时，才给 `opencode-sync setup` 加上 `--prefer local`。仓库为空时始终会推送本机文件。

也可以用对应平台的安装脚本，一次完成安装和关联。

```sh
curl -fsSL https://raw.githubusercontent.com/lazyalex616/opencode-github-sync/main/install.sh | sh -s -- --mode auto --repo you/my-opencode-config
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/lazyalex616/opencode-github-sync/main/install.ps1))) -Mode auto -Repo you/my-opencode-config
```

| Shell | PowerShell | 安装脚本的行为 |
| --- | --- | --- |
| `--mode` | `-Mode` | `cli` 只安装命令，`link` 还会关联并同步一次，`auto` 再开启自动同步 |
| `--repo` | `-Repo` | `link` 和 `auto` 必填。可用 Git 地址或 `owner/name`，后者在仓库不存在时可通过 `gh` 创建私有仓库 |
| `--interval` | `-Interval` | 同步间隔，默认 5 分钟，最短 2 分钟 |
| `--lang` | `-Lang` | `en` 或 `zh-CN` |
| `--proxy` | `-Proxy` | 安装期间使用的 HTTP(S) 代理，选择 `link` 或 `auto` 时会保存供后续同步使用 |
| `--yes` | `-Yes` | 允许安装脚本直接补装缺少的工具 |
| `--package` | `-Package` | 要安装的 npm 包，默认 `opencode-github-sync@latest` |
| `--dry-run` | `-DryRun` | 只列出计划执行的安装命令 |

## 常用命令

<details>
<summary>查看菜单和快捷键</summary>

<p align="center">
  <img src="./images/zh-CN/06-menu.png" alt="菜单会显示同步状态，按 1 同步、2 选择内容、r 恢复文件" width="710">
</p>

</details>

运行 `opencode-sync` 或 `opencode-sync menu` 打开菜单。方向键或快捷键选择，空格勾选，Enter 确认，Esc 返回。「立即同步」可预览改动，「同步哪些内容」可选择文件和会话。「卸载」可以移除定时任务、解除关联并卸载命令，OpenCode 配置会保留。

| 命令 | 用途 |
| --- | --- |
| `opencode-sync status` | 查看待同步改动、本地和远端的提交差距、未列入清单的文件 |
| `opencode-sync push` | 推送本机改动，同时合入远端提交 |
| `opencode-sync pull` | 只接收远端改动，保留本机改动待下次推送 |
| `opencode-sync manifest` | 查看生效的规则和未列入清单的路径 |
| `opencode-sync overrides` | 创建或定位本机专属设置文件 |
| `opencode-sync config` | 打印本机设置 |
| `opencode-sync --help` | 列出所有命令，包括会话管理命令 |

- 给 `push` 或 `pull` 加上 `--dry-run` 可以在临时工作副本中预览传输。首次连接只报告仓库文件数，不写入本机配置。预览不会迁移旧版安装、改动现有工作副本、传输会话或推送到远端。配置目录本身是仓库时，请使用 `assess` 检查。
- 大改动被拦下时，请先检查文件列表。确认无误后，可用 `push --allow-large` 跳过本次检查。
- `push --force` 可能覆盖远端改动，`pull --force` 可能丢弃本机改动。请先阅读[恢复说明](./troubleshooting.zh-CN.md)。两者都需要输入 `yes` 确认，`--yes` 会跳过确认。
- 加上 `--lang en` 或 `--lang zh-CN` 可临时切换界面语言。

## 自动同步

<p align="center">
  <img src="./images/zh-CN/04-autosync.png" alt="自动同步的默认间隔、静置时间和重试等待时间" width="800">
</p>

每台电脑独立开启。即使关闭 OpenCode，系统也会按计划同步。默认等文件停止变化 60 秒后再推送。编辑期间如果本机没有待推送的改动，仍可接收更新。连续失败三次后，工具会等待 30 分钟再试，之后重试间隔最长一小时。

| 接在 `opencode-sync autosync` 后 | 用途 |
| --- | --- |
| `enable --interval 5` / `disable` | 开启或关闭自动同步，同时注册或移除定时任务 |
| `status` / `run` | 查看计划和上次结果，或按平时的检查规则运行一次 |
| `pause 2` / `pause tomorrow` / `resume` | 暂停两小时、暂停到明早或恢复同步 |
| `reset` | 清零失败计数 |
| `install` / `uninstall` | 只注册或移除定时任务，保留自动同步开关状态 |

- **Windows** 使用任务计划程序，登录、解锁和远程桌面重连时也会触发。若要在注销后同步，需要用管理员权限设置。此时无法读取 Windows 凭据管理器保存的 HTTPS 登录信息，可改用 SSH 地址。
- **macOS** 使用 launchd。
- **Linux** 优先使用 systemd 用户定时器，无法使用时改用 cron。

## OpenCode 插件

关联仓库后，编辑 `~/.config/opencode/opencode.json` 或 `opencode.jsonc`，将包名添加到已有的 `plugin` 列表。

```json
{ "plugin": ["opencode-github-sync"] }
```

OpenCode 1.x 从 1.3.4 起支持该写法。2.x 还支持 `plugins`，两个字段任选其一，避免重复加载。OpenCode 1.0–1.3.3 需使用 `opencode-github-sync@3.0.1`。

插件默认在启动时拉取，并提供 `opencode_sync` 工具，支持 `status`、`push` 和 `pull`。在[本机设置](./configuration.zh-CN.md)中将 `autoPullOnStartup` 设为 `false` 可关闭启动拉取。将 `autoPushOnIdle` 设为 `true` 可在会话空闲时推送。开启自动同步后，空闲推送会停用。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| `OPENCODE_SYNC_LANG` | 指定界面语言 |
| `OPENCODE_SYNC_HOST_ALIAS` | 指定同步提交中的设备名 |
| `OPENCODE_SYNC_PROXY` | 给 Git、`gh` 和 npm 设置代理 |
| `OPENCODE_SYNC_VERBOSE=1` | 显示完整文件列表和错误堆栈 |
| `SYNC_REMOTE_URL` | 覆盖已配置的远端地址 |
| `NO_COLOR=1` | 关闭终端彩色输出 |

## 开发

在本项目的源码目录依次执行 `npm ci`、`npm run check`（代码检查、类型检查和测试）和 `npm run build`。
