# dsh Browser Control

**English** | [中文](README.zh.md)

<img width="1701" height="897" alt="dsh Browser Control" src="https://github.com/user-attachments/assets/3b1f3a25-f962-4e02-a9ef-d23e0d01fc8e" />

Connect [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) to the Chrome, Edge, or Firefox tabs you are already using. The model can read page content, operate controls, navigate, and manage tabs while preserving your login state, session, and cookies. A side panel or sidebar provides the conversation UI.

New here? The [project website](https://omdsh-dev.github.io/dsh-browser/) walks through how it works, the benchmark results, and installation on one page.

`dsh` is DeepSeek AI's open-source, plugin-based agent harness. This repository provides a companion browser bridge plugin and Chrome/Edge/Firefox MV3 extension as one standalone pnpm workspace.

Pages become structured text with a numbered inventory of interactive elements. Each control also keeps a stable ref such as `e12`. Tools address elements by ref, number, or selector; `browser_screenshot` captures the controlled tab's viewport after approval. The side panel also accepts PNG, JPEG, WebP, and GIF attachments when the host advertises image support.

> [!IMPORTANT]
> The workspace is pinned to DSH 0.3.0-rc.1. Upgrade DSH Desktop or your CLI host to this version before installing the plugin.

## Quick install

The installer installs the bridge plugin and the extension for Chrome, Edge, or Chromium.

macOS and Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/Lum1104/dsh-browser/refs/heads/main/scripts/install.sh | bash
```

Windows, in PowerShell:

```powershell
$s="$env:TEMP\dsh-install.ps1"; irm https://raw.githubusercontent.com/Lum1104/dsh-browser/refs/heads/main/scripts/install.ps1 -OutFile $s; powershell -NoProfile -ExecutionPolicy Bypass -File $s
```

The installer opens the selected browser's extension page: `edge://extensions` for Edge, or `chrome://extensions` for Chrome and Chromium. Follow its instructions to load or reload **dsh Browser Assistant**. If dsh is already running, restart it after installation. See [Detailed installation and usage](#detailed-installation-and-usage) for browser selection, prerequisites, startup commands, updates, and developer installation.

> [!IMPORTANT]
> The unscoped [`dsh-browser`](https://www.npmjs.com/package/dsh-browser) package on npm belongs to a different project and is not affiliated with this repository. This project is not currently published as an npm package; use the installer above.

## Performance

In a paired 60-run end-to-end benchmark on August 18, 2026, both backends completed all 30 assigned runs successfully, while dsh Browser Control required fewer model/tool round trips and finished faster:

| Backend | Success | Mean end-to-end latency | Mean browser tool calls |
|---|---:|---:|---:|
| **dsh Browser Control** | **30/30** | **5.32 s** | **3.4** |
| Matched Playwright baseline | 30/30 | 6.67 s | 4.7 |

The paired Playwright / extension duration ratio was **1.24** (95% CI **1.16–1.34**): Playwright took about 24% longer, or equivalently, dsh Browser Control reduced latency by about 20% and saved 1.35 seconds per task on average. The suite used six browser tasks, five deterministic seeds, the same DSH profile and model (`deepseek-v4-flash`), and independently validated page state. See the [benchmark methodology and reproduction guide](benchmark/README.md).

## Core capabilities

| Capability | Tool | Notes |
|---|---|---|
| Read page | `browser_snapshot` | Structured text snapshot: title, URL, main text, and numbered controls with refs and masked form values; `delta: true` returns only changes, `region` scopes the main text by CSS selector, `frame` reads one iframe, and `query` locates any element by text/selector/role and returns its ref and selector |
| Capture viewport | `browser_screenshot` | Captures the controlled tab's visible viewport as PNG or JPEG without masking; requires approval unless unrestricted control is enabled |
| Click | `browser_click` | Click by ref, number, or selector; `clicks` accepts 1–3 (`clicks: 2` double-clicks); supports mouse buttons and modifiers |
| Text | `browser_type` | React/Vue-compatible input at a target or the focused element; `replace` clears the field first, `submit` presses Enter, `mode: "insert"` inserts at the caret, and `mode: "keystrokes"` sends per-character key events when developer tools are enabled |
| Press keys | `browser_press` | Single keys or chords (`modifiers`); an optional target is focused first. `action: down/up` holds a key across calls and `repeat` repeats it |
| Scroll | `browser_scroll` | Scroll the page or selected iframe up, down, to the top, or to the bottom |
| Clipboard | `browser_clipboard` | `write` puts text/HTML on the system clipboard; `paste` delivers it as a paste event, or as a real platform shortcut with `method: "system"` when developer tools are enabled |
| Files | `browser_upload` | Attach local files by absolute path to an `input[type=file]` (Chrome and Edge, with developer tools enabled) |
| Navigate | `browser_navigate` | Navigation inside the controlled tab. `action` is `goto` (default, requires an HTTP(S) `url`), `back`, `forward`, or `reload` |
| Manage tabs | `browser_tabs` | `action=list` returns accessible tabs with stable IDs, titles, URLs, window/index metadata, and active/controlled state. `open` opens an HTTP(S) `url` in a new tab and controls it. `follow` and `close` take a listed `tabId`. `activate` defaults to true for `open` and false for `follow` |
| Read region | `browser_get_text` | Lazy-loaded or partial page text, optionally scoped by `selector` or `frame` |
| Wait for stability | `browser_wait` | Page-load and render-settle detection, with an optional extra delay in `ms` |
| Feishu documents | `browser_feishu` | Opt-in through **Allow Feishu tools**. Reads and writes document Markdown and edits tables |
| Developer tools | `browser_devtools_*` / `browser_console_*` | Opt-in on Chrome and Edge through **Allow developer tools**. Inspect and edit elements and CSS, run page JavaScript, read console logs, and capture network requests |
| Send images | `session.prompt` / `session.attachment` | Host-capability-gated image drafts, image-only prompts, and durable history previews |
| Quote a selection | side panel composer | Text you highlight in the page appears in the composer and is sent with your next message as fenced, attributed page content |
| Continue generating | side panel | Continue an interrupted response when the host offers it |

Clicks, text entry, and scrolling run in the selected document, including cross-origin iframes. When developer tools are enabled, Chrome and Edge use their debugger for native keyboard events, caret insertion, system paste, and file uploads; `trusted` on `browser_type` and `browser_press` forces native or synthetic input. With automatic page sharing, page actions taken after a snapshot can also return the changes they caused. Screenshots require an active tab in a focused window; `browser_tabs { action: "follow", tabId, activate: true }` brings the controlled page to the front.

## Detailed installation and usage

Requirements: Node.js `^24.22.3 || >=26.13.1`, Corepack/pnpm, and Chrome/Edge 125+ or Firefox 140+. macOS and Linux also need `rsync`. Windows additionally needs Windows PowerShell 5.1, which ships with Windows, or PowerShell 7+.

### Install or update

Run the [quick install command](#quick-install) to install or update. The installer opens `edge://extensions` or `chrome://extensions` in your selected browser; load `~/.dsh/browser-extension` as an unpacked extension the first time, or click **Reload** after an update. Restart dsh if it is already running.

The installer detects Chrome, Edge, and Chromium on Windows, macOS, and Linux. When several are installed, it asks you to choose and remembers that browser for updates. Noninteractive installations must set `DSH_BROWSER=edge`, `chrome`, or `chromium` when several browsers are available. To select Edge explicitly:

- macOS/Linux: append `DSH_BROWSER=edge` before `bash` in the quick install command (`curl … | DSH_BROWSER=edge bash`), or run `DSH_BROWSER=edge ./scripts/install.sh` from a checkout.
- Windows: run `$env:DSH_BROWSER='edge'` before the PowerShell install command.

For a custom location, also set `DSH_BROWSER_PATH` to the absolute browser executable path, or the `.app` path on macOS. Set `DSH_BROWSER=auto` to choose again. Browser installation remains opt-in through `DSH_INSTALL_BROWSER=1`; Linux package installation requires the selected browser's package repository to be configured.

To install the current branch from a source checkout instead:

```sh
git clone https://github.com/Lum1104/dsh-browser.git
cd dsh-browser
./scripts/install.sh
```

On Windows, run `.\scripts\install.ps1` from the checkout instead. After pulling or switching revisions, rerun the installer and reload the extension.

### Uninstall

Open **Settings → Uninstall dsh-browser** in the extension, copy the command, and run it in Terminal.

You can also run it directly. On macOS or Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/Lum1104/dsh-browser/refs/heads/main/scripts/uninstall.sh | bash
```

On Windows:

```powershell
& { $ErrorActionPreference = 'Stop'; $d=New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('dsh-browser-uninstall.'+[Guid]::NewGuid().ToString('N'))); try { $s=Join-Path $d.FullName 'uninstall.ps1'; Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/Lum1104/dsh-browser/refs/heads/main/scripts/uninstall.ps1 -OutFile $s; powershell -NoProfile -ExecutionPolicy Bypass -File $s } finally { Remove-Item -LiteralPath $d.FullName -Recurse -Force } }
```

From a checkout, run `bash scripts/uninstall.sh` or `.\scripts\uninstall.ps1`.

### Firefox source build

Firefox uses a separate MV3 manifest, event-page background, and sidebar. Build it from a checkout, then open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `extensions/dsh-browser/dist-firefox/manifest.json`:

```sh
pnpm install
pnpm --filter dsh-browser-extension run build:firefox
```

The bridge address is still auto-discovered. Firefox's `moz-extension://` UUID does not authenticate an add-on, so copy the bearer token from `~/.dsh/ext-bridge-token` into the extension settings (the dsh startup log reports that file's path). Signed distribution can package the same `dist-firefox/` output.

### Start and use

Start the managed installation with:

```sh
cd ~/.dsh/dsh-browser && pnpm start
```

From a source checkout, run `pnpm start` in the repository root. The exact supported public runtime is:

```sh
npx @deepseek-ai/dsh@0.3.0-rc.1 web
```

Local Chrome and Edge use requires no configuration; Firefox requires the local bridge token described above. Open a page, click the DeepSeek whale icon, and wait for **Connected**. Existing HTTP(S) tabs are instrumented on the first action. On browser-protected pages and extension stores, the model can read tab metadata and use browser-level HTTP(S) navigation, back, forward, and reload, but it cannot inspect or operate the protected page DOM.

On Windows, the installer also registers a native messaging host. Right-click the extension's toolbar icon and choose **Start dsh service** or **Stop dsh service** to control the local service. See [Native service controls](native-host/README.md).

## Troubleshooting

**Side panel stays "Disconnected"**

- Make sure DSH is running. After installing or updating, restart DSH and reopen the side panel.
- To call browser tools while the sidebar is closed, enable **Keep connected in the background** in the extension settings and save. Background connections wait for other browser profiles to release the bridge; **Reconnect** explicitly takes over. See the [connection behavior](extensions/dsh-browser/README.md#install-and-use).
- Open **Settings → Detect** and select your DSH instance.
- In Firefox, enter the token from `~/.dsh/ext-bridge-token` in Settings.
- For a remote DSH instance, forward its loopback bridge port over SSH to the same local port, then enter the local forwarded address and bridge token in Settings. For example, forward remote port `43189` to local port `43189` and use `ws://127.0.0.1:43189/ext/bridge`.

**Remote `--host 0.0.0.0` / LAN deployments**

Two pieces must line up:

1. **Bridge discovery URL** — `/ext/bridge-config` now answers with a `wsUrl` derived from the request `Host` (and `X-Forwarded-*` when present), so a client that reaches `http://192.168.2.185:3080/ext/bridge-config` receives `ws://192.168.2.185:3080/ext/bridge` instead of a useless loopback address.
2. **Extension CSP** — the published manifests only allow `connect-src` to loopback. Rebuild the extension with extra origins before loading it on the remote client:

```sh
EXT_CONNECT_SRC='ws://192.168.2.185:* http://192.168.2.185:*' pnpm --filter dsh-browser-extension run build
# or Firefox:
EXT_CONNECT_SRC='ws://192.168.2.185:* http://192.168.2.185:*' pnpm --filter dsh-browser-extension run build:firefox
```

Then load `extensions/dsh-browser/dist/` (or `dist-firefox/`), set the panel bridge URL to `ws://192.168.2.185:3080/ext/bridge`, and paste the bridge token from `~/.dsh/ext-bridge-token` on the host. Do not expose `dsh web --host 0.0.0.0` on untrusted networks.

## Development

The bridge plugin and Chrome/Edge/Firefox extension are both members of this repository's workspace. Run all commands from the repository root. For the first development installation, run `pnpm install`.

Package documentation: [browser bridge](packages/browser/bridge-browser/README.md) and [browser extension](extensions/dsh-browser/README.md).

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

Notes:

- The bridge plugin must have a built `lib/` before startup because the loader consumes it; both `scripts/install.sh` and the root `pnpm run build` build the plugin before the extension.
- The dependencies of `@deepseek-ai/dsh` and the bridge plugin are pinned to the same tested public release line. An upgrade must update the manifests and lockfile together and rerun the root checks.

`check:runtime` checks the resolved DSH dependencies and lockfile; `test:smoke` starts the real web host in a temporary DSH home and verifies the bridge and session reads after a restart, without model credentials. CI runs these checks after a clean installation.

After building, run `pnpm test:browser` with a Playwright Chromium installation, or set `CHROMIUM_PATH` to a Chromium executable that supports loading unpacked extensions. This starts real DSH and Chromium instances to verify sharing controls, developer-tools consent, input, iframe uploads and targeting, and CSS edits. Site isolation is enabled and verified for cross-site frames; element clicks, input, and scrolling cover same-origin, cross-origin, and nested frames. It needs no model credentials and saves results under `.artifacts/browser-smoke/`.

`pnpm test:connection` uses real DSH and two isolated Chromium profiles to verify background startup, ownership handoff, worker termination, service restart, approval notifications, and settings controls. It requires the same Chromium installation and unoccupied local discovery ports. Results are saved under `.artifacts/persistent-connection/`; CI runs this check after building.

After building the extension, run `pnpm test:uninstall`. Run `pnpm test:uninstall:ui` for the settings UI tests; Playwright Chromium is required.

## Website

The project website is a dependency-free static site in `site/` (English at `/`, Chinese at `/zh/`). Preview it with `python3 -m http.server -d site`. Pushes to `main` that touch `site/` or `package.json` publish it to GitHub Pages through `.github/workflows/pages.yml`, which also writes `version.json` from the root `package.json`.

## Security

- Page text read by the assistant and attachments you send are passed to the selected model.
- Page content sharing offers **Share automatically** (default), **Ask every time**, and **Off**.
- Text snapshots mask password and payment-card values. Screenshots capture visible pixels without masking.
- Page operations require approval by default. You can trust individual sites or enable **Allow unrestricted browser control**. Developer tools require separate authorization.
- When you switch tabs, the assistant asks which page to continue working on. Turning off **Ask when switching tabs** keeps it on its original page.
