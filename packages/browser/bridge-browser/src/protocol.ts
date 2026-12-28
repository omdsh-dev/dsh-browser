/**
 * Wire contract between the dsh bridge plugin and the browser extension.
 *
 * Zero-dependency module (pure types, constants, and a parser): both the
 * plugin (node) and the Chrome extension (browser bundle) import this file, so
 * the frame shapes can never drift between the two halves.
 *
 * Frames are one JSON object per WebSocket message, discriminated by `t`.
 * Correlation ids (`id`) are minted by the requestor and echoed by the
 * responder; they are opaque strings, never parsed.
 *
 * @module
 */

/** WebSocket pathname the bridge plugin registers on the host webserver. */
export const BRIDGE_PATH = '/ext/bridge'

/** Zero-config discovery endpoint: returns `{ wsUrl }` for the extension. */
export const BRIDGE_CONFIG_PATH = '/ext/bridge-config'
/** 后台连接使用独立入口，旧版服务不会接受并抢占连接。 */
export const BRIDGE_IDLE_PATH = '/ext/bridge/idle'

/**
 * Fixed loopback ports the plugin's discovery beacon tries, in order.
 *
 * DSH Desktop launches its host with `--port 0`, so every launch lands on a
 * different OS-assigned port and no fixed list of real ports can find it. The
 * beacon binds the first free port of this range and answers
 * {@link BRIDGE_CONFIG_PATH} with the real bridge URL, which turns discovery
 * into a handful of bounded probes. 43189 is the port older deployment notes
 * already recommended pinning by hand.
 */
export const BEACON_PORTS = [43189, 43190, 43191, 43192, 43193, 43194, 43195, 43196, 43197, 43198] as const

/**
 * Ports a local dsh may serve on without the beacon: the CLI default and the
 * ports operators historically picked. Probed after any remembered URL.
 */
export const LEGACY_BRIDGE_PORTS = [3080, 3081, 3090, 14389] as const

/** Internal RPC used after an explicit tab handoff to seed the Agent's next step. */
export const BRIDGE_INJECT_BROWSER_SNAPSHOT_METHOD = 'bridge.injectBrowserSnapshot'

/** Internal RPC used by the panel to permanently delete one session's durable storage. */
export const BRIDGE_SESSION_PURGE_METHOD = 'bridge.session.purge'

/** Local Web route the DSH composer uses to list pages the connected extension can read. */
export const BRIDGE_BROWSER_PAGES_PATH = '/ext/browser-pages'

/** Local Web route the DSH composer uses to read one page the user named with `@`. */
export const BRIDGE_BROWSER_READ_PATH = '/ext/browser-read'

/** Seconds a fresh socket may take to present `hello` before it is closed. */
export const HELLO_TIMEOUT_MS = 5_000

/** Server-side ping cadence; the client answers `pong` to prove liveness. */
export const PING_INTERVAL_MS = 20_000

/** Default rendered-snapshot character budget. */
export const DEFAULT_SNAPSHOT_MAX_CHARS = 32_000

/** Smallest snapshot budget that can carry both trust boundaries and page text. */
export const MIN_SNAPSHOT_MAX_CHARS = 500

/** Error codes a tool call may settle with. Open set: consumers must tolerate unknown codes. */
export type ToolErrorCode =
  | 'no-active-tab'
  | 'content-unavailable'
  | 'action-failed'
  | 'timeout'
  | 'bridge-closed'
  | 'bad-args'
  | 'internal'
  /** The platform has no trustworthy input channel (no `chrome.debugger`). */
  | 'input-unavailable'

/** One tool-call failure: stable machine code plus human text for the model. */
export interface ToolError {
  code: ToolErrorCode
  message: string
}

/** Result sent for a pending host interaction such as ask_user_question. */
export type RespondResult =
  | { ok: true; value?: unknown }
  | { ok: false; error: { code: string; message: string; details: Record<string, unknown> } }

/**
 * Developer-tools capability the extension advertises when it can drive a
 * debugger session (Chrome only: `chrome.debugger`). Absent for platforms and
 * builds without it, which keeps the devtools tools unregistered there.
 */
export interface DevToolsCaps {
  /** Wire version of the devtools tool group. */
  version: typeof DEVTOOLS_CAPS_VERSION
}

