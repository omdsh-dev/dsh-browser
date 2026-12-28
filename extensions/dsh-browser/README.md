# dsh Browser Control Extension (Chrome, Edge, and Firefox MV3)

English | [中文](README.zh.md)

The **browser-operation end** of dsh: the model reads and operates the browser page you have open — extract content, click elements, fill forms, scroll, and navigate, all in the real page with your login state preserved. The side panel is the conversation entry.

Browser pages are rendered as structured text with a numbered interactive-element inventory. Each control keeps a stable ref. `browser_screenshot` can also capture the controlled viewport after approval, and the screenshot does not replace those refs. When the DSH host advertises image support, the side panel accepts PNG, JPEG, WebP, and GIF attachments and renders their durable history references.

## What the model can do

| Capability | Action | Notes |
|---|---|---|
| Read page | `browser_snapshot` | Title/URL/main text/numbered inventory with refs/form fields (sensitive values masked); `delta: true` returns only changes, `region` scopes content by CSS selector, `frame` reads one iframe, `query` locates any element and returns its ref and selector |
| Capture viewport | `browser_screenshot` | Captures visible pixels without masking; requires screenshot approval unless unrestricted control is enabled |
| Click | `browser_click` | Click by ref, number, or CSS selector. `clicks` accepts 1–3; use `clicks: 2` for a double-click. Supports mouse buttons and modifiers |
| Text | `browser_type` | Type at a target or focus. Use `replace` to overwrite and `submit` to press Enter in the same call. `mode: "insert"` inserts at the caret. `mode: "keystrokes"` requires developer tools. File inputs are rejected; use `browser_upload` for them. |
| Keys | `browser_press` | Keys and chords, including held modifiers across calls; an optional target is focused first |
| Scroll | `browser_scroll` | Scroll the page or selected iframe up, down, to the top, or to the bottom |
| Clipboard / files | `browser_clipboard` / `browser_upload` | Write or paste text and rich HTML; attach local files by absolute path to a file input. System paste and upload require developer tools on Chrome or Edge |
| Navigate | `browser_navigate` | Use `action` to choose `goto` (default, requires an HTTP(S) `url`), `back`, `forward`, or `reload`. |
| Tabs | `browser_tabs` | Use `action=list` for tab IDs, `open` with a `url` to open and control a tab, or `follow` / `close` with a listed `tabId`. Focus via `activate` defaults to true for open, false for follow. |
| New window | `browser_open_window` | Open an HTTP(S) URL in a new browser window and follow it. `focused:false` opens without stealing focus. |
| Read region | `browser_get_text` | Lazy-loaded content / partial text, optionally scoped by `selector` or `frame` |
| Wait | `browser_wait` | Page load and render-settle detection, with an optional extra delay in `ms` |
| Inspect elements / CSS | `browser_devtools_elements` / `browser_devtools_set_element_style` / `browser_devtools_set_element_attribute` | High privilege: computed styles, box model, matched rules, live CSS and attribute edits for debugging |
| Run page JavaScript | `browser_console_eval` / `browser_console_logs` | High privilege: evaluate in the page's own context and read recorded console output |
| Capture network | `browser_devtools_network` | Requires DevTools consent. Use `action` to `start`, `stop`, check `status`, or `list` requests. Use a listed `index` for `get` or `body`. Credential headers and likely authentication bodies are redacted by default. |
| Feishu document | `browser_feishu` | Opt-in. Off by default, and the tool is not loaded while the switch is off. Reads and writes document Markdown and edits tables. |
| Chat with images | `session.prompt` / `session.attachment` | Host-gated image selection, image-only sends, and durable history previews |
| Quote what you highlight | side panel composer | The text you select in the page becomes a quote in the composer and rides along with your next message |

## Architecture

