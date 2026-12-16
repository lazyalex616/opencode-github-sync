# 更新日志

[English](./CHANGELOG.md)

## 4.1.1

- 设备别名现在会保留中文和日文字符，使条目规则能够正确区分不同设备。 (#23)

## 4.1.0

请先升级共用同一仓库的所有电脑，再启用条目规则。旧版客户端不会执行这些规则。原生调度器需从源码构建并在本机手动启用。

- 支持用 `items.mcp` 和 `items.skills` 独立设置范围，按完整名称匹配，支持嵌套分组和 `scope --machine` 只读预览。成员变化时保护 JSONC 注释、本机独立副本、技能锁记录及 MCP 禁用状态。
- 可选从源码构建的 Go 调度器和带版本号的 Node 执行入口。合并连续保存，空闲检查不反复启动执行进程，检查失败后重试，定期补查漏掉的改动。默认仍用 Node 定时模式。
- 在本机限量记录同步阶段耗时和 Git 调用次数。无暂存改动且三个分支版本一致时，省去重复的网络请求。
- 新增只读 `assess`、本机兼容选项和接管检查。保护本机状态、自动生成的依赖和同步期间的编辑。改用其他仓库时需要独立工作副本。
- 支持按机器别名或分组限定技能、OpenCode 配置键、清单中的文件和额外路径。
- 根据上次成功同步的记录处理技能删除，最后一个技能被删除时也生效。未改动的副本移到恢复目录，保留本地编辑。
- 推送和拉取预览改用临时工作副本。首次关联时预览不会写入远端文件，已关联时预览不会改动现有工作副本、暂存区和远端跟踪分支。
- 设为独立管理的技能目录链接交给安装器维护。校验技能归属时按 Git 规则保留附件原始字节。可选的兼容模式允许逐项保留已纳入版本管理的界面偏好。

### 持续集成
- 测试和安装器检查仅在 Ubuntu 和 Windows 上运行。命令行工具和插件仍支持 macOS。
- 两个平台都使用构建好的命令行工具联调 Go 调度器，并校验发布包内的入口文件。

### 文档
- 中英文说明新增四张原理图，介绍 Git 工作副本、自动同步判断、本机专属设置和会话传输。
- 精简了[快速开始](./README.zh-CN.md)，将详细说明整理成三份图文指南，分别介绍[安装与命令行](./docs/setup.zh-CN.md)、[同步设置](./docs/configuration.zh-CN.md)和[排错与升级](./docs/troubleshooting.zh-CN.md)。

## 4.0.0

完整实现 #14 的提案。3.x 的电脑第一次运行时会自己完成升级（见下面的**升级**）；逐台升级期间，3.4 和 4.0 的电脑可以共用一个仓库。

### 变更
- **`~/.config/opencode` 不再是 git 仓库。** 工作副本搬到 `~/.config/opencode-sync/repo`，这个文件夹归工具自己管。每次同步前把清单里的配置文件复制进去，git 合入别的电脑的改动后再把结果复制回来。只有读取之后没人改过的文件才会被替换；中途在本机改过的文件会保留，下次推送时共享出去。
- **默认不同步。** `~/.config/opencode` 里只有清单列出的文件才同步。共享清单是仓库根目录的 `opencode-sync.manifest`（`+路径`、`-路径`、`*`、`**`，结尾 `/` 表示文件夹，最后匹配的规则说了算）；没有这个文件时用内置默认清单，也就是 OpenCode 自己会读的内容。随手放进去的脚本、OpenCode 新版本写进去的新文件，在加进清单前都只留在本机。每台电脑可以加自己的规则（设置里的 `manifest`），关掉的类别会变成这台电脑的 `-` 规则。
- **工具自己的文件搬出配置目录。** 设置是 `~/.config/opencode-sync/machine.jsonc`，专属设置是 `overrides.jsonc`，运行记录（自动同步状态和暂停时间）是 `state.json`，另有 `logs/` 和同步锁。共享策略文件 `opencode-sync.policy.jsonc` 仍在仓库根目录。

### 新增
- `opencode-sync manifest [list | add | exclude | local-add | local-exclude] <路径>`。
- `opencode-sync status` 显示配置目录里有几项没在同步；`manifest` 会列出它们。
- 预览通道：带预发布后缀的版本发到 `next` 标签，GitHub 上标为 pre-release。稳定版永远不会自动更新到预览版；预览版会跟着 `next` 和 `latest` 中较新的那个走。

### 升级
- 第一次运行时自动完成：`.git` 和镜像文件夹改名搬进 `~/.config/opencode-sync/repo`，设置和专属设置复制到工具目录，3.x 的旧文件放进恢复文件夹。如果仓库共享过默认清单没列出的根目录文件或文件夹，会写一份清单继续共享。OpenCode 自己的文件不会被动，任何一步失败都会全部恢复原样。
- 逐台升级期间，3.4 和 4.0 的电脑可以共用一个仓库，仓库格式没变。
- 开着自动更新的 3.x 电脑会在下一次每日检查时自己升到 4.0；其他电脑用 `npm install -g opencode-github-sync@latest` 升级。
- 如需撤销迁移，请参阅[退回 3.4.1](./docs/troubleshooting.zh-CN.md#退回-341)。

### 贡献者
- @Ivony：在 #14 提出这次重构

## 3.4.1

### 修复
- **`install.ps1` 能认出用 nvm-windows 2 装的 Node.js 了（#17）。** `scoop install nvm` 装的是 nvm-windows 2，它把 `npm` 以 `npm.exe` 的形式放在自己的 shim 文件夹里，PATH 上没有 `npm.cmd`。安装脚本以前只找 `npm.cmd`，于是报告找不到 Node.js，还提出用 winget 再装一遍。现在所有 npm 调用都用 PATH 上第一个 `npm.cmd` 或 `npm.exe`，仍然不会用会被 Restricted 执行策略拦下的 `npm.ps1`。CI 新增一项：先用 scoop 和 nvm-windows 装好 Node.js，再跑安装脚本。

### 贡献者
- @abrown28：报告 #17

## 3.4.0

### 新增
- **菜单里可以开关状态同步（#12）。** “同步什么 → 类别”里新增状态文件夹（`~/.local/state/opencode`，界面状态和模型列表）的勾选项，不用再手改 `includeState`。
- **共享同步策略（#14）。** 配置目录里的 `opencode-sync.policy.jsonc` 和设置文件不同，它会被提交，让所有电脑读到同一份同步范围。它只能设置 `includeSkills`、`includeState`、`extraPaths`、`categories`、`sessions`、`guard` 和 `upstreamSkills`；里面的仓库、电脑名、代理、语言、自动同步节奏和凭据一律忽略。生效顺序是默认值、策略、本机设置文件，本机设置过的值永远优先，菜单也只保存和策略不同的值。策略关掉状态或会话时，跟随策略的电脑下次推送会把 `_state/` 或 `_sessions/` 从仓库索引里移除（本地文件不动）。
- **下载来的 skill 从上游安装（需手动开启）。** 开启 `upstreamSkills.enabled` 后，用 `skills` 命令从远程源装的 skill 不再放进仓库，各电脑在 `_upstream/` 里为每个 skill 共享一份很小的登记。每次自动同步都会安装别的电脑新装的、把别的电脑卸掉的移进恢复文件夹（从不调用 `skills remove`），并每隔 `updateHours` 小时（默认 24）从上游更新。自己写的 skill，以及下载后在本地接管的 skill（`.skill-lock.json` 里设 `"sourceType": "local"` 或加 `localOwned` 说明），照常走仓库同步；合并锁文件时，任何一台电脑上的接管记录都压过上游记录。

### 修复
- **OpenCode 运行时，状态文件夹不再让同步失败（#13）。** 以前拉取时会通过改名整体替换 `~/.local/state/opencode`，而 OpenCode 开着里面的文件时，Windows 上会报 `EPERM`/`EBUSY`。现在两个方向都逐个文件同步；被锁住或复制途中消失的文件先重试，仍不行就本次跳过并记一笔，不再让整次同步失败。
- **更多只属于本机的状态留在本机（#13）。** `_state/pty/`（后台服务的终端记录）、`_state/latest/tui/`（打开的标签和高亮）、任意层级的 `locks/` 和所有 `*.lock` 都被忽略，两个方向都不复制；旧版本提交过的，会从索引里移除，不再在电脑之间来回变动。
- **rebase 冲突但 merge 能解决时，推送不再中断。** 合入远端提交时先试 rebase，冲突了就改用 merge；只有 merge 也冲突时才停下，并列出冲突的文件。rebase 因为别的原因失败时，直接报 git 的原始错误，不再是笼统的提示。
- **skill 的说明笔记自动合并。** `.gitattributes` 把 `_agents/**/references/**/*.md` 和 `_agents/**/lessons-learned.md` 设成 `merge=union`，两台电脑都往同一份笔记里追加内容时，两边的都保留。配置文件（JSON/JSONC）冲突时仍然停下。
- **注销后运行的任务也能把失败通知弹到桌面。** 这种任务运行在没有桌面的会话里，以前通知总是悄悄失败。现在会通过一次性计划任务，把通知转到已登录用户的会话里，用 `wscript.exe` 隐藏启动，不会闪窗口。

### 贡献者
- @cardin：报告 #12
- @Ivony：报告 #13 和 #14

## 3.3.1

### 修复
- **同一个仓库在两台电脑上路径不同时，会话也能进到这个仓库的项目里（#10）。** OpenCode 2 的 `/session` 只列出当前项目的会话，而 3.3.0 只按文件夹路径找会话所属的项目。同一个仓库在一台电脑上是 `~/code/app`、另一台是 `D:/work/app` 时，会话会被放进用户目录的项目里，在仓库里打开 `/session` 看不到。OpenCode 2 给同一个仓库在每台电脑上算出的项目 ID 都一样（先看远程地址，其次 `.git/opencode`，最后看第一个提交），所以现在导入的会话会放进本机同 ID 的项目里；原来的子文件夹本机也有时，放到那个子文件夹。
- **先到的会话以后会自动挪回仓库。** 会话到达时本机还没克隆或打开过这个仓库，会被放进用户目录的项目里，以前就一直留在那里。现在 OpenCode 在本机打开过这个仓库后，下一次拉取会把它挪进仓库的项目。只改会话的位置，内容不动。

## 3.3.0

支持 OpenCode 2。请在升级 OpenCode 2 之前或同时，按[升级指南](./docs/troubleshooting.zh-CN.md#opencode-2)把每台电脑都升到这个版本。

### 安全
- **OpenCode 2 的 `service.json` 永远不会提交。** OpenCode 2 会在配置目录里写一份（服务设置和一个密码），在状态目录里再写一份（地址、进程号和一个密码）。配置目录本身就是仓库，所以 3.2.0 会把第一份提交上去，状态目录镜像又带上了第二份。现在两份都被忽略，下次推送时会从仓库里删掉；拉取到旧版本留下的、别的电脑的那份时，本机自己的副本也不会被覆盖。锁文件、输入历史和最近文件列表（`_state/locks/`、`prompt-history.jsonl`、`frecency.jsonl`）同理改为只留在本机。这些文件仍留在仓库历史里；里面的密码只能打开那台电脑本地的后台服务。

### 新增
- **OpenCode 2 会话同步。** 会话直接从 OpenCode 2 自己的表导出和导入（`session_v2`、`session_message`、`session_part`、指令和附件数据，以及继续对话时需要的消息计数器）。全新的 OpenCode 2 数据库根本没有 `session` 表，所以 3.2.0 在那里每次推送都报 `no such table: session`。OpenCode 2 的会话用第 2 版格式保存；OpenCode 1 和 OpenCode 2 的电脑可以共用一个仓库，各自只导入自己那一类，不会删掉对方最近的会话。
- **导入的会话能在 `/session` 里看到。** OpenCode 2 只列出当前项目的会话，所以每个导入的会话都会放进本机 OpenCode 2 为那个文件夹使用的项目里，必要时按 OpenCode 2 的规则新建项目。另一台电脑用户目录下的文件夹会对应到本机用户目录下的同名文件夹；本机没有的文件夹，会话放进用户目录的项目里。
- **`opencode-sync repair-sessions [--apply]`**：把 OpenCode 2 从 1.x 迁移过来、在 `/session` 里看不到的会话移回所属项目（合成的 `global` 项目、同一仓库的旧项目记录都会让它们隐身）。默认只预览。
- **OpenCode 2 的登录凭据。** OpenCode 2 把账号存在数据库里，最多只读一次 `auth.json`（它新建的数据库一次都不读）。开启凭据同步后，推送前会把 OpenCode 里选中的账号写进 `auth.json`，拉取后再把收到的账号写进数据库，正在运行的 OpenCode 下一次请求就能用上。OAuth 令牌续期后原地更新，冲突时以到期更晚的为准；传过来的副本里缺了某个账号不会把本机登出；在某台电脑上退出登录，会从共享副本里删掉这个账号。判断哪边变了只保存哈希值，存在数据库旁边的 `opencode-sync-credentials.json` 里。
- **共用的 ChatGPT 登录只由一台电脑续期。** 刷新 OpenAI OAuth 登录会让旧的刷新令牌失效，所以共用同一个登录的电脑会互相挤掉。开启凭据同步后，定时任务会先在同步仓库里抢占 `refs/leases/openai`（在服务器上原子比较并交换），只有抢到的那台在到期前三天刷新，下一次同步再把新令牌带给其他电脑。设 `"openaiRefreshLease": false` 可以关掉。
- **`cli.json`**（OpenCode 2 的界面偏好）归入主配置一起同步。从 1.x 迁移到 2 时写进去的、指向本机全局插件文件夹的插件条目，会在共享前去掉；OpenCode 2 不靠这些条目也能找到那些插件。

### 变更
- OpenCode 2 会自动重新读取配置，所以“重启 OpenCode”的提示改为：只有 OpenCode 1 或插件变化后才需要重启。
- 打开数据库时最多等待 10 秒，因为 OpenCode 2 的后台服务会一直开着它。
- 仓库链接改为 `lazyalex616/opencode-github-sync`（账号改了名，旧链接会自动跳转）。

### 修复
- 收到的 OpenCode 2 会话，不会再被接收它的电脑原样导出推回去。

## 3.2.0

### 新增
- **一行命令安装。** `install.ps1`（Windows PowerShell 5.1 和 PowerShell 7 都能用）和 `install.sh`（macOS、Linux）会检查 Node.js 18+ 和 git，缺了就提示用 winget、Homebrew 或系统包管理器安装（一定先问，绝不偷偷装），然后执行 `npm install -g opencode-github-sync@latest` 并打开菜单。带上 `--mode`、`--repo`、`--interval`、`--lang`、`--proxy`、`--yes` 可以全程无人值守完成设置。用 `curl | sh` 时问题从终端读取；在 Windows 上菜单作为独立进程启动，键盘输入不会被管道吃掉。
- **交互菜单。** 直接运行 `opencode-sync`（或 `opencode-sync menu`）会打开菜单，支持方向键、快捷键和勾选框；输入不是终端时自动改用编号提问。原有子命令全部保留，照样可以写进脚本。第一次运行时可以选：只装命令、关联仓库、关联并把本机设为开启自动同步的主力设备。本机和仓库内容不一样时会先列出差异让你选以哪边为准，被替换的一方会先存进恢复目录。
- **英文和简体中文界面**，覆盖所有菜单和命令输出。语言按 `OPENCODE_SYNC_LANG`、`LC_ALL`/`LC_MESSAGES`/`LANG`、系统区域设置依次判断，也可以用 `--lang` 或在菜单里切换。
- **由操作系统驱动的自动同步。** 新增 `opencode-sync autosync install|uninstall|enable|disable|status|run|reset|pause|resume`。Windows 用任务计划程序（登录、解锁、远程连接时触发，外加定时重复；通过 `conhost --headless` 或 UTF-16 编码的 VBScript 隐藏窗口），macOS 用 launchd，Linux 用 systemd 用户定时器，不可用时退回 crontab。每次运行只在同步目录安静一段时间后才推送；还有文件在变化时，只有本机没有待处理的改动才会接收。多台机器会错开时间避免撞车；连续失败后退避间隔从 30 分钟加到 60 分钟，但永不放弃；推送被别的机器抢先不算失败，会自动重试；桌面通知只在开始退避和恢复正常时各弹一次。
- **同步内容勾选**：主配置、指令文件、智能体、自定义命令、插件、技能、登录凭据、会话。关掉的类别双向都只留在本机。
- **大改动保护。** 一次推送新增超过 300 个文件、总量超过 10 MB，或有单个文件超过 2 MB 时，要先确认（阈值可调）。自动同步从不自动确认，只记一次失败并发通知。往空仓库的第一次推送本来就要带上全部现有配置，所以只检查单个文件大小。`node_modules`、`.venv`、`venv`、`__pycache__`、`dist`、`.cache` 这类生成目录永远不会提交。
- **从历史版本恢复单个文件**，被替换的版本保存在恢复目录里。
- **设备列表**，根据提交历史显示每台机器上次同步的时间，并可以给本机改名。
- **网络代理**，只作用于 opencode-sync 启动的 git、gh 和 npm。
- **同步前预览**会改动哪些文件。
- **导出排障包**，自动去掉令牌、密码和 URL 里的账号密码。
- **更新**菜单：检查 npm 新版本、立即升级，以及可选的每日自动更新（由自动同步任务执行）。

### 变更
- 开启自动同步后，插件不再在会话空闲时推送（启动时仍然拉取），避免和定时任务抢着同步。
- 同步提交带上 `Opencode-Sync-Device` 尾注，记录是哪台机器提交的。
- `link` 除了 `用户名/仓库名`，也接受任意 git 地址或本地路径。
- 强制拉取，以及本机已有文件时的第一次拉取，会先把将被替换的文件复制到数据目录下的 `opencode-sync-recovery`。新建的整个文件夹、中文等非 ASCII 文件名，以及强制拉取会删除或覆盖的本机技能和额外路径文件，也都包括在内。

### 修复
- 推送时被别的机器抢先，会自动变基并最多重试三次，而不是直接失败。分支受保护或被钩子拒绝时会如实报错，不会反复重试。
- 配置目录还不是仓库的机器第一次推送时，会先把仓库里的技能写回本机再打包，不会再把本机缺少的技能当成删除推送出去。
- git 改为以 `core.quotepath=off` 和英文提示运行：中文文件名会正确计入大改动保护，非英文系统上也能识别推送被抢先的情况。

### Contributors
- @vitaly74 — OpenCode 2 plugin entrypoint (#6, 3.1.0)
- @aquelejota — deterministic shard export and working session tests (#5), analysis of #2, #3 and #4 (3.1.0)
- @logser13 — reported #2, #3 and #4 with reproductions and tested fixes (3.1.x)

## 3.1.1

### 修复
- 推送时如果先合并了其他机器的提交，现在会把合并后的结果写回本机的真实目录（`~/.agents/skills`、state、data、额外路径）。以前这些新文件只进了仓库，之后的拉取发现没有新提交就跳过写回，下一次推送又把本机过时的目录打包上去，结果把别的机器刚装的 skill 删掉了。本机没有改动的推送现在会直接快进，并用同样的方式写回。
- 最近一次写回的提交记录在 `.git/info/opencode-sync-stage-out`。如果 HEAD 已经越过这个记录（例如推送在合并之后中断），下一次推送或拉取会先把仓库写回本机，再做其他事，这段差异不会再被当成删除推送出去。
- `extraPaths` 里的文件在本机不存在时，不再删除仓库里的共享副本，而是跳过并提示，其他机器照常接收。
- 写回目录类型的 `extraPaths` 时，不再删除仓库副本里没有的本机文件，同步配置旁边的工具运行文件在拉取后能保留下来。`--force` 仍然会做成完全一致的副本。文件类型的条目仍然只替换那一个文件。

## 3.1.0

### 新增
- **支持 OpenCode 2。** 同一个包现在在 OpenCode 1.x 和 2.x 上都能加载。感谢 @vitaly74（#6）。原理如下：
  - 默认导出是一个同时满足两种加载方式的对象。OpenCode 2 找的是 `{ id, setup }`：`setup(ctx)` 通过 `ctx.tool.transform` 注册 `opencode_sync` 工具，通过 `ctx.event.subscribe` 监听 `session.idle` 以支持可选的空闲推送，并在启动时拉取一次。OpenCode 1.x（1.3.4 及以上）看到的是同一个对象上的 `id` 和 `server()`，只调用一次 `server()`，所以插件只注册一次，不会重复。
  - 不依赖 `@opencode/plugin`，V2 的上下文按结构直接使用。
  - **配置写法。** OpenCode 1.x 只读 `"plugin"`，会忽略 `"plugins"`。OpenCode 2 两个字段都读。[插件安装指南](./docs/setup.zh-CN.md#opencode-插件)采用兼容两个版本的 `"plugin": ["opencode-github-sync"]`。只需注册一次，以免 2.x 重复加载。
  - 清理插件缓存时同时读取两个键，有的机器在 1.x、有的在 2.x 时，两个版本需要的插件都不会被误删。
  - OpenCode 1.0–1.3.3 会把每个导出都当函数调用，新的对象形式默认导出满足不了，这些版本请继续使用 3.0.1。

### 修复
- 导入会话不再连带删除其他会话。`INSERT OR REPLACE` 会先删掉冲突的行再插入，替换共享的 project 行时会通过 `ON DELETE CASCADE` 把之前导入的会话全部删掉。现在改用真正的 `INSERT ... ON CONFLICT DO UPDATE`，从不删除行，并且按行保留 `time_updated` 较新的一方。由 @logser13 报告并附上验证过的修法，@aquelejota 补充了连带删除的分析（#2）。
- 合成的 `global` 项目属于每台机器自己，不再导出；导入带有它的旧分片时，也不会覆盖本机的那一行。由 @logser13 报告，@aquelejota 确认（#4）。
- 会话分片导出现在是确定的：没有变化的会话生成的分片逐字节相同，不会在每次推送时都显示为改动。由 @logser13 报告（#3），@aquelejota 修复（#5）。
- 会话测试现在真的会在 vitest 下运行。以前 `node:sqlite` 在那里加载失败，每个会话测试都提前返回。由 @aquelejota 发现并修复（#5）。
- 清理插件缓存时同时读取 `plugin` 和 `plugins` 两个键，并识别 `[spec, options]` 元组和 `{ package }` 对象，无论用哪种写法列出的插件都不会再被误删缓存。这是对 @vitaly74 #6 的补充修改。

### 变更
- OpenCode 1.x 的最低支持版本变为 1.3.4。OpenCode 1.0–1.3.3 无法加载此版本，请继续使用 3.0.1。

### Contributors
- @vitaly74 — OpenCode 2 plugin entrypoint (#6)
- @aquelejota — deterministic shard export and working session tests (#5), analysis of #2, #3 and #4
- @logser13 — reported #2, #3 and #4 with reproductions and tested fixes

## 3.0.1

### 修复
- 在使用本机覆盖的机器上，`status` 不再把配置文件报告为未提交的改动。启用覆盖后，磁盘上的文件本来就应该和提交的版本不同，所以单纯的 `git status` 会永远提示已修改，用户无法消除。现在会先减去覆盖再比较，只有真正的编辑才算改动。
- 按模式解析 `git status --porcelain` 的输出，而不是按固定列位置。以前输出在解析前被裁掉了首部空白，未暂存条目的第一列丢失，后面的字段整体错位，得到的文件名被悄悄截断。

## 3.0.0

完全重写。之前的版本是一组套着 shell 外壳的 Node 脚本；这一版是带两个入口和完整测试的类型化库。

### 新增
- **OpenCode 插件。** 启动时拉取，可选在空闲时推送，并提供 `opencode_sync` 工具。命令行工具依然保留，因为插件无法修复让插件本身加载不了的配置。
- **本机覆盖。** `opencode-sync.overrides.jsonc` 在每次拉取后深度合并进配置，在每次推送前再减去，被覆盖的键在两个方向上都不会被同步。
- **按需同步会话。** 会话逐个导出为 gzip 压缩的 JSON 分片，可按时间范围、包含列表、项目目录和单个会话大小上限筛选。导入是事务性的插入或更新，`time_updated` 较新的一方胜出。
- 通过 GitHub CLI 一条命令完成设置：`opencode-sync init` / `link`。
- 推送和拉取支持 `--dry-run`。
- 用 `extraPaths` 同步任意额外文件。
- 在 Linux、macOS、Windows 上用 Node 20/22/24 做跨平台持续集成。

### 变更
- 用 TypeScript 重写，以 `opencode-github-sync` 发布到 npm。
- 新的终端界面，颜色在管道、`NO_COLOR` 和非真彩色终端下都能正确降级。
- 提交信息使用稳定的化名而不是真实主机名，公司资产编号永远不会进入仓库。
- 工作区换行符固定为 LF；单靠 `text=auto` 会在 Windows 上把 skill 里的 shell 脚本改成 CRLF。
- 凭据同步改为需要主动开启，并且在公开仓库上拒绝开启。

### 移除
- 整库会话同步和 Git LFS 依赖。`opencode.db` 超过 1 GB 后就无法再提交，而且在写前日志还在写入时复制，有可能拷到不完整的数据。
- shell 和 `.cmd` 包装脚本，改用真正的 `bin` 入口。

### 修复
- 推送后会回读远程分支来确认；`git push` 有可能返回成功但远程并没有更新。
- 拒绝跟随符号链接和 Windows 目录联接。
- 文件和目录的替换都是原子操作，同步中途被打断不会留下写了一半的配置。
- 删除 skill 安装后遗留的嵌套 `.git` 目录，skill 内容会作为普通文件提交，而不是无法使用的子模块链接。
- 跨进程锁防止插件、命令行和多个 OpenCode 窗口同时同步。
