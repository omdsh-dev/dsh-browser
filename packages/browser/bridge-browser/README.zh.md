# @yuxianglin/dsh-bridge-browser

[English](README.md) | 中文

dsh 的**浏览器操作桥**挂载经过 token 认证的 WebSocket 通道（`/ext/bridge`）供浏览器扩展连接，把扩展调用投影到 DSH Typert Remotes，跟随 Session 与 Remote Event 流，并注册用于读取和操作受控标签页、截图、开发者工具的工具集。浏览器保留登录状态，侧栏提供对话界面。

页面快照包含结构化文本、编号控件和遮盖敏感值的表单字段。操作通过 ref、元素编号或 CSS 选择器定位。截图和对话图片使用 DSH 持久附件服务；宿主挂载该服务时，延迟创建的会话会声明图片限制。

## 配置

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `token` | `string` | 自动生成 | 固定 bearer token。缺省时首次启动生成，保存到 `~/.dsh/ext-bridge-token`（0600）。启动日志显示文件路径。 |
| `toolTimeoutMs` | `number` | 90000 | 单次工具调用预算，为扩展的 60 秒审批窗口预留时间。 |
| `snapshotMaxChars` | `number` | 32000 | 单次快照渲染字符上限，最小为 500（经 `hello.ok` caps 协商给扩展）。 |
| `maxInteractiveItems` | `number` | 60 | 单次快照交互清单条数上限。 |
| `devToolsMaxChars` | `number` | 24000 | 单次开发者工具结果渲染字符上限，最小为 500。 |
| `sessionWorkspacePath` | `string` | `~/.dsh/browser-sessions` | 扩展创建的会话所用的专用 Host Workspace。插件会在首次调用未显式指定工作区的 `session.create` 时创建并幂等注册该目录；会话的 cwd 随之变为此路径，因此 GUI 会显示 `browser-sessions` 工作区分组。设为 `""` 可让会话继续显示在“未分组”中。 |
| `deferSessionCreate` | `boolean` | `true` | 会话只在第一条消息时才真正创建：`session.create` 先返回一个内存暂定 ID（不落库），历史读取为空，第一次 `session.prompt` 才创建真实会话（同一 ID、回放原始创建参数）。只打开面板不说话，会在会话库/GUI 里不留任何痕迹。 |
| `beacon` | `boolean` | `true` | 在独立回环端口上提供服务发现和桥接 WebSocket。浏览器扩展连接 DSH 0.3 和 0.4 时需要开启；所有候选端口均无法绑定时，插件激活失败。 |
| `beaconPorts` | `number[]` | `43189…43198` | 候选信标端口，按序尝试直到绑定成功；取第一个空闲端口，多个本地实例因此都能被发现。`beacon` 为 false 时忽略。 |

工作区分组采用尽力而为方式。如果组合没有 workspace 域、目录创建失败，或 `workspace.create` 拒绝该路径，插件会记录一条警告，并在不注入工作区的情况下发送所有会话创建请求，因此浏览器聊天仍可使用。

## 使用