- **background** (`src/background/`): bridge connection (token auth + exponential-backoff reconnect + keepalive), gateway RPC client, and **fail-closed tool dispatch to a user-controlled tab**.
- **content script** (`src/content/`): text-only snapshot (readability main text + numbered interactive inventory + form fields), **stable element numbers** (`data-dsh-el`), delta changes, click/type/press/scroll/navigate actions, sensitive-field masking, and a debounced selection watcher that stays disarmed until a side panel is open and page sharing is not `off`.
- **panel** (`src/panel/`): React conversation UI (resumable session/history/live events/settings); host-advertised image limits gate image selection and preflight checks, durable attachments render through session-authorized reads, messages render as sanitized Markdown, `ask_user_question` requests render as answerable cards, a **Controlling** strip names the controlled page while it is the visible tab, manual tab switches render a control-handoff strip, an active turn exposes a standard stop control, and a highlighted page passage renders as a removable quote that the next prompt carries inside the untrusted-content boundary.
- **Protocol**: `protocol.ts` in the `@yuxianglin/dsh-bridge-browser` workspace package is the single source of truth, shared by both ends through the package's source export.

## Build

```sh
pnpm install
pnpm --filter dsh-browser-extension run build
pnpm --filter dsh-browser-extension run build:firefox
pnpm --filter dsh-browser-extension run test
```

Run these commands from the repository root. Chrome and Edge share the output at `extensions/dsh-browser/dist/`; Firefox outputs to `extensions/dsh-browser/dist-firefox/`.

For extension development, load `extensions/dsh-browser/dist/` from `chrome://extensions` in Chrome or `edge://extensions` in Edge. For Firefox, load `extensions/dsh-browser/dist-firefox/manifest.json` from `about:debugging#/runtime/this-firefox`. Rebuild and reload after code changes.

## Install and use