/** Capabilities negotiated in `hello`/`hello.ok`. The extension performs its own actions; these bounds shape page snapshots. */
export interface BridgeCaps {
  /** The extension renders page state as text only (no screenshots). */
  textOnly: true
  /** Upper bound on one rendered snapshot's characters (plugin config, minimum 500). */
  snapshotMaxChars: number
  /** Upper bound on interactive inventory items per snapshot (plugin config). */
  maxInteractiveItems: number
  /** Present only when the connected extension supports the developer-tools group. */
  devTools?: DevToolsCaps
  /** Present only when the connected extension has turned Feishu tools on. */
  feishu?: FeishuCaps
  /** Effective page sharing. Older clients omit this field. */
  pageContent?: boolean
}

/**
 * Feishu tool capability the extension advertises when the user turns the
 * Feishu switch on. Absent while that switch is off, which keeps the group
 * unregistered.
 */
export interface FeishuCaps {
  /** Wire version of the Feishu tool group. */
  version: typeof FEISHU_CAPS_VERSION
}

/** Version of the developer-tools tool group this plugin speaks. */
export const DEVTOOLS_CAPS_VERSION = 1

/** Version of the Feishu tool group this plugin speaks. */
export const FEISHU_CAPS_VERSION = 1

/**
 * The Feishu group's wire action names (tool name == action name).
 * Registered only while the connected extension advertises `caps.feishu`.
 */
export const FEISHU_TOOL_NAMES = [
  'browser_feishu',
] as const

/** Earlier names for the same Feishu group. They stay gated if a leftover call arrives. */
const FEISHU_TOOL_ALIASES = [
  'browser_feishu',
  'browser_feishu_markdown',
  'browser_feishu_table',
] as const

/**
 * Developer-tools wire operations. The model uses one tool for all network actions.
 * Registered only while the connected extension advertises `caps.devTools`.
 */
export const DEVTOOLS_TOOL_NAMES = [
  'browser_devtools_elements',
  'browser_devtools_set_element_style',
  'browser_devtools_set_element_attribute',
  'browser_console_eval',
  'browser_console_logs',
  'browser_devtools_network',
  'browser_devtools_list_requests',
  'browser_devtools_get_request',
  'browser_devtools_request_body',
] as const

/** Frames sent by the extension to the bridge plugin. */
export type ClientFrame =
  /** First frame, within HELLO_TIMEOUT_MS of socket open. */
  | { t: 'hello'; token: string; caps: BridgeCaps }
  | { t: 'caps.update'; caps: BridgeCaps }
  /** Unary call projected by the active dsh Host adapter. */
  | { t: 'rpc'; id: string; method: string; payload: unknown }
  /** Answer or cancel a pending Host interaction waterfall. */
  | { t: 'respond'; id: string; rpcId: string; result: RespondResult }
  /** Result of a previously dispatched tool call. */
  | { t: 'tool.result'; id: string; ok: true; result: unknown }
  | { t: 'tool.result'; id: string; ok: false; error: ToolError }
  /** Liveness reply. */
  | { t: 'pong' }
  /** Answer to a composer request for readable browser pages. */
  | { t: 'browser.pages.result'; id: string; ok: true; tabs: unknown }
  | { t: 'browser.pages.result'; id: string; ok: false; error: { code: string; message: string } }
  /** Answer to a composer request to read one named browser page. */
  | { t: 'browser.read.result'; id: string; ok: true }
  | { t: 'browser.read.result'; id: string; ok: false; error: { code: string; message: string } }

/** Frames sent by the bridge plugin to the extension. */
export type ServerFrame =
  /** Accepted after a valid `hello`. */
  | { t: 'hello.ok'; caps: BridgeCaps }
  /** Reply to an `rpc` frame; `result` is the bridge's stable ServerResponse envelope. */
  | { t: 'rpc.result'; id: string; ok: true; result: unknown }
  | { t: 'rpc.result'; id: string; ok: false; error: { code: string; message: string } }
  /** Receipt for a `respond` frame (normally `{ accepted: boolean }`). */
  | { t: 'respond.result'; id: string; ok: true; result: unknown }
  | { t: 'respond.result'; id: string; ok: false; error: { code: string; message: string } }
  /** One bridge-owned event envelope projected from Remote streams and waterfalls. */
  | { t: 'event'; frame: { rpcId: string; method: string; payload: unknown } }
  /** A model-requested browser action to execute in the user-controlled tab. */
  | { t: 'tool.call'; id: string; name: string; args: Record<string, unknown>; expiresAt: number; sessionId?: string }
  /** Withdraw a tool call that timed out or whose caller was cancelled. */
  | { t: 'tool.cancel'; id: string }
  /** Liveness probe. */
  | { t: 'ping' }
  /** Ask the connected extension which pages the composer `@` menu may offer. */
  | { t: 'browser.pages'; id: string }
  /** Ask the connected extension to read one page the user named in the composer. */
  | { t: 'browser.read'; id: string; sessionId: string; tabId: number }
  /** Fatal connection error; the client should re-authenticate. */
  | { t: 'error'; code: string; message: string }