安装、更新、启动和卸载方式见根目录 README 的[详细安装与使用](../../../README.zh.md#详细安装与使用)。

dsh 插件管理器中本插件的页面提供**检查更新**按钮，用于将托管安装器记录的提交与 GitHub 上游分支比较。源码 checkout 安装不参与检查。

## 开发

插件通过 `package.json` 的 `dsh.bundle.patch` 声明加载 `./cordis.patch.yml`。安装器将本地包注册到 `web` profile，由该 profile 加载配置。

桥接插件和扩展共用一个 pnpm workspace。桥接源码直接导入 `@deepseek-ai/cordis` 和 `@deepseek-ai/schemastery`，DSH 依赖与工作区固定版本保持一致。根目录构建命令先构建桥接插件，再构建扩展。

插件要求 DSH `^0.3.0-rc.1 || ^0.4.0-rc.1`、Cordis `~4.2.0 || ~4.3.0` 和 Node.js `^24.22.3 || >=26.13.1`。`engines.dsh` 与 `dsh.manifestVersion: 1` 供 DSH 在激活前检查兼容性；插件页面从包内资源读取标题、简介和图标。

## 面板驱动的 Host 方法

除了纯网关透传（`rpc`），适配器还组合了侧栏需要的若干 Host 方法。它们是面板操作输入区权限/模型/命令/Skill 的唯一词汇，且从不会作为工具暴露给模型。

| 面板方法 | payload | 宿主侧工作 | 结果 |
|---|---|---|---|
| `permission.catalog` | `{}` | `permissionPresets/catalog` | `{ options, defaultOptions, defaultPreset }` |
| `session.permissions` | `{ sessionId }` | 目录 + 该会话的 `permissions` 投影 | `{ current, defaultPreset, options, defaultOptions, routable, provisional }` |
| `session.setPermission` | `{ sessionId, preset }` | 校验预设后执行 `commands/execute` 的 `/permission <preset>` | `{ preset, commandId, result }` |
| `commands.list` | `{ sessionId }` | 以会话 agent 为作用域的 `commands/list` | `{ commands: [{ name, description, hint?, definitionId? }], provisional }` |
| `commands.execute` | `{ sessionId, line }` | 附件列表为空的 `commands/execute` | `{ commandId, result }`；未知命令行返回 `bad-request` |
| `skills.list` | `{ sessionId }` | 该会话组合的 `skills/list` | `{ skills: [{ name, description, whenToUse?, modelInvocable, path? }], provisional }` |

打开 `session.history` 时，通过 `session/follow` 激活会话；带有 `beforeSeq` 的请求通过 `session/events` 读取更早的历史。桥接的 `session/state` 事件来自 `session/observeState`，`session/projection` 事件来自 `session/observeProjections`，携带 `{ sessionId, seq, changes }`。

`session.attachment` 接收 `{ sessionId, attachment }`，其中 `attachment` 是完整图片引用。当 `conversationContinuation` 投影允许且会话空闲时，面板通过 `session.prompt` 的 `content: []` 继续生成。删除会话会先等待宿主完成归档触发的 worktree 清理，再移除会话日志。

失败语义：未挂载权限服务的宿主会让 `session.permissions` 返回 `routable: false` 而不是报错，面板据此隐藏控件；部署的桥未实现某方法时返回 `not-found`（`… is unavailable`），使较新的面板可以降级而不是崩掉。`commands.execute` 会拒绝不符合宿主命令语法的行，宿主返回的未知命令名会被报告为 `bad-request`，而不是空成功。

## 延后创建（deferred Sessions）

`deferSessionCreate`（默认 `true`）让 `session.create` 返回临时 id，并在第一条 `session.prompt` 时才真正创建会话。输入区方法遵循这一点：临时 id 的 `session.permissions` 用进程目录加已记住的选择作答，`session.setPermission` 记录该选择，materialize 时在模型选择之前、第一条提示词准入之前重放 `/permission <preset>`（失败会让该提示词留在队列中重试，而不是在错误的策略下运行）。`commands.list` 与 `skills.list` 需要真实 agent，因此临时 id 返回空并带 `provisional: true`；`commands.execute` 只接受权限切换，其余返回 `provisional-session`。

## 安全模型

- 扩展通过独立回环端口上的 `/ext/bridge` 和 `/ext/bridge/idle` 连接，服务发现返回该端口的地址。首帧必须在 5 秒内发送 `hello`；回环来源的 Chrome/Edge 扩展可免填 token，其余来源需要通过 bearer token 认证。
- `/api` 载体钉在回环上的方法（`settings.*`、`credentials.*`、`host.pickDirectory`、`host.openPath`）对非回环来源**即使 token 正确也拒绝**——对 `--host 0.0.0.0` 部署的纵深防御。
- 同一时间只有一个活动连接。通过 `/ext/bridge` 认证的新连接会接管连接，并以状态码 `4000` 关闭原连接。`/ext/bridge/idle` 在认证后原子检查连接是否空闲；服务已有使用者时，以状态码 `4003` 关闭申请者的连接，并保留当前连接。
- 发现信标（固定回环端口上的 `/ext/bridge-config`）给出桥接地址、宿主 pid、启动时间和 `idleClaim: true` 能力标记。它只绑定 `127.0.0.1`，不发送 CORS 响应头；HTTP 请求和 WebSocket 握手均检查 `Host` 请求头，拒绝外部域名和错误端口，防止 DNS rebinding。响应内容不携带 bearer token。宿主绑定非回环地址时，整个信标会被跳过。
- 在 DSH 插件详情页可以复制桥地址和 Token。Token 默认隐藏，只有通过 DSH 认证的本机同源请求才能通过 `POST /ext/bridge-token` 读取。
- `/ext/bridge-update-check` 只接受同源回环的 `GET` 请求，不发送 CORS 响应头。只有用户主动检查更新时才会访问 GitHub。
- 桥是 confused-deputy 边界而非通用认证层：不要把 `dsh web --host 0.0.0.0` 暴露在不信任的网络上。
- 抽取的页面文字会标记为模型的不可信输入。页面读取遵循扩展的询问/自动/关闭策略；状态变更工具必须经过按 origin 的侧边栏决策。侧边栏关闭时，请求最多等待 60 秒，无人批准则失败关闭。同源后续操作可只在当前侧栏会话中临时信任，永久信任仍需显式设置。

## 线协议

消息帧是通过 `t` 区分类型的 JSON 对象，定义在 [`protocol.ts`](src/protocol.ts)，通过 workspace 包的 `./src/*` export 与扩展共享。构建后的包提供 `@yuxianglin/dsh-bridge-browser/protocol` 入口，供外部调用方使用。

- 客户端 → 服务端：`hello`（认证+caps）、`caps.update`（替换已声明的 caps）、`rpc`（网关方法透传）、`respond`（按 RPC id 结算宿主交互）、`tool.result`、`browser.pages.result`、`browser.read.result`、`pong`。
- 服务端 → 客户端：`hello.ok`（回显协商后的 caps）、`rpc.result`、`respond.result`（相关联的受理结果或错误）、`event`（由 dsh Remote 流与 waterfall 投影而来的 bridge 内部事件）、`tool.call`、`tool.cancel`、`browser.pages`、`browser.read`、`ping`、`error`。

服务端每隔 20 秒发送 `ping`。如果持续 60 秒没有收到 `pong`，下一次心跳检查会终止连接并释放连接位置，让等待中的浏览器能够接入。

每个 `respond` 同时携带全局唯一的传输 id 与宿主交互的 `rpcId`。扩展只把回执路由给发起操作的面板，并在超时、面板关闭或桥断线时拒绝尚未完成的响应。

## 工具

| 工具 | 用途 |
|---|---|
| `browser_snapshot` | 结构化文本快照（标题/URL/正文/清单/表单）。每个控件都有稳定的 ref。`delta: true` 只返回变化，`region` 用 CSS 选择器限定正文范围，`frame` 单读一个 iframe，`query` 按文本/选择器/角色定位元素并给出 ref 和选择器。 |
| `browser_click` | 按 ref、编号或 CSS 选择器点击。`clicks` 可取 1–3，用 `clicks: 2` 双击。支持鼠标按键和修饰键。 |
| `browser_type` | 向目标或当前焦点输入文本。`replace` 覆盖原内容，`submit` 在同一次调用中按 Enter。`mode: "insert"` 在光标处插入，`mode: "keystrokes"` 需开启开发者工具。file input 会被拒绝，请改用 `browser_upload`。 |
| `browser_press` | 单键或组合键（`modifiers`），可选目标会先聚焦，`action: down/up` 跨调用按住，`repeat` 重复。 |
| `browser_clipboard` / `browser_upload` | 写入/粘贴文本与富文本；按绝对路径把本机文件附加到 file input。系统粘贴（`method: "system"`）和上传需要在 Chrome 或 Edge 上开启开发者工具。 |
| `browser_scroll` | 滚动页面或 `frame` 指定的 iframe。 |
| `browser_screenshot` | 以 PNG 或 JPEG 截取当前可见区域，画面中的字段不会被遮盖。除非启用了完全控制，否则需要审批。 |
| `browser_navigate` | `action` 可选 `goto`（默认，需要 HTTP(S) `url`）、`back`、`forward`、`reload`。 |
| `browser_tabs` | `action=list` 列出标签页。`open` 用 `url` 新建并控制标签页。`follow` 和 `close` 需传入列表中的 `tabId`。`activate` 在新建时默认开启，跟随时默认关闭。 |
| `browser_open_window` | 在新浏览器窗口打开 HTTP(S) 地址并跟随。`focused:false` 时不抢焦点。 |
| `browser_get_text` / `browser_wait` | 读取页面文本，可用 `selector` 或 `frame` 限定范围 / 等待页面稳定，可用 `ms` 追加等待时间。 |

点击、文本输入和滚动操作在指定文档中执行，支持跨域 iframe。开启开发者工具后，Chrome 和 Edge 通过调试器执行原生键盘事件、光标位置插入、系统粘贴和文件上传；`browser_type` 和 `browser_press` 的 `trusted` 参数可强制使用原生或合成输入。截图要求受控标签页处于活动状态且窗口聚焦，可以使用 `browser_tabs { action: "follow", tabId, activate: true }` 将页面切到前台。

### 飞书工具（需显式开启）

`browser_feishu` 只在已连接的扩展声明 `feishu` 能力时注册。扩展仅在**允许飞书工具**开启时声明这个工具。该开关关闭时，模型看不到它，旧调用也会直接拒绝。保存开关后，扩展通过当前连接更新已声明的能力，宿主随之注册或移除它。`action=read` 和 `action=write` 读写文档。表格动作为 `read_table`、`set_cell`、`insert_row`、`insert_column`、`delete_row`、`delete_column`。

### 开发者工具（高权限）

Chrome 和 Edge 仅在开启**允许开发者工具**后声明该组能力，包括原生输入、系统粘贴和文件上传。Firefox 不声明调试器支持。完全控制浏览器和站点白名单不会开启开发者工具。

扩展通过已认证连接发送 `caps.update`，无需重连。关闭页面共享后，宿主移除快照、正文提取、截图和自动注入的页面上下文。完全控制浏览器时，页面共享按自动模式生效。原始会话记录保持不变。

关闭开发者工具后，后续模型请求会移除相关工具定义、调用和参数。若页面共享仍开启，已获取的文本结果会作为不可信的历史资料保留，去掉后续调用建议。执行错误只保留失败提示。两项权限都关闭时，这些历史结果也会被隐藏。重新开启工具后恢复原始调用与结果的配对，不会再次执行。

| 工具 | 用途 |
|---|---|
| `browser_devtools_elements` | 按 CSS 选择器或 `browser_snapshot` 编号查看元素（计算样式、盒模型、命中规则、属性）。 |
| `browser_devtools_set_element_style` / `browser_devtools_set_element_attribute` | 现场调试 CSS（内联样式或命中的样式表规则）与读取/设置/删除单个属性。可执行脚本的属性会被拒绝。 |
| `browser_console_eval` / `browser_console_logs` | 在页面自身上下文执行 JavaScript（可选等待 Promise），并读取附加后记录的控制台输出。 |
| `browser_devtools_network` | 需开发者工具授权。`action` 支持 `start`、`stop`、`status`、`list`、`get`、`body`。用 `list` 返回的 `index` 查询详情或正文。凭据请求头和疑似认证正文默认脱敏。 |

抓包说明：Chrome 和 Edge 同一标签页只允许一个调试器，因此附加期间浏览器自带的开发者工具无法在该标签页打开，错误信息会点明这一原因。抓包数据保存在内存中且有上限（200 条请求、500 条控制台记录），附加时与每次顶层导航时都会重置。所有返回的页面数据都视为不可信输入。

## 扩展点

- 工具集是消费面；seam 是桥接线（`protocol.ts`）。在 `ctx.tools` 注册新工具并经由桥分发即可，扩展的 content script 按动作名分发。
- 协商 caps（`hello.ok`）让插件无需共享配置文件即可向扩展下达快照预算。

## 已知限制

- 同时仅有一个活动扩展连接。
- 可访问的跨源 iframe 会进入快照，并通过稳定的 `(frame, index)` 地址执行操作；受保护或已销毁的 frame 会标记为不可访问，不影响整页快照。
- token 手动轮换（改 `~/.dsh/ext-bridge-token` 或配置 `token`），无过期。
