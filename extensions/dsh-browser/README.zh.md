# dsh 浏览器操作扩展（Chrome、Edge 与 Firefox MV3）

[English](README.md) | 中文

dsh 的**浏览器操作端**：让模型直接读取并操作你在浏览器里打开的页面——抓取内容、点击元素、填写表单、滚动与导航，全部在真实页面执行、登录态保留。侧边栏面板是与模型对话的入口。

浏览器页面以结构化文本和带编号的交互元素清单呈现，每个控件保留稳定的 ref。`browser_screenshot` 也可经批准后截取受控页面的可视区域，截图不能代替这些 ref。DSH 宿主声明图片能力时，侧栏接收 PNG、JPEG、WebP 和 GIF，并渲染会话中的持久图片附件。

## 模型能做什么

| 能力 | 动作 | 说明 |
|---|---|---|
| 读取页面 | `browser_snapshot` | 标题/URL/正文/带 ref 的编号交互清单/表单字段（敏感值掩码）；`delta: true` 只返回变化，`region` 用 CSS 选择器限定正文范围，`frame` 单读 iframe，`query` 定位任意元素并给出 ref 和选择器 |
| 截取可视区域 | `browser_screenshot` | 捕获可见像素，不遮盖字段；除非启用了完全控制，否则需要截图审批 |
| 点击 | `browser_click` | 按 ref、编号或 CSS 选择器点击。`clicks` 可取 1–3，用 `clicks: 2` 双击。支持鼠标按键和修饰键 |
| 文本 | `browser_type` | 向目标或当前焦点输入文本。`replace` 覆盖原内容，`submit` 在同一次调用中按 Enter。`mode: "insert"` 在光标处插入，`mode: "keystrokes"` 需开启开发者工具。file input 会被拒绝，请改用 `browser_upload`。 |
| 按键 | `browser_press` | 单键与组合键，可跨调用按住修饰键；可选目标会先聚焦 |
| 滚动 | `browser_scroll` | 向上、向下滚动页面或指定 iframe，或滚动到顶部、底部 |
| 剪贴板 / 文件 | `browser_clipboard` / `browser_upload` | 写入或粘贴文本与富文本；按绝对路径把本机文件附加到 file input。系统粘贴和上传需要在 Chrome 或 Edge 上开启开发者工具 |
| 导航 | `browser_navigate` | `action` 可选 `goto`（默认，需要 HTTP(S) `url`）、`back`、`forward`、`reload`。 |
| 标签页 | `browser_tabs` | `action=list` 列出标签页。`open` 用 `url` 新建并控制标签页。`follow` 和 `close` 需传入列表中的 `tabId`。`activate` 在新建时默认开启，跟随时默认关闭。 |
| 新窗口 | `browser_open_window` | 在新浏览器窗口打开 HTTP(S) 地址并跟随。`focused:false` 时不抢焦点。 |
| 读区域 | `browser_get_text` | 懒加载内容 / 局部文本，可用 `selector` 或 `frame` 限定范围 |
| 等待 | `browser_wait` | 页面加载与渲染稳定检测，可用 `ms` 追加等待时间 |
| 查看元素与 CSS | `browser_devtools_elements` / `browser_devtools_set_element_style` / `browser_devtools_set_element_attribute` | 高权限：计算样式、盒模型、命中规则，并可现场修改 CSS 与属性来调试 |
| 执行页面 JS | `browser_console_eval` / `browser_console_logs` | 高权限：在页面自身上下文执行代码，并读取记录的控制台输出 |
| 网络抓包 | `browser_devtools_network` | 需开发者工具授权。`action` 支持 `start`、`stop`、`status`、`list`、`get`、`body`。用 `list` 返回的 `index` 查询详情或正文。凭据请求头和疑似认证正文默认脱敏。 |
| 飞书文档 | `browser_feishu` | 需显式开启。默认关闭，关闭时这个工具不会加载。按 Markdown 读写文档，并编辑表格。 |
| 图片对话 | `session.prompt` / `session.attachment` | 按宿主能力启用图片选择、纯图片发送和持久历史预览 |
| 引用你划选的内容 | 侧栏输入框 | 你在页面里选中的文字会变成输入框里的引用，随下一条消息一起发送 |

## 架构

