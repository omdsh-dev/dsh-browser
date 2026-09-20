# dsh 浏览器操作

[English](README.md) | **中文**

<img width="1701" height="897" alt="dsh 浏览器操作" src="https://github.com/user-attachments/assets/3b1f3a25-f962-4e02-a9ef-d23e0d01fc8e" />

把 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 连接到你正在使用的 Chrome、Edge 或 Firefox 标签页。模型可以读取页面内容、操作控件、导航和管理标签页，同时保留登录态、会话和 Cookie。侧边栏提供对话界面。

第一次了解这个项目？[项目官网](https://omdsh-dev.github.io/dsh-browser/zh/)用一个页面讲清了工作原理、性能数据和安装方法。

`dsh` 是由 DeepSeek AI 开发的开源、插件化 agent harness（智能体框架）。本仓库将配套的浏览器桥插件与 Chrome/Edge/Firefox MV3 扩展组成一个独立的 pnpm workspace。

页面会转换为结构化文本和带编号的交互元素清单，每个控件同时保留稳定的 ref，例如 `e12`。工具通过 ref、编号或选择器定位元素；`browser_screenshot` 经批准后截取受控标签页的可视区域。宿主声明图片能力时，侧栏也可发送 PNG、JPEG、WebP 和 GIF 附件。

> [!IMPORTANT]
> 工作区固定使用 DSH 0.3.0-rc.1。安装插件前，请将 DSH Desktop 或 CLI 宿主升级到此版本。

## 快速安装

安装器会安装桥插件和适用于 Chrome、Edge、Chromium 的扩展。

macOS 与 Linux：

```sh
curl -fsSL https://raw.githubusercontent.com/Lum1104/dsh-browser/refs/heads/main/scripts/install.sh | bash
```

Windows（PowerShell）：

```powershell
$s="$env:TEMP\dsh-install.ps1"; irm https://raw.githubusercontent.com/Lum1104/dsh-browser/refs/heads/main/scripts/install.ps1 -OutFile $s; powershell -NoProfile -ExecutionPolicy Bypass -File $s
```

安装器会打开所选浏览器的扩展管理页：Edge 使用 `edge://extensions`，Chrome 和 Chromium 使用 `chrome://extensions`。请按提示加载或重新加载 **dsh 浏览器助手**。如果 dsh 已经在运行，安装完成后请重启。浏览器选择、前置要求、启动命令、更新方式和开发者安装详见[详细安装与使用](#详细安装与使用)。

> [!IMPORTANT]
> npm 上未加 scope 的 [`dsh-browser`](https://www.npmjs.com/package/dsh-browser) 包属于另一个项目，与本仓库无关。本项目目前没有发布 npm 包，请使用上方安装器。

## 性能基准

在 2026 年 8 月 18 日完成的 60 次配对端到端评测中，两个后端分配到的 30 次运行均全部成功；dsh 浏览器操作使用了更少的模型/工具轮次，并以更短时间完成任务：

| 后端 | 成功率 | 平均端到端耗时 | 平均浏览器工具调用 |
|---|---:|---:|---:|
| **dsh 浏览器操作** | **30/30** | **5.32 秒** | **3.4** |
| 对齐工具契约的 Playwright 基线 | 30/30 | 6.67 秒 | 4.7 |

Playwright / 扩展的配对耗时比为 **1.24**（95% CI **1.16–1.34**）：Playwright 耗时约多 24%；等价地说，dsh 浏览器操作将延迟降低约 20%，每个任务平均节省 1.35 秒。评测使用 6 个浏览器任务、5 个确定性 seed、相同的 DSH profile 与模型（`deepseek-v4-flash`），并通过独立页面状态验证结果。详见[评测方法与复现说明](benchmark/README.md)。

## 核心能力

| 能力 | 工具 | 说明 |
|---|---|---|
| 读取页面 | `browser_snapshot` | 结构化文本快照：标题/URL/正文/带 ref 的编号交互清单和表单值（敏感值掩码）；`delta: true` 只返回变化，`region` 用 CSS 选择器限定正文范围，`frame` 单读一个 iframe，`query` 按文本/选择器/角色定位任意元素并给出 ref 和选择器 |
| 截取可视区域 | `browser_screenshot` | 以 PNG 或 JPEG 截取受控标签页的可视区域，不遮盖字段；除非启用了完全控制，否则需要审批 |
| 点击 | `browser_click` | 按 ref、编号或选择器点击；`clicks` 可取 1–3（`clicks: 2` 为双击）；支持鼠标按键和修饰键 |
| 文本 | `browser_type` | 向目标或当前焦点输入文本（React/Vue 受控组件兼容）；`replace` 清空重填，`submit` 随后按下 Enter，`mode: "insert"` 在光标处插入，开启开发者工具后可用 `mode: "keystrokes"` 逐键输入 |
| 按键 | `browser_press` | 单键或组合键（`modifiers`），可选目标会先聚焦；`action: down/up` 跨调用按住，`repeat` 重复 |
| 滚动 | `browser_scroll` | 向上、向下滚动页面或指定 iframe，或滚动到顶部、底部 |
| 剪贴板 | `browser_clipboard` | `write` 写入系统剪贴板（文本/HTML）；`paste` 以粘贴事件粘贴到页面，开启开发者工具后可用 `method: "system"` 发送真实快捷键 |
| 文件 | `browser_upload` | 按绝对路径把本机文件附加到 `input[type=file]`（Chrome、Edge，需开启开发者工具） |
| 页面导航 | `browser_navigate` | 受控标签页内导航。`action` 可选 `goto`（默认，需要 HTTP(S) `url`）、`back`、`forward`、`reload` |
| 管理标签页 | `browser_tabs` | `action=list` 列出可访问标签页的稳定 ID、标题、URL、窗口/顺序以及活动/受控状态。`open` 用 HTTP(S) `url` 新建并控制标签页。`follow` 和 `close` 需传入列表中的 `tabId`。`activate` 在新建时默认开启，跟随时默认关闭 |
| 读取区域 | `browser_get_text` | 懒加载内容 / 局部文本，可用 `selector` 或 `frame` 限定范围 |
| 等待稳定 | `browser_wait` | 页面加载与渲染稳定检测，可用 `ms` 追加等待时间 |
| 飞书文档 | `browser_feishu` | 需开启**允许飞书工具**。按 Markdown 读写文档，并编辑表格 |
| 开发者工具 | `browser_devtools_*` / `browser_console_*` | Chrome 和 Edge 上需开启**允许开发者工具**。查看和修改元素与 CSS、执行页面 JavaScript、读取控制台日志和抓取网络请求 |
| 发送图片 | `session.prompt` / `session.attachment` | 按宿主能力启用图片草稿、纯图片消息和持久历史预览 |
| 引用选中内容 | 侧栏输入框 | 在页面里划选的文字会出现在输入框，随下一条消息一起发送，并带上来源与不可信内容边界 |
| 继续生成 | 侧栏 | 宿主允许时，继续生成被中断的回复 |

点击、文本输入和滚动操作在指定文档中执行，支持跨域 iframe。开启开发者工具后，Chrome 和 Edge 通过调试器执行原生键盘事件、光标位置插入、系统粘贴和文件上传；`browser_type` 和 `browser_press` 的 `trusted` 参数可强制使用原生或合成输入。自动共享页面内容时，快照之后的页面操作还可以附带返回它们引起的变化。截图要求受控标签页处于活动状态且窗口聚焦，可以使用 `browser_tabs { action: "follow", tabId, activate: true }` 将页面切到前台。

## 详细安装与使用

前置要求：Node.js `^24.22.3 || >=26.13.1`、Corepack/pnpm，以及 Chrome/Edge 125+ 或 Firefox 140+。macOS 和 Linux 还需要 `rsync`。Windows 还需要系统自带的 Windows PowerShell 5.1，或 PowerShell 7+。

### 安装或更新

运行[快速安装命令](#快速安装)即可安装或更新。安装器会在所选浏览器中打开 `edge://extensions` 或 `chrome://extensions`；首次安装时加载 `~/.dsh/browser-extension` 目录，更新后点击**重新加载**。如果 dsh 已在运行，请重启。

安装器会在 Windows、macOS 和 Linux 上检测 Chrome、Edge、Chromium。检测到多个浏览器时，会请你选择，并保存选择供后续更新使用。非交互安装遇到多个浏览器时，需要设置 `DSH_BROWSER=edge`、`chrome` 或 `chromium`。指定 Edge 的方法：

- macOS/Linux：在快速安装命令的 `bash` 前添加 `DSH_BROWSER=edge`（`curl … | DSH_BROWSER=edge bash`）；源码目录中可以运行 `DSH_BROWSER=edge ./scripts/install.sh`。
- Windows：在 PowerShell 安装命令之前运行 `$env:DSH_BROWSER='edge'`。

浏览器安装在自定义位置时，同时设置 `DSH_BROWSER_PATH`，填写浏览器可执行文件的绝对路径；macOS 可以填写 `.app` 路径。设置 `DSH_BROWSER=auto` 可以重新选择。只有设置 `DSH_INSTALL_BROWSER=1` 才会自动安装浏览器；Linux 需要提前配置所选浏览器的软件包仓库。

如需从源码 checkout 安装当前分支：

```sh
git clone https://github.com/Lum1104/dsh-browser.git
cd dsh-browser
./scripts/install.sh
```

Windows 请在 checkout 中运行 `.\scripts\install.ps1`。拉取或切换版本后，请重新运行安装器并重新加载扩展。

### 卸载

在扩展的**设置 → 卸载 dsh-browser**中复制命令，然后在终端运行。

也可以直接运行。macOS 或 Linux：

```sh
curl -fsSL https://raw.githubusercontent.com/Lum1104/dsh-browser/refs/heads/main/scripts/uninstall.sh | bash
```

Windows 请运行：

```powershell
& { $ErrorActionPreference = 'Stop'; $d=New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('dsh-browser-uninstall.'+[Guid]::NewGuid().ToString('N'))); try { $s=Join-Path $d.FullName 'uninstall.ps1'; Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/Lum1104/dsh-browser/refs/heads/main/scripts/uninstall.ps1 -OutFile $s; powershell -NoProfile -ExecutionPolicy Bypass -File $s } finally { Remove-Item -LiteralPath $d.FullName -Recurse -Force } }
```

在源码目录中运行 `bash scripts/uninstall.sh` 或 `.\scripts\uninstall.ps1`。

### Firefox 源码构建

Firefox 使用独立的 MV3 manifest、事件页后台和 Sidebar。在 checkout 中构建后，打开 `about:debugging#/runtime/this-firefox`，选择「临时载入附加组件」，再选取 `extensions/dsh-browser/dist-firefox/manifest.json`：

```sh
pnpm install
pnpm --filter dsh-browser-extension run build:firefox
```

桥地址仍会自动探测。Firefox 的 `moz-extension://` UUID 不能证明扩展身份，因此需要把 `~/.dsh/ext-bridge-token` 中的 bearer token 填入扩展设置（dsh 启动日志会报告该文件路径）。签名发布时可直接使用同一份 `dist-firefox/` 产物。

### 启动与使用

启动托管安装：

```sh
cd ~/.dsh/dsh-browser && pnpm start
```

使用源码 checkout 时，请在仓库根目录运行 `pnpm start`。受支持的精确公开版本为：

```sh
npx @deepseek-ai/dsh@0.3.0-rc.1 web
```

Chrome 和 Edge 本机使用无需配置；Firefox 需要填写上述本地桥 token。打开页面，点击 DeepSeek 鲸鱼图标，等待侧边栏显示**已连接**。已有 HTTP(S) 标签页会在第一次操作时自动加载。在浏览器受保护页面和扩展商店中，模型可以读取标签页元数据，并通过浏览器级能力导航到 HTTP(S)、后退、前进和刷新，但不能读取或操作受保护页面的 DOM。

在 Windows 上，安装器还会注册原生消息宿主。右键点击扩展的工具栏图标，选择**启动 dsh 服务**或**停止 dsh 服务**即可控制本地服务。详见[原生服务控制](native-host/README.md)。

## 故障排查

**侧边栏一直显示「未连接」**

- 确认 DSH 正在运行。安装或更新后，重启 DSH 并重新打开侧栏。
- 如果需要在侧边栏关闭时直接从 DSH 调用浏览器工具，请在扩展设置中开启**保持后台连接**并保存。后台连接会等待其他浏览器 Profile 释放连接；点击**重新连接**可以主动接管。详细行为见[连接说明](extensions/dsh-browser/README.zh.md#安装与使用)。
- 打开**设置 → 自动检测**，选择需要连接的 DSH 实例。
- 使用 Firefox 时，在设置中填写 `~/.dsh/ext-bridge-token` 中的 token。
- 连接远程 DSH 时，通过 SSH 将远程回环桥接端口转发到本机相同端口，然后在设置中填写本地转发地址和桥接 token。例如，将远程 `43189` 端口转发到本机 `43189`，使用 `ws://127.0.0.1:43189/ext/bridge`。

**远程 `--host 0.0.0.0` / 局域网部署**

需要同时满足两点：

1. **发现地址** — `/ext/bridge-config` 会按请求的 `Host`（以及存在时的 `X-Forwarded-*`）返回 `wsUrl`。访问 `http://192.168.2.185:3080/ext/bridge-config` 会得到 `ws://192.168.2.185:3080/ext/bridge`，而不再是对本机无意义的回环地址。
2. **扩展 CSP** — 发布用的 manifest 默认只允许回环 `connect-src`。在远程客户端加载前，用额外 origin 重新构建扩展：

```sh
EXT_CONNECT_SRC='ws://192.168.2.185:* http://192.168.2.185:*' pnpm --filter dsh-browser-extension run build
# 或 Firefox：
EXT_CONNECT_SRC='ws://192.168.2.185:* http://192.168.2.185:*' pnpm --filter dsh-browser-extension run build:firefox
```

然后加载 `extensions/dsh-browser/dist/`（或 `dist-firefox/`），在面板中填写 `ws://192.168.2.185:3080/ext/bridge`，并粘贴主机上 `~/.dsh/ext-bridge-token` 的桥接 token。不要把 `dsh web --host 0.0.0.0` 暴露在不信任的网络上。

## 开发

桥接插件和 Chrome/Edge/Firefox 扩展都属于本仓库 workspace；所有命令均在本仓库根目录执行。首次开发安装运行 `pnpm install`。

开发文档：[浏览器桥插件](packages/browser/bridge-browser/README.zh.md)与[浏览器扩展](extensions/dsh-browser/README.zh.md)。

```sh
pnpm run build
pnpm run typecheck
pnpm run test
pnpm run check:runtime
pnpm run test:smoke

pnpm --filter @yuxianglin/dsh-bridge-browser run build
pnpm --filter @yuxianglin/dsh-bridge-browser run typecheck
pnpm --filter @yuxianglin/dsh-bridge-browser run test

pnpm --filter dsh-browser-extension run build
pnpm --filter dsh-browser-extension run build:firefox
pnpm --filter dsh-browser-extension run test
```

注意：

- 启动前桥接插件必须已有 `lib/` 供 Loader 加载；`scripts/install.sh` 和根目录 `pnpm run build` 都会先构建插件再构建扩展。
- `@deepseek-ai/dsh` 与桥接插件的依赖固定在同一条经过验证的公开发布线上；升级时必须同时更新 manifest、锁文件并重跑根目录检查。

`check:runtime` 检查实际解析的 DSH 依赖和锁文件；`test:smoke` 使用临时 DSH home 启动真实 web 宿主，验证桥接和重启后的会话读取，无需模型密钥。CI 在干净安装后运行这些检查。

构建后运行 `pnpm test:browser`，需要已安装 Playwright Chromium，或通过 `CHROMIUM_PATH` 指定支持加载未打包扩展的 Chromium 可执行文件。测试会启动真实 DSH 和 Chromium，验证页面共享、开发者工具授权、输入、iframe 上传与定位，以及 CSS 修改。测试开启并确认跨站 iframe 的进程隔离，覆盖同源、跨源和嵌套 iframe 中的元素点击、输入与滚动。测试无需模型密钥，结果保存在 `.artifacts/browser-smoke/`。

`pnpm test:connection` 使用真实 DSH 和两个独立的 Chromium Profile，验证后台启动、连接接管、后台进程终止、服务重启、审批通知和设置控件。它需要同样的 Chromium 环境，并要求本机发现端口没有被其他服务占用。结果保存在 `.artifacts/persistent-connection/`，CI 会在构建后运行这项检查。

构建扩展后运行 `pnpm test:uninstall`。设置界面测试使用 `pnpm test:uninstall:ui`，需要 Playwright Chromium。

## 官网

项目官网是 `site/` 目录下的无依赖静态站点（英文在 `/`，中文在 `/zh/`）。运行 `python3 -m http.server -d site` 即可本地预览。推送到 `main` 且改动涉及 `site/` 或 `package.json` 时，`.github/workflows/pages.yml` 会将其发布到 GitHub Pages，并根据根目录 `package.json` 生成 `version.json`。

## 安全

- 助手读取的页面文字和你发送的附件会交给当前选择的模型。
- 页面内容共享可以选择**自动共享**（默认）、**每次询问**或**关闭**。
- 文本快照会遮盖密码和卡号值；截图保留可见像素，不会遮盖字段。
- 页面操作默认需要审批。你可以信任指定网站，或开启**允许模型完全控制浏览器**。开发者工具需要单独授权。
- 切换标签页后，助手会询问接下来操作哪个页面。关闭**切换标签页时询问**后，助手会留在原页面。
