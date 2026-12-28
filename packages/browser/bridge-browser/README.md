# @yuxianglin/dsh-bridge-browser

English | [中文](README.zh.md)

The **browser-operation bridge** for dsh mounts a token-authenticated WebSocket carrier (`/ext/bridge`) for the browser extension, projects its calls onto DSH Typert Remotes, follows Session and Remote Event streams, and registers tools for reading and operating the controlled tab, capturing screenshots, and using developer tools. The browser retains its login state, and the side panel provides the conversation UI.

Page snapshots contain structured text with numbered controls and masked form fields. Actions target refs, element numbers, or CSS selectors. Screenshots and chat images use DSH's durable attachment service; deferred sessions expose image limits when the host mounts that service.

## Config

| Key | Type | Default | Description |
|---|---|---|---|
| `token` | `string` | generated | Fixed bearer token. When absent, a token is generated on first boot and saved to `~/.dsh/ext-bridge-token` (chmod 0600). The boot log shows the file path. |
| `toolTimeoutMs` | `number` | 90000 | Per-tool-call budget, leaving time for the extension's 60-second approval window. |
| `snapshotMaxChars` | `number` | 32000 | Upper bound on one rendered snapshot's characters, minimum 500 (also negotiated to the extension via `hello.ok` caps). |
| `maxInteractiveItems` | `number` | 60 | Upper bound on interactive inventory items per snapshot. |
| `devToolsMaxChars` | `number` | 24000 | Upper bound on one developer-tools result's characters, minimum 500. |
| `sessionWorkspacePath` | `string` | `~/.dsh/browser-sessions` | Dedicated Host Workspace for extension-created sessions. The plugin creates and idempotently registers the directory on the first implicit `session.create`; the session cwd becomes this path, so the GUI shows a `browser-sessions` workspace group. Set `""` to keep sessions Ungrouped. |
| `deferSessionCreate` | `boolean` | `true` | Sessions materialize only on the first message: `session.create` answers with a provisional id (nothing persisted), history reads empty, and the first `session.prompt` creates the real session (same id, original payload). Opening the panel without chatting leaves zero trace in the session store/GUI. |
| `beacon` | `boolean` | `true` | Serve discovery and the bridge WebSocket on a dedicated loopback port. Required for browser-extension connections to DSH 0.3 and 0.4. Activation fails if no candidate port can bind. |
| `beaconPorts` | `number[]` | `43189…43198` | Candidate beacon ports, tried in order until one binds; the first free port wins, which keeps several local instances discoverable. Ignored when `beacon` is false. |

Workspace grouping is best-effort. If the composition has no workspace domain, directory creation fails, or `workspace.create` rejects the path, the plugin logs one warning and sends every session creation without an injected workspace so browser chat remains usable.

## Usage