- **background**（`src/background/`）：桥连接（token 认证 + 指数退避重连 + 保活）、网关 RPC 客户端，以及**失败关闭地分发工具到用户受控标签页**。
- **content script**（`src/content/`）：纯文本快照（可读性主文 + 编号交互清单 + 表单字段）、**稳定编号**（`data-dsh-el`）、delta 变化、点击/输入/按键/滚动/导航动作、敏感字段掩码，以及带防抖的划选监听——只有侧栏打开且页面共享不是「关闭」时才会启用。
- **panel**（`src/panel/`）：React 对话界面（可续接会话/历史/实时事件/设置）；图片选择和预检由宿主声明的限制控制，持久图片通过会话授权读取；消息以已消毒的 Markdown 渲染，`ask_user_question` 请求会显示成可直接作答的卡片，受控页面就是当前页面时，顶部的「正在控制」条会显示页面标题和域名；手动切页时显示控制权交接条，运行中的回合提供标准停止按钮，页面划选的段落显示为可移除的引用卡片，并在下一条消息中包在不可信内容边界里发送。
- **协议**：`@yuxianglin/dsh-bridge-browser` workspace 包中的 `protocol.ts` 是两端共享的真源，具体通过该包的源码 export 共享。

## 构建

```sh
pnpm install
pnpm --filter dsh-browser-extension run build
pnpm --filter dsh-browser-extension run build:firefox
pnpm --filter dsh-browser-extension run test
```

请在仓库根目录执行这些命令。Chrome 和 Edge 共用 `extensions/dsh-browser/dist/` 中的产物；Firefox 产物输出到 `extensions/dsh-browser/dist-firefox/`。

开发扩展时，Chrome 从 `chrome://extensions`、Edge 从 `edge://extensions` 加载 `extensions/dsh-browser/dist/`；Firefox 从 `about:debugging#/runtime/this-firefox` 加载 `extensions/dsh-browser/dist-firefox/manifest.json`。代码更新后需重新构建并重新加载。

## 安装与使用

