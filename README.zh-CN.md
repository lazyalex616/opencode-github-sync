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

<p align="center">
  <a href="./docs/images/zh-CN/08-autosync-decisions.png"><img src="./docs/images/zh-CN/08-autosync-decisions.png" width="880" alt="配置和技能目录静置 60 秒后推送并接收。仍在写入时，只有本机无待同步改动、有上次写回记录且远端有更新才拉取，否则跳过。"></a>
</p>

## 同步范围

运行 [`opencode-sync manifest`](./docs/configuration.zh-CN.md#同步清单) 查看文件规则，或在「同步哪些内容」里勾选类别。

要把某个技能和 MCP 条目限定在几台电脑上，先在各自的 `machine.jsonc` 里设置不同的 `machineAlias`，然后在同步仓库的 `opencode-sync.policy.jsonc` 中写入规则，例如：

```jsonc
{
  "groups": { "desks": ["studio", "office"] },
  "scopes": {
    "design": {
      "machines": ["@desks"],
      "skills": ["design-tool"],
      "keys": { "opencode.jsonc": [["mcp", "servers", "design.tool"]] }
    }
  }
}
```

可直接填别名或引用 `@组名`。还可用 `paths` 缩小清单范围（不带正负号的匹配模式），用 `extraPaths` 限定额外路径（精确匹配）。同一项出现在多条规则时，取机器名单的并集。范围外的电脑不读写这些普通文件，推送时保留仓库中的受限键。正常拉取时，曾经同步且未改动的技能文件在被移除时进入本机恢复目录；本机改过的文件会保留，仍在范围内时可能再次上传。规则控制的是哪些内容生效，**不能限制谁能读 Git 历史**。使用前请先让所有客户端升级到支持此功能的版本。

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
