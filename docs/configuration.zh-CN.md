# 同步设置

[返回首页](../README.zh-CN.md) · [English](./configuration.md) · [安装与命令行](./setup.zh-CN.md) · [故障排查](./troubleshooting.zh-CN.md)

运行 `opencode-sync`，在「同步哪些内容」里勾选类别、调整会话上限或添加路径。要指定文件，用同步清单。要在一台电脑上改某个 OpenCode 设置，用本机专属配置。

## 文件位置

<p align="center">
  <img src="./images/zh-CN/02-how-it-works.png" alt="清单选中的文件通过独立工作副本与 GitHub 私有仓库双向同步" width="800">
</p>

从 4.0 开始，Git 工作副本放在 `~/.config/opencode-sync/repo/`，OpenCode 仍从原来的目录读取配置。正常同步时，如果你在工具读取配置文件后又改了它，工具会保留这次修改，等下次推送再同步。

| 本机默认位置 | 仓库位置 | 同步内容 |
| --- | --- | --- |
| `~/.config/opencode/` | 根目录 | 同步清单选中的文件 |
| `~/.agents/skills/` | `_agents/` | 技能及 `~/.agents/.skill-lock.json` 中的安装记录 |
| `~/.local/state/opencode/` | `_state/` | 模型缓存等可共享的界面状态 |
| `~/.local/share/opencode/` | `_data/` | `sync-state.json`、项目与迁移信息，可选登录凭据 |
| 选中的会话 | `_sessions/` | 每个会话一个压缩文件，默认关闭 |
| `extraPaths` | `_extra/` | 以用户主目录为起点添加的文件或文件夹 |

数据库、服务信息、提示词历史、最近文件列表、终端状态和锁文件都留在本机。共享 OpenCode 2 的 `cli.json` 时，工具会去掉指向本机 OpenCode 插件目录的文件 URL。

## 同步清单

运行 `opencode-sync manifest` 查看规则和未列出的文件。以下命令共享脚本目录、排除其中的草稿，并在本机排除一个智能体文件。共享规则会随下次推送发到仓库。

```sh
opencode-sync manifest add scripts/
opencode-sync manifest exclude scripts/drafts/
opencode-sync manifest local-exclude agents/personal.md
```

`add` 和 `exclude` 修改仓库根目录的 `opencode-sync.manifest`。首次用命令修改时，工具会先写入内置清单。手动新建的文件会**替代整份内置清单**。内置清单包括 `opencode.json(c)`、`tui.json(c)`、`cli.json`、`package.json`、根目录的 Markdown 文件，以及智能体、命令、插件、工具、模式、主题和技能目录。

- 每行一条规则，路径从 `~/.config/opencode/` 算起。`+` 表示包含，`-` 表示排除，目录名以 `/` 结尾。`*` 只匹配一层路径，`**` 可以跨目录。
- 工具依次读取共享规则、本机的 `local-add` 和 `local-exclude` 规则，最后排除本机关掉的类别。以最后一条匹配规则为准。未匹配的文件留在本机，`service.json` 等保留文件和符号链接会跳过。
- 排除文件后，本机不再上传或接收它。仓库里已有的副本可能仍然保留。

## 共享策略与本机设置

定时同步会在本机轮转日志里追加 `cycle` JSON 记录。可以对比 `outcome`（跳过、无变化、有变化、失败）、`elapsedMs`、`phasesMs` 和 `git` 调用次数。等待错峰的时间不是 CPU 用时，Git 用时已包含在调用它的阶段内，不能相加。没有暂存变动、且本地、跟踪分支与远端提交一致时，应只有一次 `ls-remote`，没有 `fetch` 或 `push`。

在工作副本中编辑 `opencode-sync.policy.jsonc` 并推送，即可为多台电脑设置默认值。下面的策略让各台电脑保留自己的界面状态，并从原始来源安装下载的技能。

```jsonc
{
  "includeState": false,
  "upstreamSkills": { "enabled": true, "updateHours": 24 }
}
```

工具先读取内置默认值，再读取共享策略，最后读取本机的 `~/.config/opencode-sync/machine.jsonc`。本机明确设置的值优先。通过菜单保存时，与共享策略相同的值会省略。暂停时间等运行信息保存在同目录的 `state.json`。

| 生效范围 | 设置项 |
| --- | --- |
| 可共享，也可在本机设置 | `includeSkills`、`includeState`（均默认开启）、`extraPaths`、`categories`（`config`、`instructions`、`agents`、`commands`、`plugins`）、`sessions`、`guard`、`upstreamSkills` |
| 仅限本机 | `repo`、`machineAlias`、`manifest`、`proxy`、`language`、`notifications`、`autosync`、`autoPullOnStartup`、`autoPushOnIdle`、`includeCredentials`、`openaiRefreshLease` |

关联仓库前请检查共享策略，它可以开启会话同步、添加额外路径。如果策略关闭了状态或会话同步，遵循该策略的电脑下次推送时会让 Git 停止跟踪对应目录。本机文件会保留。