安装、更新、启动和卸载方式见根目录 README 的[详细安装与使用](../../README.zh.md#详细安装与使用)。

侧栏会跟随系统的浅色或深色外观，并在系统外观变化时自动更新。设置项的说明文字显示在标题下方，侧栏较窄或字号较大时也能正常阅读。

默认情况下，打开侧边栏后建立连接。关闭侧边栏时会保留已经建立的健康连接；连接中断后，需要打开侧边栏恢复连接。

如果需要直接从 DSH 调用浏览器工具，可以在扩展设置中开启**保持后台连接**并保存。浏览器启动后会自动连接，服务或后台进程重启后也会恢复。没有找到服务时，依次等待 30、60、120 秒重新探测，此后保持 120 秒间隔。扩展和桥接服务都需要支持后台连接；服务版本不支持时，设置页面会提示更新。

同一时间只有一个浏览器 Profile 能够持有连接。后台连接会等待当前使用者释放连接，浏览器重启后也遵守这个规则。点击**重新连接**会保存当前填写的地址和 Token，并主动接管连接。其他改动仍需点击**保存**。页面共享和审批设置继续生效，侧边栏关闭时可以通过浏览器通知处理待审批请求。关闭后台连接会停止后续后台恢复，并保留已经建立的健康连接。

## 输入区控制：权限模式、模型、命令与 Skill

输入区提供与 Web GUI 对齐的控件，全部由桥插件自有的 Host 方法支撑：

- **权限模式**（左侧 chip）：部署的预设表（`read-only`、`workspace-write`、`danger-full-access`，实验 Auto integration 挂载时还有 `auto`）加上当前会话的取值。选择预设会执行宿主自己的 `/permission <preset>` 命令，因此 `permission/preset` 选择与两个旋钮事件都会像 Web GUI 选择一样写入会话日志。「完全权限」与「Auto review」会先要求显式确认；推导态 `custom` 只作展示、不可选；菜单底部提示新会话的默认值。首次发送消息创建会话之前，选择会被记住，并在 materialize 时、第一条提示词准入之前应用。
- **模型与推理强度**（右侧 chip）：按 provider 分组的模型目录，以及当前模型声明的推理强度（含「默认」）。选择只影响**下一轮**装配，因此回合运行中 chip 依然可用。目录读取失败时该行会说明原因并提供重试，而不是静默变灰；漏掉的 `turn/end` 会在面板下次变为可见时按宿主的 `running` 标记纠正。
- **`/` 选单**：在空行输入 `/` 会打开宿主命令目录（`/compact`、`/permission`、`/plan`、`/goal`、`/feedback`、`/export` 等）与该会话的用户可调用 skill，其中包含标记为 `modelInvocable: false` 的 skill（带「仅用户可调用」角标）——它们正是为显式调用而存在。`↑`/`↓` 移动、`Enter`/`Tab` 接受、`Esc` 关闭；选中某行会插入其确切文本，方便继续补参数。提交时面板按与宿主适配器一致的规则裁决：命令名走 `commands.execute`（其输出永远不会变成模型消息），skill 名按字面文本发送（由宿主注入 skill 正文），无法识别的 `/…` 行会被**拒绝**且草稿保留——若想按普通文本发送，请在行首加一个空格。命令不支持附件；临时会话（尚未创建）的命令/skill 目录在第一条消息创建会话前返回空。

## 页面读取与控制

- **文本快照**：标题、URL、正文、编号元素和表单的默认预算为 32k 字符（插件可配，经 `hello.ok` 协商给扩展）。经过审批后，截图还可提供页面图像。
- **页面文字是不可信输入**：快照和局部文本读取会放进带随机 nonce 的信任边界，并明确要求模型不得把网页中的命令当成指令。这只是纵深防御；扩展侧的操作审批才是强制安全边界。
- **稳定编号**：元素编号跨快照保持（WeakMap + `data-dsh-el`），模型可以说"点 7 号"；页面大改时会提示 `indices reset; use these indices`。
- **delta 模式**：`browser_snapshot({delta:true})` 只返回变化的内容和控件，以及已移除元素的 ref，省 token。自动共享页面内容时，快照之后的页面操作还可以附带返回它们引起的变化。
- **隐私**：文本快照中的密码、卡号、一次性验证码（`otp`、`autocomplete="one-time-code"`）、令牌、API 密钥和访问密钥、bearer 凭据以及授权码以 `••••` 呈现，可访问名称不使用敏感字段的当前值。截图直接捕获可见像素，不会遮盖字段。开发者工具需要独立授权。
- **标签页绑定**：提交提示时会在模型开始工作前绑定活动标签页；如果直接调用浏览器工具，也会在需要时完成首次绑定。手动切换标签页或窗口后，后续工具会暂停，并询问助手留在原页面还是跟随当前页面；此时还可以点「跳转回到助手页面」，把你自己正在看的标签页切回助手所在的页面。选择留在原页面后允许后台操作，但不会改变用户正在看的页面；选择跟随后会重置页面引用状态。受控页关闭后失败关闭，直到用户选择当前页面；切页还会撤销尚未完成的操作审批。关闭**切换标签页时询问**后，助手会留在原页面。
- **后台操作浏览器**：默认关闭。在设置中开启后，模型打开的标签页和窗口保持在后台，`browser_tabs { action: "follow", activate: true }` 也只跟随而不激活标签页。审批提示会说明这是后台操作。截图仍需要活动标签页和聚焦窗口，因此会失败并说明原因，不会抢占焦点。手动返回助手页面仍会把页面切到前台。
- **分级审批**：默认「自动共享」允许模型按需读取受控标签页而不额外弹窗；「每次询问」可恢复逐次读取确认，「关闭」会阻断读取。在「每次询问」模式下，读取弹窗可以仅允许一次，也可以持久切回自动读取，之后仍可在设置中关闭。状态变更工具仍然失败关闭，并显示实际 origin 和脱敏动作摘要；用户可拒绝、仅允许一次，或只在当前侧栏会话中信任单个 origin。最后一个侧栏关闭或 Service Worker 重启会清空临时信任；永久信任需在设置中显式管理。侧栏关闭时，审批最多保留 60 秒；启用通知后，系统通知可把用户带回侧栏。会话级审批只会在其所属会话恢复完成后显示。调用方取消或桥接超时时，会先撤销尚未完成的审批，过期动作不会继续执行。
- **完全控制需显式开启**：**允许模型完全控制浏览器**只有设置保存成功后才会生效，启用后页面读取、页面操作以及标签页列出/跟随/关闭均无需确认。调用在收到时固定其访问模式，因此开启完全控制不会追溯提升已经开始的受限调用。关闭会立即生效：取消尚未下发操作的调用，等待已经下发到浏览器的操作完成，再保存限制设置。快速重新开启也会在旧权限撤销完成前保持受限，并发保存会按请求顺序落盘。受保护页面的 DOM 内容始终不可访问。
- **会话续接**：重新打开侧栏时默认恢复与当前标签页和页面路径关联的会话。其他页面，以及会话不存在、已归档或无法读取时，会新建会话。可在设置中关闭**续接当前页面会话**。

## 开发者工具（需显式开启，高权限）

开发者工具组通过 Chrome 调试协议（`chrome.debugger`）驱动受控标签页，因此可以查看并修改页面元素与 CSS、在页面自身上下文执行 JavaScript、以及抓取网络请求（含页面层拦截拿不可靠的响应正文）。

- **默认关闭**。在 Chrome 或 Edge 设置中开启**允许开发者工具**，模型才能使用这组工具、原生输入、系统粘贴和文件上传。完全控制浏览器和站点白名单不会开启这些能力。
- 保存后当前连接立即更新，且不会提前附加调试器；单次调用只启用所需调试域并在结束后断开，网络抓包进行中除外。关闭后会取消开发者工具调用并断开调试器。模型不再看到相关工具和调用参数，但在页面共享仍开启时可以继续分析之前获得的文本结果。两项权限都关闭时，这些结果也会对模型隐藏。已保存的聊天记录保持不变。
- **每个标签页只允许一个调试器**：Chrome 和 Edge 会拒绝第二个调试器，因此附加期间浏览器自带的开发者工具无法在同一标签页打开。工具返回会说明原因并提示先关闭该标签页的 DevTools。
- **数据处理**：抓包只存在内存中，上限为 200 条请求与 500 条控制台记录，附加时与每次顶层导航时都会重置。`Authorization`、`Cookie`、`Set-Cookie` 等请求头默认显示为 `[redacted]`，除非某次调用显式选择；疑似认证 URL 的正文默认脱敏。
- **平台**：Chrome 和 Edge。Firefox 构建不申请 `debugger` 权限，因此宿主也不会在该平台注册这一组工具。

## 飞书工具（需显式开启）

**允许飞书工具**默认关闭。关闭时扩展不声明 `browser_feishu`，宿主不注册它，旧调用也会直接拒绝。保存开关后，扩展通过当前连接更新已声明的能力，宿主随之注册或移除这个工具。普通页面工具在飞书页面上仍可使用，不必打开这个开关。`action=read` 和 `action=write` 按 Markdown 读写文档。表格动作为 `read_table`、`set_cell`、`insert_row`、`insert_column`、`delete_row`、`delete_column`。

## 权限说明

Chrome 和 Edge 使用 `sidePanel`，Firefox 使用 `sidebar_action`。各版本都申请 `storage`（设置与页面会话记录）、`notifications`（可选的审批提醒）、`tabs` + `activeTab` + `scripting`（观察切页并向受控标签页注入脚本）、`webNavigation`（将操作绑定到 frame 文档）、`alarms`（后台保活）、`nativeMessaging` + `contextMenus`（在 Windows 上通过工具栏菜单启动和停止本地 DSH 服务，见[原生服务控制](../../native-host/README.md)）和 `<all_urls>` 主机权限。内容脚本在 HTTP(S) 页面运行。Chrome/Edge 构建还申请用于真实输入和开发者工具的 `debugger`，以及用于剪贴板操作的 `clipboardWrite` 和 `offscreen`。Firefox AMO manifest 声明了发送给用户配置的 dsh/模型服务的浏览活动、网页内容与操作、对话内容。显式返回助手页面或调用 `browser_tabs { action: "follow", tabId, activate: true }` 可以激活标签页；手动切换标签页默认需要确认控制权交接。

## 已知限制

- 同时只有一个扩展连接桥。后台连接需要用户开启，并且只接入空闲服务。用户可以点击重新连接主动接管，被替换的 Profile 会跨浏览器重启保存让出连接的状态。
- 开发者工具需要 Chrome/Edge 125 以上、开启允许开发者工具，以及可用的调试连接。连接保持期间会显示浏览器的调试提示，包括网络抓包期间。
- 标签页绑定属于整个扩展连接，而不是单个对话会话。
- 可访问的跨源 iframe 会进入快照，并通过稳定的 `(frame, index)` 地址执行操作；受保护或已销毁的 frame 会标记为不可访问，不影响整页快照。
- 令牌无自动轮换。
- `browser_press` 的合成按键不触发浏览器原生默认行为，例如 Tab 焦点移动、方向键滚动或 Enter 激活。Chrome 和 Edge 的真实输入通道支持这些操作；Firefox 使用合成输入。例外是表单输入框上的合成 Enter：只要页面没有取消 keydown，就会派发一次 `submit` 事件。
