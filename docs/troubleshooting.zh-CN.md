# 故障排查与升级

[返回首页](../README.zh-CN.md) · [English](./troubleshooting.md) · [安装与命令行](./setup.zh-CN.md) · [同步设置](./configuration.zh-CN.md)

## 先检查两台电脑

在修改配置的电脑和接收配置的电脑上分别运行以下命令。

```sh
opencode-sync status
opencode-sync autosync status
```

先核对两边的仓库和分支，再看第一台有没有待推送的提交、第二台上次同步成功是什么时候。
运行 `opencode-sync`，在「诊断」里可以检查仓库访问权限、定时任务和最近的日志。

| 现象 | 处理办法 |
| --- | --- |
| 安装后找不到命令 | 运行 `npm prefix -g`。Windows 把输出的目录加到 `PATH`，macOS 和 Linux 加它下面的 `bin` 目录，然后重新打开终端。 |
| PowerShell 禁止运行脚本 | 如果 Node 安装目录提供了 `.cmd` 文件，可以用 `npm.cmd install -g opencode-github-sync` 安装，再运行 `opencode-sync.cmd`。 |
| 安装脚本在 CI 里等待输入 | 指定[安装模式](./setup.zh-CN.md#无人值守安装)，选择 `link` 或 `auto` 时同时指定仓库。允许脚本安装缺失的依赖时再加 `--yes`。 |
| GitHub 拒绝访问 | 确认当前账号有私有仓库的写入权限。使用 GitHub CLI 时可运行 `gh auth login -h github.com` 重新登录。 |
| 连接超时 | 在菜单的「网络代理」里设置，或给安装脚本传入 `--proxy`（Windows 用 `-Proxy`）。 |
| 自动同步没反应 | 看是否已暂停或正在等待重试。刚改过文件时，默认会等一分钟再推送。如果定时任务没注册，运行 `opencode-sync autosync enable`。 |
| 只有某个文件没同步 | 两边都检查 `opencode-sync manifest` 和菜单里的「同步哪些内容」。如果只是某项设置没变，检查[本机专属配置](./configuration.zh-CN.md#本机专属配置)。 |

## 同步中断

**提示有未推送的提交。** 在提示这条消息的电脑上运行 `opencode-sync push`。
拉取会先停下来，以免丢失本机的提交。

**拉取冲突。** 如果报错提到了 stash，本机改动还保存在 `~/.config/opencode-sync/repo`
这个 Git 工作副本里。按终端提示检查 stash，确认文件恢复后再清理。

**推送内容过多。** 运行 `opencode-sync push --dry-run`，检查是否误选了构建产物或私人文件。
将环境变量 `OPENCODE_SYNC_VERBOSE` 设为 `1` 可查看完整文件列表。
默认上限为新增 300 个文件、合计 10 MiB、单个文件 2 MiB。
第一次推送到空仓库时只检查单个文件的大小。自动同步不会放行超限的推送。
核对无误后，可用 `opencode-sync push --allow-large` 放行这一次。

## 恢复配置

<p align="center">
  <img src="./images/zh-CN/05-safety-net.png" alt="暂停自动同步，恢复文件，本机验证，再推送并恢复自动同步" width="800">
</p>

即使 OpenCode 无法启动，也可以单独运行 `opencode-sync`。

1. 暂停本机的自动同步。
2. 选择「从历史版本恢复文件」，找到出问题的配置文件，选一个之前能用的版本。
   先拒绝立即推送，在本机试用。
3. 确认 OpenCode 能正常启动后，推送修复并恢复自动同步。

**只有确认远端版本可用时**，才考虑用 `opencode-sync pull --force` 让清单里的配置和仓库一致。
这个操作可能删除本机文件、丢弃尚未推送的提交，请先备份要保留的改动。
反过来，强制推送也可能覆盖其他电脑已经推到远端的提交。

从历史恢复、强制拉取或首次关联时选择仓库版本，工具会先备份即将被替换的配置文件。
在 `~/.local/share/opencode/opencode-sync-recovery/<时间>-<原因>/` 下查找这些副本。
这里不包含 Git 提交历史。

## 从 3.x 升级到 4.0

```sh
npm install -g opencode-github-sync@latest
opencode-sync status
```

如果开启了自动更新，3.x 可能在下一次每日检查时自行升级。3.4 和 4.0 可以共用一个仓库，
方便逐台升级。每台电脑首次运行新版命令、插件或定时任务时，会自动迁移本机文件。

| 原位置（相对于 `~/.config/opencode/`） | 新位置（相对于 `~/.config/opencode-sync/`） |
| --- | --- |
| `.git` 和各个镜像目录 | `repo/` |
| `opencode-sync.jsonc` | `machine.jsonc` |
| `opencode-sync.overrides.jsonc` | `overrides.jsonc` |

OpenCode 的配置文件留在原处。原先共享的路径如果超出默认范围，迁移时会生成清单来保留它们。
如果迁移失败，先检查报错里提到的目录再重试。非空的目标目录可能还有另一份工作副本。

### 退回 3.4.1

1. 关闭自动同步和自动更新，退出 OpenCode，备份上表中的两个目录。回退期间停用 4.x 插件。
2. 运行 `npm install -g opencode-github-sync@3.4.1`。按上表把 `.git` 和镜像目录移回原处，
   再把设置文件和专属设置文件按旧名称复制回去。有共享策略或清单文件的，也一并保留。
3. 将剩余的 4.x 目录移到别处。恢复同步前，运行 `opencode-sync push --dry-run` 核对文件。
   **3.4 会忽略清单**，原本仅限本机的文件也有可能被推送。

## OpenCode 2

切换到 OpenCode 2 前，先在每台电脑上把 opencode-github-sync 升到 3.3 或更新版本。
使用 npm 12 时，运行 `npm install -g @opencode/cli --allow-scripts=@opencode/cli` 安装。
然后启动一次 OpenCode，让它迁移本机数据。

**会话或登录信息没同步。** 检查两台电脑的[同步设置](./configuration.zh-CN.md#会话记录)，
并运行 `node --version` 查看版本。推荐 Node.js 24，可直接使用内置的 [SQLite](https://nodejs.org/api/sqlite.html#sqlite)。
如果缺少登录信息，在已登录的电脑上重新选中要同步的账号，先推送，再到另一台拉取。

**在 `/session` 里找不到会话。** 先在 OpenCode 里打开对应的项目。如果本机之前没打开过这个项目，
会话可能暂时归在用户主目录下，等下次导入时才会移过来。
如果升级前的旧会话仍然找不到，运行 `opencode-sync repair-sessions` 预览项目归属的变化。
确认无误后，运行 `opencode-sync repair-sessions --apply`。

**用 3.2.x 同步过 OpenCode 2？** `service.json` 和 `_state/service.json` 里可能有本机服务的密码。
用 3.3 或更新版本推送后，当前分支会移除这两个文件，但旧提交中仍可能有副本。
请按 [GitHub 的敏感数据清理指南](https://docs.github.com/zh/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)
协调所有电脑上的清理工作。