推送内容超过以下任一上限时，工具会暂停推送。首次推送到空仓库时只检查单个文件的大小。

| 限制项 | 默认上限 |
| --- | --- |
| `guard.maxFiles` | 300 个新增文件 |
| `guard.maxBytes` | 新增和修改的文件合计 10 MiB |
| `guard.maxFileBytes` | 单个文件 2 MiB |

`guard.skipDirs` 默认跳过 `node_modules`、`.venv`、`venv`、`__pycache__`、`dist` 和 `.cache`。

## 可选的原生调度

现有安装默认由系统定时任务调度（省略 `autosync.scheduler` 或设为 `"timer"`）。在**已关联的独立工作副本**上试用时，在本机 `machine.jsonc` 设置 `"autosync": {"enabled":true,"scheduler":"native","settleSeconds":30}`。定时任务将跳过执行，命令行、插件和原生调度仍共用同一把同步锁。共享策略不能替本机开启自动同步。

在装有 Node、Git 和 Go 1.23 及以上版本的源码目录执行 `npm run build` 和 `npm run build:native`。用构建输出的可执行文件加 `-cli <dist/cli/index.js 的绝对路径>` 启动，可选 `-node <node 的绝对路径>`。`-once` 会运行一次**真实同步**后退出，省略则持续监听。npm 不会安装常驻服务、定时任务或原生程序。Windows 版本使用图形子系统并隐藏子进程控制台。切回时先退出调度器，改回 `"scheduler":"timer"`，使用原来的定时任务；未安装过时用 `opencode-sync autosync enable`。

协议第 1 版通过标准输入输出交换有大小限制的 JSON。读取本机计划后，启动、文件停止改动、远端变化、维护到期和每 15 分钟的兜底检查都可以唤起 Node。每 60 秒用 `git ls-remote` 查询本机工作副本的 `origin`。如果本机设置了代理，启动环境里没有相同的 `OPENCODE_SYNC_PROXY` 或 HTTPS 代理，远端检查交给 Node 兜底。忙碌、暂停、未确认或失败时保留待办。发送和接收各有 50 秒的最短间隔，原生模式仅在确实要发布时等候错峰。调度器只输出计数。在 `companion/` 下运行 `go test ./...` 和 `go vet ./...`；将 `SYNC_TEST_CLI` 设为已构建的命令行入口绝对路径，可加入临时本地仓库的联调测试。

## MCP 和技能的同步范围

在各台电脑的 `machine.jsonc` 里设置不同的 `machineAlias`。在同步工作副本根目录的 `opencode-sync.policy.jsonc` 里写 `{"items":{"mcp":{"preview":["studio"]},"skills":{"preview":false}}}`，就能让 MCP 仅在 `studio` 上同步，同名技能由各台电脑独立管理。名称按原样匹配，包括 `.` 和 `@`。多台电脑可分组：

```jsonc
{
  "groups": { "design": ["studio", "office"] },
  "items": {
    "mcp": { "layout.preview": ["@design"], "personal": false },
    "skills": { "render": ["studio"], "writing": true }
  }
}
```

省略表示沿用已有规则。`true` 允许所有符合条件的电脑同步，`false` 表示各台电脑独立保留，非空列表可选指定电脑或 `@组名`。已有范围限制和关闭的类别仍然有效。分组允许嵌套，不能循环。分组外的电脑不会把缺少的条目当作删除传出去。此前下发过、未改动的副本可以收回到恢复目录，本机编辑过的内容留在本机。规则控制配置分发，不限制 Git 历史的读取。MCP 的开关独立，规则本身不安装或启动程序。

运行 `opencode-sync scope` 查看明确配置的条目，`opencode-sync scope --machine office` 按另一个别名预览。`targets` 是展开分组、与旧条目限制取交集后的电脑列表（`null` 表示全部，`[]` 表示没有）。`reason` 会说明本机类别开关的影响，文件仍须符合清单。预览不更改身份或配置，也不输出启动命令。其他配置键、路径或额外文件沿用 `scopes` 规则。使用新规则前请先升级所有客户端。

原有规则仍可使用，例如 `{"scopes":{"design":{"machines":["studio"],"skills":["render"],"keys":{"opencode.jsonc":[["mcp","servers","layout.preview"]]},"paths":["commands/design/"],"extraPaths":[".tool/design.json"]}}}`。`paths` 使用不带正负号的匹配模式，`extraPaths` 精确匹配。同一旧选择器出现多次时取别名并集，再与新条目规则取交集。受限分支有新提交时会拒绝从旧版本强推。重新加入时，独立副本和共享值有冲突就会提示处理。

## 评估已有配置仓库

`opencode-sync assess` 读取本机索引，统计待处理改动，列出清单未覆盖的目录、建议的清单行、旧镜像和可能同时写入的程序。已有独立工作副本时还会进行对照。评估不联网拉取、不修改索引、不迁移、不执行维护，也不会授权接管。只有识别出的 3.x 安装才会走原有升级流程。接管前需核对写入方、未知路径和离线电脑。