See the root README for [installation, updates, startup, and uninstall](../../README.md#detailed-installation-and-usage).

The side panel follows your system's light or dark appearance and updates when it changes. Settings fields show their help text below the title, so both stay readable in a narrow sidebar or with larger text.

Open the sidebar to establish the default on-demand connection. An established connection can remain available after the sidebar closes; a disconnected connection needs the sidebar to reconnect.

To use browser tools directly from DSH while the sidebar is closed, enable **Keep connected in the background** in the extension settings and save. The extension then connects at browser startup and recovers after service or worker restarts. When discovery finds no service, it retries after 30, 60, then 120 seconds. Both the extension and bridge service must support background connections; the settings page reports when the bridge needs an update.

Only one browser profile can hold the connection. Background connections wait for the current owner to disconnect, including after a browser restart. **Reconnect** saves the address and token currently in the form and takes over the connection. Other edits still require **Save**. Page-sharing and approval settings continue to apply; pending approvals can use browser notifications when the sidebar is closed. Disabling background connection prevents later background recovery and preserves a healthy connection already established by the user.

## Composer controls: permission, model, commands, and skills

The composer carries the same controls the Web GUI exposes, backed by Host
methods the bridge owns:

- **Permission preset** (left chip): the deployment's preset table
  (`read-only`, `workspace-write`, `danger-full-access`, plus `auto` when the
  experimental Auto integration is mounted) with the Session's current value.
  Selecting a preset runs the Host's own `/permission <preset>` command, so the
  `permission/preset` selection and both knob events land in the Session log
  exactly as a Web GUI selection would. `Full access` and `Auto review` ask for
  an explicit confirmation first; a derived `custom` state is shown but never
  selectable, and the menu footnotes the default for future chats. Before the
  first message creates the chat, the choice is remembered and applied at
  materialization, before that first prompt is admitted.
- **Model and reasoning effort** (right chip): the Session's model directory
  grouped by provider, plus the reasoning efforts the selected model declares
  (`Default` included). A selection only shapes the **next** assembled turn, so
  the chip stays usable while a turn is running. When the directory cannot be
  read, the row says why and offers a retry instead of going silently grey; a
  missed `turn/end` is repaired from the Host's `running` flag the next time the
  panel becomes visible.
- **`/` menu**: typing `/` in an empty line opens the Host command directory
  (`/compact`, `/permission`, `/plan`, `/goal`, `/feedback`, `/export`, …) and
  the Session's user-invocable skills, including skills marked
  `modelInvocable: false` (badged `User only`) that exist precisely for explicit
  invocation. `↑`/`↓` move, `Enter`/`Tab` accept, `Esc` closes; picking a row
  inserts its exact text so its input stays editable. On submit the panel
  arbitrates exactly like the Host adapter: a command name runs through
  `commands.execute` (its output never becomes a model message), a skill name is
  sent as a literal prompt so the Host injects its instructions, and an
  unrecognized `/…` line is **refused** with the draft preserved — start the
  line with a space to send it as ordinary text. Commands take no attachments
  here, and neither is a provisional chat's directory browsable: it answers
  empty until the first message creates the real Session.

## Page reading and control

- **Text snapshots**: title, URL, main text, numbered elements, and forms are budgeted at 32k chars by default (plugin-configurable, negotiated to the extension via `hello.ok`). Screenshots provide an additional image view after approval.
- **Page text is untrusted input**: snapshots and targeted text reads are enclosed in a fresh nonce-bound trust marker and explicitly tell the model never to treat page-authored commands as instructions. This is defense in depth; extension-side action approval is the enforcement boundary.
- **Stable numbering**: element numbers persist across snapshots (WeakMap + `data-dsh-el`), so the model can say "click 7"; a large page change is reported as `indices reset; use these indices`.
- **Delta mode**: `browser_snapshot({delta:true})` returns only changed content and controls, plus the refs of removed elements, saving tokens. With automatic page sharing, page actions taken after a snapshot can also return the changes they caused.
- **Privacy**: text snapshots render passwords, credit-card values, one-time codes (`otp`, `autocomplete="one-time-code"`), tokens, API and access keys, bearer credentials, and auth codes as `••••`; accessible names never use a sensitive field's current value. Screenshots capture visible pixels without masking. Developer-tools access requires separate consent.
- **Tab affinity**: prompt submission binds the active tab before the model starts working; a direct browser-tool call also performs the initial bind when needed. A manual tab/window switch pauses later tools and asks whether the assistant should stay on the original page or follow the current one; that prompt also offers "jump back to the assistant page", which moves the user's own tab to the page the assistant is bound to. Staying permits explicit background operation without changing the user's visible tab; following resets page-reference state. A closed controlled tab fails closed until the user selects the current page, and a switch withdraws any open action approval. Turning off **Ask when switching tabs** keeps the assistant on its original page.
- **Keep browser in background**: off by default. When enabled in Settings, tabs and windows the model opens stay in the background, and `browser_tabs { action: "follow", activate: true }` follows without activating the tab. Approval prompts describe the background behavior. Screenshots still need an active tab in a focused window, so they fail with an explanation instead of taking focus. The manual return-to-page action still brings the page forward.
- **Proportional approval**: the default `auto` mode lets the model read the controlled tab without an extra prompt; `ask` restores per-read confirmation and `off` blocks reads. In `ask` mode, the read dialog can allow one read or persistently switch back to `auto`, which remains reversible in Settings. State-changing tools still fail closed and show their exact origin plus a redacted action summary. The user may deny, allow once, or trust one origin for the current side-panel session; temporary trust clears when the last panel closes or the service worker restarts. Permanent trust is managed explicitly in Settings. If the panel is closed, an approval remains pending for up to 60 seconds and, when enabled, a system notification opens the panel for review. The panel restores the requesting session before showing a session-scoped approval. Caller cancellation or bridge timeout withdraws any open approval before an action can run.
- **Unrestricted control is explicit**: **Allow unrestricted browser control** becomes active only after the setting is saved successfully, then lets page reads, page actions, and tab list/follow/close operations run without confirmation. Calls capture their access mode when received, so enabling unrestricted control never retroactively elevates an existing restricted call. Disabling it takes effect immediately, cancels calls that have not dispatched an action, waits for already-dispatched browser operations to settle, and only then saves the restrictive setting. A rapid re-enable remains restricted until that revocation finishes, and concurrent saves persist in request order. Protected-page DOM content remains inaccessible.
- **Conversation continuity**: reopening the panel resumes the conversation associated with the current tab and page path by default. Other pages, and conversations that are missing, archived, or unreadable, start a new conversation. This can be disabled with **Resume this page's conversation** in Settings.

## Developer tools (opt-in, high privilege)

The developer-tools group drives the controlled tab through the Chrome debugger protocol (`chrome.debugger`), so it can inspect and edit page elements and CSS, run JavaScript in the page's own context, and capture network traffic — including response bodies, which page-level interception cannot read reliably.

- **Off by default**. Enable **Allow developer tools** in Settings on Chrome or Edge to expose this group, native input, system paste and file uploads. Unrestricted browser control and origin trust cannot enable them.
- Saving changes updates the current connection without attaching the debugger; each call attaches only the domains it needs and detaches afterward, unless network capture is running. Turning the setting off cancels developer-tool calls and detaches the debugger. The model can still analyze prior text results while page sharing remains enabled. It no longer sees the disabled tools or their call arguments. Turning off both permissions also hides those results from the model. Your saved transcript stays intact.
- **One debugger per tab**: Chrome and Edge refuse a second debugger, so the browser's own DevTools cannot stay open on the same tab while capture is attached. The tool result explains this and tells you to close DevTools on that tab.
- **Data handling**: capture is in memory only, bounded to 200 requests and 500 console entries, and resets on attach and on every top-level navigation. `Authorization`, `Cookie`, `Set-Cookie`, and similar header values are shown as `[redacted]` unless a call explicitly opts in, and bodies of authentication-shaped URLs are redacted by default.
- **Platform**: Chrome and Edge. The Firefox build does not request the `debugger` permission, so the host never registers the group there.

## Feishu tools (opt-in)

**Allow Feishu tools** is off by default. While it is off, the extension does not advertise `browser_feishu`, the host does not register it, and a leftover call is refused. Saving the switch updates the advertised capabilities over the current connection, so the host registers or removes that tool. Ordinary page tools still work on a Feishu page without this switch. `action=read` and `action=write` use the document as Markdown. `action=read_table`, `set_cell`, `insert_row`, `insert_column`, `delete_row`, and `delete_column` use a table.

## Permissions

Chrome and Edge use `sidePanel`; Firefox uses `sidebar_action`. All builds request `storage` (settings and page conversation history), `notifications` (optional approval reminders), `tabs` + `activeTab` + `scripting` (observe tab changes and instrument the controlled tab), `webNavigation` (bind operations to frame documents), `alarms` (background keepalive), `nativeMessaging` + `contextMenus` (start and stop the local DSH service from the toolbar menu on Windows; see [Native service controls](../../native-host/README.md)), and `<all_urls>` host access. Content scripts run on HTTP(S) pages. The Chrome/Edge build additionally requests `debugger` for trusted input and developer tools, plus `clipboardWrite` and `offscreen` for clipboard operations. Firefox's AMO manifest declares the browsing activity, website content/activity, and personal communications sent to the configured dsh/model service. The extension can activate a tab through an explicit return-to-page action or `browser_tabs { action: "follow", tabId, activate: true }`; manual tab switches require a control-handoff decision by default.

## Known limitations

- Only one extension connection at a time. Background connection is opt-in and only claims an idle bridge. An explicit reconnect can take over; the replaced profile persists its yielded state across restarts.
- Developer tools require Chrome/Edge 125+, the enabled developer tools setting, and an available debugger connection. The browser shows its debugging banner while the connection remains attached, including during network capture.
- Tab affinity is global to that extension connection rather than per chat session.
- Accessible cross-origin iframes are snapshotted and operated with stable `(frame, index)` addresses. Restricted or short-lived frames are reported as unavailable without failing the whole page snapshot.
- No automatic token rotation.
- Synthetic `browser_press` events do not trigger browser-native default actions such as Tab focus movement, arrow-key scrolling, or Enter activation. The Chrome/Edge trusted input channel supports these actions; Firefox uses synthetic input. As an exception, synthetic Enter on a form input dispatches one `submit` event unless the page cancels the keydown.