/** Any frame on the wire. */
export type BridgeFrame = ClientFrame | ServerFrame

/**
 * Type guard: is this frame one the SERVER may send? Client-only shapes
 * (hello/tool.result/pong) narrow out, so server-side consumers never
 * dispatch on their own request vocabulary.
 * @param frame - parsed frame.
 * @returns true for server-sendable frames.
 */
export function isServerFrame(frame: BridgeFrame): frame is ServerFrame {
  return frame.t === 'hello.ok'
    || frame.t === 'rpc.result'
    || frame.t === 'respond.result'
    || frame.t === 'event'
    || frame.t === 'tool.call'
    || frame.t === 'tool.cancel'
    || frame.t === 'ping'
    || frame.t === 'error'
    || frame.t === 'browser.pages'
    || frame.t === 'browser.read'
}

/**
 * Parse one WebSocket message into a frame.
 * @param text - raw message text.
 * @returns the frame, or `undefined` when the message is not a valid frame.
 */
export function parseBridgeFrame(text: string): BridgeFrame | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const frame = value as Record<string, unknown>
  if (typeof frame.t !== 'string') return undefined
  switch (frame.t) {
    case 'caps.update':
      return isCaps(frame.caps) ? { t: 'caps.update', caps: frame.caps } : undefined
    case 'hello':
      return typeof frame.token === 'string'
        && isCaps(frame.caps)
        ? { t: 'hello', token: frame.token, caps: frame.caps }
        : undefined
    case 'rpc':
      return typeof frame.id === 'string' && typeof frame.method === 'string'
        ? { t: 'rpc', id: frame.id, method: frame.method, payload: frame.payload }
        : undefined
    case 'respond':
      return typeof frame.id === 'string' && typeof frame.rpcId === 'string' && isRespondResult(frame.result)
        ? { t: 'respond', id: frame.id, rpcId: frame.rpcId, result: frame.result }
        : undefined
    case 'tool.result':
      if (typeof frame.id !== 'string') return undefined
      if (frame.ok === true && 'result' in frame) {
        return { t: 'tool.result', id: frame.id, ok: true, result: frame.result }
      }
      return isToolError(frame.error)
        ? { t: 'tool.result', id: frame.id, ok: false, error: frame.error }
        : undefined
    case 'pong':
      return { t: 'pong' }
    case 'browser.pages':
      return typeof frame.id === 'string' && frame.id !== ''
        ? { t: 'browser.pages', id: frame.id }
        : undefined
    case 'browser.read':
      return typeof frame.id === 'string' && frame.id !== ''
        && typeof frame.sessionId === 'string' && frame.sessionId.trim() !== ''
        && typeof frame.tabId === 'number' && Number.isSafeInteger(frame.tabId) && frame.tabId >= 0
        ? { t: 'browser.read', id: frame.id, sessionId: frame.sessionId, tabId: frame.tabId }
        : undefined
    case 'browser.pages.result':
      if (typeof frame.id !== 'string') return undefined
      if (frame.ok === true && 'tabs' in frame) {
        return { t: 'browser.pages.result', id: frame.id, ok: true, tabs: frame.tabs }
      }
      return isWireError(frame.error)
        ? { t: 'browser.pages.result', id: frame.id, ok: false, error: frame.error }
        : undefined
    case 'browser.read.result':
      if (typeof frame.id !== 'string') return undefined
      if (frame.ok === true) return { t: 'browser.read.result', id: frame.id, ok: true }
      return isWireError(frame.error)
        ? { t: 'browser.read.result', id: frame.id, ok: false, error: frame.error }
        : undefined
    case 'hello.ok':
      return isCaps(frame.caps)
        ? { t: 'hello.ok', caps: frame.caps }
        : undefined
    case 'rpc.result':
      if (typeof frame.id !== 'string') return undefined
      if (frame.ok === true && 'result' in frame) {
        return { t: 'rpc.result', id: frame.id, ok: true, result: frame.result }
      }
      return typeof frame.error === 'object' && frame.error !== null
        ? { t: 'rpc.result', id: frame.id, ok: false, error: frame.error as { code: string; message: string } }
        : undefined
    case 'respond.result':
      if (typeof frame.id !== 'string') return undefined
      if (frame.ok === true && 'result' in frame) {
        return { t: 'respond.result', id: frame.id, ok: true, result: frame.result }
      }
      return isWireError(frame.error)
        ? { t: 'respond.result', id: frame.id, ok: false, error: frame.error }
        : undefined
    case 'event':
      return typeof frame.frame === 'object' && frame.frame !== null
        ? { t: 'event', frame: frame.frame as ServerFrame extends { t: 'event' } ? ServerFrame['frame'] : never }
        : undefined
    case 'tool.call':
      if (frame.sessionId !== undefined
        && (typeof frame.sessionId !== 'string' || frame.sessionId.trim() === '')) return undefined
      return typeof frame.id === 'string' && typeof frame.name === 'string'
        && typeof frame.args === 'object' && frame.args !== null && !Array.isArray(frame.args)
        && typeof frame.expiresAt === 'number' && Number.isFinite(frame.expiresAt) && frame.expiresAt > 0
        ? {
            t: 'tool.call',
            id: frame.id,
            name: frame.name,
            args: frame.args as Record<string, unknown>,
            expiresAt: frame.expiresAt,
            ...(typeof frame.sessionId === 'string' ? { sessionId: frame.sessionId } : {}),
          }
        : undefined
    case 'tool.cancel':
      return typeof frame.id === 'string' ? { t: 'tool.cancel', id: frame.id } : undefined
    case 'ping':
      return { t: 'ping' }
    case 'error':
      return typeof frame.code === 'string' && typeof frame.message === 'string'
        ? { t: 'error', code: frame.code, message: frame.message }
        : undefined
    default:
      return undefined
  }
}