以下 `compatibility` 设置只在 `machine.jsonc` 中生效。`v2Only` 让已停用的 V1 界面文件留在本机，并防止 `cli.json` 一次丢失多项设置。`structuralMerge` 根据两边共同的原版尝试合并支持的 JSON/JSONC 文件，同一键的冲突会提示处理。`recovery` 也会记录正常替换，只有带清单且内容未变的受管恢复集才在七天后清理。`registeredInstalls` 为有安装记录的新增或更新技能单列 100 MiB 限额，单文件上限仍有效。`preserveMetadata` 保留已有仓库的元数据和历史本机条目。`legacyMirrors` 将 `"_tool/pref.json"` 这样的旧镜像路径映射到本机已配置的 `extraPaths` 项。`fleet` 需要独立接入程序，未核实身份、唯一写入方、约定提交和各项私有能力前拒绝写入。标准命令行不从共享策略加载私有代码。

## 本机专属配置

运行 `opencode-sync overrides` 创建或查找 `~/.config/opencode-sync/overrides.jsonc`。如果只想在这台电脑上停用一个共享的 MCP 服务，可以写入以下内容。

```jsonc
{
  "mcp": {
    "playwright": { "enabled": false }
  }
}
```

拉取时，工具把专属配置合并到 `opencode.json` 或 `opencode.jsonc`。对象按键合并，数组和单个值整体替换，`null` 表示删除该键。推送时，工具在共享副本中把这些键恢复成仓库原有的值。没有专属配置时，注释和排版都会保留。

## 会话记录

<p align="center">
  <a href="./images/zh-CN/10-session-transfer.png"><img src="./images/zh-CN/10-session-transfer.png" width="880" alt="每个选中的会话单独压缩。导入时匹配格式，保留更新的版本，跳过 OpenCode 2 忙碌会话。两台电脑的数据库都留在本机。"></a>
</p>

**请只在你信任的私有仓库里开启会话和凭据同步。** 两项默认都关闭。能读取仓库的人也可以读取同步的数据，包括历史版本。用命令行同步会话或 OpenCode 2 登录凭据，建议使用 Node.js 24 或其他已启用 [`node:sqlite`](https://nodejs.org/api/sqlite.html#sqlite) 的版本。

```sh
opencode-sync sessions enable
opencode-sync sessions list
```

在需要同步的电脑上分别开启，运行 `opencode-sync sessions disable` 可关闭。默认导出最近 7 天内更新的会话，按更新时间取最新的 50 个，每个压缩文件不超过 5 MiB。可在「同步哪些内容 → 会话同步设置」调整。

- `sessions` 中的 `days`、`maxSessions`、`maxSessionBytes` 和项目目录列表 `directories` 只限制导出。拉取时会导入仓库中格式兼容的会话。
- `opencode-sync sessions include <id>` 固定导出某个会话，不受时间、数量和目录限制，仍受大小限制。`opencode-sync sessions exclude <id>` 的排除规则优先。
- OpenCode 1 和 2 可以共用同一个仓库，各自只导入本版本的会话。两端有改动时保留较新的会话。OpenCode 2 会跳过本机正在处理的会话。如果替换后会丢失本机消息，工具会先把本机副本存进恢复目录。
- 在 OpenCode 2 上，即使项目路径不同，工具也会尝试匹配本机目录或仓库。如果会话出现在主目录对应的项目下，请先在本机打开仓库，工具会在下次导入会话时重新匹配。仍然找不到时，见[故障排查](./troubleshooting.zh-CN.md)。

## 登录凭据

在共享登录状态的电脑上分别打开「同步哪些内容 → 勾选要同步的内容 → 登录凭据」，或在本机设置 `"includeCredentials": true`。工具会把 `auth.json` 和 `account.json` 提交到 Git。关闭凭据同步的电脑推送时，会移除仓库当前版本中的共享凭据文件。历史版本仍然保留。

OpenCode 1 直接读取文件。在 OpenCode 2 上，工具会在数据库与 `auth.json` 之间同步当前账号。两边都更新了 OAuth 登录信息时，保留更晚过期的一份。收到的文件缺少某个账号时，本机仍保持登录。

多台电脑共用 ChatGPT 登录状态时，自动同步任务通过 Git 租约选出一台电脑，在到期前 3 天内续期。租约超过 15 分钟后，其他电脑可接手。在本机设置 `"openaiRefreshLease": false` 可停用此功能。

## 从上游安装技能

建议通过[共享策略](#共享策略与本机设置)在所有电脑上开启 `upstreamSkills.enabled`。通过 `skills` 命令从远程安装的技能，在仓库的 `_upstream/` 下只保留安装记录。自动同步会补装缺少的技能，把其他电脑已卸载的技能移到恢复目录，并每隔 `updateHours` 小时检查更新（默认 24 小时）。固定版本的技能会保留原版本。

自己编写的技能继续通过 Git 同步。要保留对下载技能的修改，可以在 `~/.agents/.skill-lock.json` 中为该技能设置 `"sourceType": "local"` 或 `"localOwned": true`。