See the root README for [installation, updates, startup, and uninstall](../../../README.md#detailed-installation-and-usage).

The plugin's page in the dsh plugin manager has a **Check for updates** button. It compares the commit recorded by the managed installer with the upstream branch on GitHub. Source checkout installs are not checked.

## Development

The package declares `dsh.bundle.patch` as `./cordis.patch.yml`. The installer registers the local package in the `web` profile, which loads that patch.

The bridge and extension share one pnpm workspace. Bridge source imports `@deepseek-ai/cordis` and `@deepseek-ai/schemastery` directly, and its DSH dependencies match the workspace's pinned release. The root build builds the bridge before the extension.

The package requires DSH `^0.3.0-rc.1 || ^0.4.0-rc.1`, Cordis `~4.2.0 || ~4.3.0`, and Node.js `^24.22.3 || >=26.13.1`. `engines.dsh` and `dsh.manifestVersion: 1` let DSH check compatibility before activation; the Plugins page reads the title, description and icon from the package resources.

## Host methods the panel drives

Beyond plain gateway passthrough (`rpc`), the adapter composes a few Host
methods the side panel needs. They are the panel's only vocabulary for the
composer's permission, model, command, and skill controls, and they are never
offered to the model as tools.

| Panel method | Payload | Host work | Result |
|---|---|---|---|
| `permission.catalog` | `{}` | `permissionPresets/catalog` | `{ options, defaultOptions, defaultPreset }` |
| `session.permissions` | `{ sessionId }` | the catalog plus the Session's `permissions` projection | `{ current, defaultPreset, options, defaultOptions, routable, provisional }` |
| `session.setPermission` | `{ sessionId, preset }` | validates the preset, then `commands/execute` with `/permission <preset>` | `{ preset, commandId, result }` |
| `commands.list` | `{ sessionId }` | `commands/list` scoped to the Session's agent | `{ commands: [{ name, description, hint?, definitionId? }], provisional }` |
| `commands.execute` | `{ sessionId, line }` | `commands/execute` with the empty attachment list | `{ commandId, result }`; an unknown line is a `bad-request` |
| `skills.list` | `{ sessionId }` | `skills/list` for the Session composition | `{ skills: [{ name, description, whenToUse?, modelInvocable, path? }], provisional }` |

Opening `session.history` activates the Session through `session/follow`; requests with `beforeSeq` use `session/events` for older pages. `session/observeState` supplies the bridge's `session/state` events, and `session/observeProjections` supplies `session/projection` events with `{ sessionId, seq, changes }`.

`session.attachment` takes `{ sessionId, attachment }` with the complete image reference. When the `conversationContinuation` projection permits it and the Session is idle, the panel continues with `session.prompt` and `content: []`. Session deletion waits for the Host's archive-triggered worktree cleanup before removing its log.

Failure semantics: a Host that does not mount the permission service answers
`session.permissions` with `routable: false` instead of failing, so the panel
can hide the control; a method the deployed bridge does not implement answers
`not-found` (`… is unavailable`), which lets a newer panel degrade instead of
breaking. `commands.execute` refuses a line without the Host command grammar,
and an unknown command name from the Host is reported as `bad-request` rather
than an empty success.

## Deferred Sessions

`deferSessionCreate` (default `true`) answers `session.create` with a
provisional id and materializes the real Session on the first `session.prompt`.
Composer methods respect that: a provisional id answers `session.permissions`
from the process catalog plus the remembered choice, `session.setPermission`
records the choice, and materialization replays `/permission <preset>` before
the model selection and before the first prompt is admitted (a failure keeps
the prompt queued for retry instead of running it under the wrong policy).
`commands.list` and `skills.list` need a real agent, so a provisional id
answers empty with `provisional: true`; `commands.execute` accepts only the
permission switch and answers `provisional-session` for everything else.

## Security model

- Extensions connect to `/ext/bridge` and `/ext/bridge/idle` on the dedicated loopback port advertised by discovery. The first frame must be `hello` within 5 seconds. Loopback Chrome/Edge extension origins may omit the token; other origins require bearer-token authentication.
- Gateway methods the `/api` carrier pins to loopback (`settings.*`, `credentials.*`, `host.pickDirectory`, `host.openPath`) are refused for non-loopback remotes **even with a valid token** — defense in depth for `--host 0.0.0.0` deployments.
- One active connection at a time. An authenticated `/ext/bridge` connection replaces the previous owner with close code `4000`. `/ext/bridge/idle` atomically accepts an authenticated connection only when the bridge is idle; an occupied bridge closes the applicant with `4003` and preserves its current owner.
- The discovery beacon (`/ext/bridge-config` on a fixed loopback port) names the bridge URL, host pid, start time, and `idleClaim: true` capability. It binds `127.0.0.1`, sends no CORS headers, and checks the `Host` header on HTTP requests and WebSocket upgrades, rejecting foreign names and incorrect ports to prevent DNS rebinding. Responses never contain the bearer token. The beacon is skipped when the host binds a non-loopback interface.
- The plugin details page lets you copy the bridge address and token. The token is masked by default. Only authenticated, same-origin loopback requests can read it via `POST /ext/bridge-token`.
- `/ext/bridge-update-check` accepts only same-origin loopback `GET` requests and sends no CORS headers. It contacts GitHub only when the user asks for an update check.
- The bridge is a confused-deputy boundary, not a general auth layer: never expose `dsh web --host 0.0.0.0` on untrusted networks.
- Extracted page text is marked as untrusted model input. Page reads honor the extension's ask/auto/off policy, while state-changing tools require an origin-scoped side-panel decision. A request made while the panel is closed waits up to 60 seconds and fails closed if nobody approves it. Same-origin repetition can be trusted for the current panel session; permanent trust remains an explicit setting.

## Wire protocol

Frames are JSON objects discriminated by `t`, defined in [`protocol.ts`](src/protocol.ts) and shared with the extension through the workspace package's `./src/*` export. The built package exposes `@yuxianglin/dsh-bridge-browser/protocol` for external consumers.

- Client → server: `hello` (auth + caps), `caps.update` (replace advertised caps), `rpc` (gateway method passthrough), `respond` (resolve a host interaction by its RPC id), `tool.result`, `browser.pages.result`, `browser.read.result`, `pong`.
- Server → client: `hello.ok` (echoes negotiated caps), `rpc.result`, `respond.result` (correlated acceptance or error), `event` (bridge-owned projection of dsh Remote streams and waterfalls), `tool.call`, `tool.cancel`, `browser.pages`, `browser.read`, `ping`, `error`.

The server sends `ping` every 20 seconds. If no `pong` arrives for 60 seconds, the next heartbeat check terminates the connection and releases its slot for waiting browsers.

Each `respond` carries a globally unique transport id as well as the host interaction's `rpcId`. The extension routes its receipt only to the panel that initiated it and rejects pending responses on timeout, panel closure, or bridge disconnection.

## Tools

| Tool | Purpose |
|---|---|
| `browser_snapshot` | Structured text snapshot (title/URL/main/inventory/forms). Each control has a stable ref. `delta: true` returns only changes, `region` scopes content by CSS selector, `frame` reads one iframe, and `query` locates elements by text/selector/role and returns their refs and selectors. |
| `browser_click` | Click by ref, number, or CSS selector. `clicks` accepts 1–3; use `clicks: 2` for a double-click. Supports mouse buttons and modifiers. |
| `browser_type` | Type at a target or focus. Use `replace` to overwrite and `submit` to press Enter in the same call. `mode: "insert"` inserts at the caret. `mode: "keystrokes"` requires developer tools. File inputs are rejected; use `browser_upload` for them. |
| `browser_press` | Single keys or chords (`modifiers`), an optional target to focus first, `action: down/up` to hold a key across calls, `repeat` to repeat. |
| `browser_clipboard` / `browser_upload` | Write/paste text and rich HTML; attach local files by absolute path to a file input. System paste (`method: "system"`) and upload require developer tools on Chrome or Edge. |
| `browser_scroll` | Scroll the page or the iframe identified by `frame`. |
| `browser_screenshot` | Capture the visible viewport as PNG or JPEG. Fields remain visible. Requires approval unless unrestricted control is enabled. |
| `browser_navigate` | Use `action` to choose `goto` (default, requires an HTTP(S) `url`), `back`, `forward`, or `reload`. |
| `browser_tabs` | Use `action=list` for tab IDs, `open` with a `url` to open and control a tab, or `follow` / `close` with a listed `tabId`. Focus via `activate` defaults to true for open, false for follow. |
| `browser_open_window` | Open an HTTP(S) URL in a new browser window and follow it. `focused:false` opens without stealing focus. |
| `browser_get_text` / `browser_wait` | Read page text, optionally scoped by `selector` or `frame` / wait for the page to settle, with an optional extra delay in `ms`. |

Clicks, text entry, and scrolling run in the selected document, including cross-origin iframes. When developer tools are enabled, Chrome and Edge use their debugger for native keyboard events, caret insertion, system paste, and file uploads; `trusted` on `browser_type` and `browser_press` forces native or synthetic input. Screenshots require an active tab in a focused window; `browser_tabs { action: "follow", tabId, activate: true }` brings the controlled page to the front.

### Feishu tools (opt-in)

`browser_feishu` is registered only while the connected extension advertises the `feishu` capability. The extension advertises that tool only while **Allow Feishu tools** is on. While the switch is off, the model is not offered this tool, and a leftover call is refused. Saving the switch updates the advertised capabilities over the current connection, so the host registers or removes it. `action=read` and `action=write` cover the document. Table actions are `read_table`, `set_cell`, `insert_row`, `insert_column`, `delete_row`, and `delete_column`.

### Developer tools (high privilege)

Chrome and Edge advertise this group only when **Allow developer tools** is enabled. It also controls native input, system paste and file uploads. Firefox does not advertise debugger support. Unrestricted browser control and origin trust cannot enable it.

The authenticated extension replaces its capabilities via `caps.update` without reconnecting. With page sharing off, the host omits snapshots, text extraction, screenshots and injected page context. Unrestricted control implies automatic page sharing. The saved session log stays intact.

When developer tools are disabled, subsequent model requests omit their schemas, calls and arguments. If page sharing remains enabled, successful text results are quoted as untrusted historical data with follow-up hints removed. Execution errors are reduced to a failure notice. With both permissions off, those results are withheld too. Re-enabling tools restores their original call and result pairs without executing them again.

| Tool | Purpose |
|---|---|
| `browser_devtools_elements` | Inspect an element (computed CSS, box model, matched rules, attributes) by CSS selector or `browser_snapshot` index. |
| `browser_devtools_set_element_style` / `browser_devtools_set_element_attribute` | Live-debug CSS on an element (inline style or the matched stylesheet rule) and read/set/remove one attribute. Script-capable attributes are refused. |
| `browser_console_eval` / `browser_console_logs` | Run JavaScript in the page's own context (optionally awaiting a promise) and read the console output recorded since attach. |
| `browser_devtools_network` | Requires DevTools consent. Use `action` to `start`, `stop`, check `status`, or `list` requests. Use a listed `index` for `get` or `body`. Credential headers and likely authentication bodies are redacted by default. |

Capture notes: Chrome and Edge allow only one debugger per tab, so the browser's own DevTools cannot stay open on a tab while capture is attached; the error names that cause. Capture is in-memory, bounded (200 requests, 500 console entries) and resets on attach and on every top-level navigation. All returned page data is untrusted input.

## Extension points

- The tool set is the consumer surface; the seam is the bridge wire (`protocol.ts`). Add tools by registering on `ctx.tools` and dispatching over the bridge; the extension's content script dispatches by action name.
- Negotiated caps (`hello.ok`) let the plugin dictate snapshot budgets to the extension without a shared config file.

## Known limitations

- One active extension connection at a time.
- Accessible cross-origin iframes are snapshotted and operated with stable `(frame, index)` addresses. Restricted or short-lived frames are reported as unavailable without failing the whole page snapshot.
- Token rotation is manual (edit `~/.dsh/ext-bridge-token` or set `token` in config); no expiry.