function isCaps(value: unknown): value is BridgeCaps {
  if (typeof value !== 'object' || value === null) return false
  const caps = value as Record<string, unknown>
  return caps.textOnly === true
    && typeof caps.snapshotMaxChars === 'number'
    && Number.isInteger(caps.snapshotMaxChars)
    && caps.snapshotMaxChars >= MIN_SNAPSHOT_MAX_CHARS
    && typeof caps.maxInteractiveItems === 'number' && caps.maxInteractiveItems > 0
    // Optional: an older extension omits it and simply gets no devtools tools.
    && (caps.pageContent === undefined || typeof caps.pageContent === 'boolean')
    && (caps.devTools === undefined || isDevToolsCaps(caps.devTools))
    && (caps.feishu === undefined || isFeishuCaps(caps.feishu))
}

/** Validate the optional developer-tools capability; unknown versions are unusable. */
export function isDevToolsCaps(value: unknown): value is DevToolsCaps {
  return typeof value === 'object' && value !== null
    && (value as Record<string, unknown>).version === DEVTOOLS_CAPS_VERSION
}

/** Validate the optional Feishu capability; unknown versions are unusable. */
export function isFeishuCaps(value: unknown): value is FeishuCaps {
  return typeof value === 'object' && value !== null
    && (value as Record<string, unknown>).version === FEISHU_CAPS_VERSION
}

/** Whether a wire name belongs to the opt-in Feishu tool group. */
export function isFeishuToolName(name: string): boolean {
  return (FEISHU_TOOL_ALIASES as readonly string[]).includes(name)
}

function isToolError(value: unknown): value is ToolError {
  return typeof value === 'object' && value !== null
    && typeof (value as Record<string, unknown>).code === 'string'
    && typeof (value as Record<string, unknown>).message === 'string'
}

function isWireError(value: unknown): value is { code: string; message: string } {
  return typeof value === 'object' && value !== null
    && typeof (value as Record<string, unknown>).code === 'string'
    && typeof (value as Record<string, unknown>).message === 'string'
}

export function isRespondResult(value: unknown): value is RespondResult {
  if (typeof value !== 'object' || value === null) return false
  const result = value as Record<string, unknown>
  if (result.ok === true) return result.error === undefined
  return result.ok === false && isRespondError(result.error)
}

function isRespondError(value: unknown): value is Extract<RespondResult, { ok: false }>['error'] {
  return isWireError(value)
    && typeof (value as Record<string, unknown>).details === 'object'
    && (value as Record<string, unknown>).details !== null
    && !Array.isArray((value as Record<string, unknown>).details)
}

