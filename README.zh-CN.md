<h1 align="center">opencode-github-sync</h1>

<p align="center">
  用一个 GitHub 私有仓库，在多台电脑间同步 OpenCode 配置、智能体和技能。
</p>

<p align="center">
  <img src="./docs/images/zh-CN/01-hero.png" width="640" alt="笔记本和台式机通过同一个 Git 仓库同步">
</p>

<p align="center">
  <a href="./README.md">English</a> &nbsp;·&nbsp;
  <a href="https://www.npmjs.com/package/opencode-github-sync">npm</a> &nbsp;·&nbsp;
  <a href="./CHANGELOG.zh-CN.md">更新日志</a> &nbsp;·&nbsp;
  <a href="./LICENSE">MIT</a>
</p>

## 快速开始

支持 Windows、macOS 和 Linux。请在每台电脑上安装 Git 和 Node.js 18 或更高版本。

先运行 `gh auth login` 登录 [GitHub CLI](https://cli.github.com/)，即可新建仓库或按名称关联。[用 Git 地址关联](./docs/setup.zh-CN.md#首次同步)无需安装 `gh`。

```sh
npm install -g opencode-github-sync
opencode-sync
```

<img src="./docs/images/icons/laptop.png" width="24" alt="" align="absmiddle"> **第一台电脑**　选「关联一个仓库」→「在 GitHub 上新建一个私有仓库」。工具会立即推送本机配置。

<img src="./docs/images/icons/desktop.png" width="24" alt="" align="absmiddle"> **其他电脑**　选「关联一个仓库」→「用已有的仓库」，选中同一个仓库。若有差异，先比较再决定保留哪一份。

## 同步架构

<p align="center">
  <a href="./docs/images/zh-CN/07-architecture.png"><img src="./docs/images/zh-CN/07-architecture.png" width="880" alt="每台电脑把清单选中的 OpenCode 文件复制到独立的 Git 工作副本，再通过私有仓库推送和拉取。"></a>
</p>

## 日常同步

<img src="./docs/images/icons/status.png" width="22" alt="" align="absmiddle"> `opencode-sync status` &nbsp; 查看待同步的改动。

<img src="./docs/images/icons/push.png" width="22" alt="" align="absmiddle"> `opencode-sync push` &nbsp; 推送并接收改动。

<img src="./docs/images/icons/pull.png" width="22" alt="" align="absmiddle"> `opencode-sync pull` &nbsp; 只接收更新。

<img src="./docs/images/icons/autosync.png" width="22" alt="" align="absmiddle"> `opencode-sync autosync enable` &nbsp; 开启自动同步。

[自动同步](./docs/setup.zh-CN.md#自动同步)默认每 5 分钟运行一次，关闭 OpenCode 后也有效。想在启动时拉取配置，可以[启用插件](./docs/setup.zh-CN.md#opencode-插件)。

从 4.1 开始，`opencode-sync push --dry-run` 和 `opencode-sync pull --dry-run` 都在临时工作副本中预览。第一次关联仓库时也可以先预览，不会替换本地文件。

从源码构建时还可选用 [Go 调度器](./docs/configuration.zh-CN.md#可选的原生调度)。它监听文件改动并检查远端分支，远端没有变化时无需为每次轮询启动 Node。同步锁、Git 操作和本地恢复都由原来的 Node 核心处理。继续使用定时任务无需安装 Go。

如果 OpenCode 配置目录本身已经是 Git 仓库，关联前可运行 `opencode-sync assess` 做[只读评估](./docs/configuration.zh-CN.md#评估已有配置仓库)。

<p align="center">
  <a href="./docs/images/zh-CN/08-autosync-decisions.png"><img src="./docs/images/zh-CN/08-autosync-decisions.png" width="880" alt="配置和技能目录静置 60 秒后推送并接收。仍在写入时，只有本机无待同步改动、有上次写回记录且远端有更新才拉取，否则跳过。"></a>
</p>

## 同步范围

运行 [`opencode-sync manifest`](./docs/configuration.zh-CN.md#同步清单) 查看文件规则，或在「同步哪些内容」里勾选类别。

在各台电脑的 `machine.jsonc` 里设置不同的 `machineAlias`，然后在同步工作副本的 `opencode-sync.policy.jsonc` 里分别指定每个 MCP 和技能的范围。下面的规则只在两台电脑间共享服务器，同名技能由各台电脑独立管理：

```jsonc
{
  "groups": { "desks": ["studio", "office"] },
  "items": {
    "mcp": { "design.tool": ["@desks"] },
    "skills": { "design.tool": false, "notes": true }
  }
}
```

用 `opencode-sync scope --machine office` 预览。省略条目就沿用原有规则，`true` 表示所有符合条件的电脑，`false` 表示各机独立，非空列表可指定别名或组。[条目规则](./docs/configuration.zh-CN.md#mcp-和技能的同步范围)会与原有 `scopes` 限制取交集。规则不会启动 MCP 或安装其程序。退出范围时，只有能确认曾下发且未改动的副本才会被收回到恢复目录。仓库用户仍可读取 Git 历史。使用前请先升级所有客户端。

| 同步内容 | 默认 |
| --- | :---: |
| <img src="./docs/images/icons/config.png" width="22" alt="" align="absmiddle"> 配置、主题、指令文件和智能体 | 开启 |
| <img src="./docs/images/icons/extensions.png" width="22" alt="" align="absmiddle"> 技能、命令、插件和工具 | 开启 |
| <img src="./docs/images/icons/state.png" width="22" alt="" align="absmiddle"> 模型缓存和项目信息 | 开启 |
| <img src="./docs/images/icons/sessions.png" width="22" alt="" align="absmiddle"> 近 7 天的[会话](./docs/configuration.zh-CN.md#会话记录)，最多 50 个 | 关闭 |
| <img src="./docs/images/icons/credentials.png" width="22" alt="" align="absmiddle"> 模型服务商的[登录凭据](./docs/configuration.zh-CN.md#登录凭据) | 关闭 |
| <img src="./docs/images/icons/local.png" width="22" alt="" align="absmiddle"> 数据库、服务记录、提示词历史 | 仅本机 |

OpenCode 1 和 2 可以共用仓库，各自只导入本版本的会话。同步会话或 OpenCode 2 登录凭据时，建议用 Node.js 24。

<details>
<summary>查看会话如何跨设备同步</summary>

<p align="center">
  <a href="./docs/images/zh-CN/10-session-transfer.png"><img src="./docs/images/zh-CN/10-session-transfer.png" width="880" alt="每个选中的会话单独压缩。导入时匹配格式，保留更新的版本，跳过 OpenCode 2 忙碌会话。两台电脑的数据库都留在本机。"></a>
</p>

</details>

**同步前检查配置里的密钥。** 即使关闭凭据同步，写进共享文件的密钥也会进入 Git 历史。只在本机使用的设置请放进[专属配置](./docs/configuration.zh-CN.md#本机专属配置)。

<p align="center">
  <a href="./docs/images/zh-CN/09-local-overrides.png"><img src="./docs/images/zh-CN/09-local-overrides.png" width="880" alt="本机的 overrides.jsonc 把 Playwright 设为关闭，推送后仓库里的 mcp.playwright.enabled 仍为 true。"></a>
</p>

## 使用指南

<table align="center">
  <tr>
    <td align="center" width="33%">
      <a href="./docs/setup.zh-CN.md"><img src="./docs/images/terminal.png" width="84" alt=""><br><strong>安装指南</strong></a><br>
      <sub>命令行和插件</sub>
    </td>
    <td align="center" width="33%">
      <a href="./docs/configuration.zh-CN.md"><img src="./docs/images/folder.png" width="84" alt=""><br><strong>同步设置</strong></a><br>
      <sub>清单和专属设置</sub>
    </td>
    <td align="center" width="33%">
      <a href="./docs/troubleshooting.zh-CN.md"><img src="./docs/images/restore.png" width="84" alt=""><br><strong>故障排查</strong></a><br>
      <sub>恢复配置和升级</sub>
    </td>
  </tr>
</table>