/**
 * Answer of the discovery endpoint ({@link BRIDGE_CONFIG_PATH}), served by the
 * host route and by the fixed-port beacon.
 *
 * `pid` and `startedAt` are optional instance metadata: the extension's
 * instance picker shows them, and an older plugin simply omits them.
 */
export interface BridgeConfigPayload {
  /** Bridge WebSocket URL the extension should open. */
  wsUrl: string
  /** 支持原子的空闲连接申请。 */
  idleClaim?: true
  /**
   * Host web origin for HTTP clients (MCP `POST /ext/mcp`). Present when the
   * beacon answers: `wsUrl` then points at the beacon itself so Chrome
   * extension Origins bypass the host fence, while MCP still dials the host.
   */
  httpOrigin?: string
  /** Set when a fixed-port discovery beacon (not the host route) answered. */
  beacon?: true
  /** Host process id, for telling several local instances apart. */
  pid?: number
  /** Host start time as an ISO 8601 string. */
  startedAt?: string
}

/** Instance metadata the discovery endpoints advertise. */
export interface BridgeInstanceInfo {
  pid?: number
  startedAt?: string
}

/**
 * Build a discovery answer naming the instance's bridge URL.
 * @param bridgePort - port serving the bridge WebSocket.
 * @param info - optional instance metadata.
 * @param beacon - mark the answer as coming from a beacon.
 * @param hostOrigin - real host webserver origin; when set with `beacon` and
 *   loopback, also publishes {@link BridgeConfigPayload.httpOrigin} for MCP.
 * @returns the payload to serialize.
 */
export function bridgeConfigPayload(
  bridgePort: number,
  info: BridgeInstanceInfo = {},
  beacon = false,
  hostOrigin?: string,
): BridgeConfigPayload {
  const httpOrigin = beacon ? loopbackHttpOrigin(hostOrigin) : undefined
  return {
    wsUrl: `ws://127.0.0.1:${String(bridgePort)}${BRIDGE_PATH}`,
    idleClaim: true,
    ...(httpOrigin === undefined ? {} : { httpOrigin }),
    ...(beacon ? { beacon: true as const } : {}),
    ...(info.pid === undefined ? {} : { pid: info.pid }),
    ...(info.startedAt === undefined ? {} : { startedAt: info.startedAt }),
  }
}

/**
 * Whether a URL names the local bridge: `ws:` on a loopback host with the
 * bridge path. Discovered answers must satisfy this, so a stray local service
 * that happens to answer the path cannot send the extension off-machine.
 */
export function isLoopbackBridgeUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'ws:') return false
  return isLoopbackHostname(parsed.hostname) && parsed.pathname === BRIDGE_PATH
}

/**
 * Whether a URL hostname names this machine's loopback interface.
 * @param hostname - `URL.hostname`; IPv6 literals arrive bracketed.
 */
export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === '127.0.0.1'
    || host === 'localhost'
    || host === '[::1]'
    || host === '::1'
}

/**
 * Normalize a plain-HTTP loopback origin.
 * @param value - candidate origin.
 * @returns the origin, or undefined when it is not an HTTP loopback origin.
 */
export function loopbackHttpOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) return undefined
  const url = new URL(value)
  if (url.protocol !== 'http:' || !isLoopbackHostname(url.hostname)) return undefined
  if (url.pathname !== '/' || url.username !== '' || url.password !== '') return undefined
  return url.origin
}

/**
 * Parse a discovery answer. Unknown fields are ignored and instance metadata
 * is only kept when well formed; an answer that does not name the local bridge
 * is rejected outright.
 * @param value - parsed JSON body of the discovery response.
 * @returns the normalized payload, or `undefined` when it is not usable.
 */
export function parseBridgeConfigPayload(value: unknown): BridgeConfigPayload | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const body = value as Record<string, unknown>
  if (typeof body.wsUrl !== 'string' || !isLoopbackBridgeUrl(body.wsUrl)) return undefined
  const httpOrigin = loopbackHttpOrigin(body.httpOrigin)
  return {
    wsUrl: body.wsUrl,
    ...(body.idleClaim === true ? { idleClaim: true as const } : {}),
    ...(httpOrigin === undefined ? {} : { httpOrigin }),
    ...(body.beacon === true ? { beacon: true as const } : {}),
    ...(typeof body.pid === 'number' && Number.isInteger(body.pid) && body.pid > 0 ? { pid: body.pid } : {}),
    ...(typeof body.startedAt === 'string' && body.startedAt !== '' ? { startedAt: body.startedAt } : {}),
  }
}
