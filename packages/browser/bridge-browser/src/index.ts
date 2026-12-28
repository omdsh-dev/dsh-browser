/**
 * `@yuxianglin/dsh-bridge-browser`: token-authenticated WebSocket bridge for
 * the browser extension plus the text-only `browser_*` tool set.
 *
 * The bridge serves `/ext/bridge` on its loopback discovery server, with
 * its own bearer-token
 * authentication (first frame `hello` within HELLO_TIMEOUT_MS). Extension
 * calls, Session streams, and Host waterfalls use dsh's Typert Gateway
 * and Connection services.
 * Tools execute by dispatching
 * `tool.call` frames to the connected extension, which performs the action in
 * the tab explicitly controlled by the user.
 *
 * Opt-in by design: nothing is registered unless this plugin appears in the
 * composition. No dsh core code is touched.
 *
 * @module @yuxianglin/dsh-bridge-browser
 */

import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-attachment'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-experimental-worktree'
import type { WebRoute, WebUpgradeRoute } from '@deepseek-ai/dsh-host-webserver'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { BridgeServer } from './server.ts'
import { BrowserGate } from './browser-gate.ts'
import { createMcpHandler, MCP_PATH } from './mcp-route.ts'
import { browserPrompt, installBrowserProjection } from './browser-projection.ts'
import { BrowserContextInjector } from './browser-context.ts'
import { createBrowserToolCall, registerBrowserTools, type BrowserToolBridge } from './tools.ts'
import { registerScreenshotTool } from './screenshot-tools.ts'
import { registerBrowserDevTools } from './devtools-tools.ts'
import { registerBrowserFeishuTools } from './feishu-tools.ts'
import {
  BEACON_PORTS,
  BRIDGE_BROWSER_PAGES_PATH,
  BRIDGE_BROWSER_READ_PATH,
  BRIDGE_CONFIG_PATH,
  BRIDGE_IDLE_PATH,
  BRIDGE_PATH,
  bridgeConfigPayload,
  DEFAULT_SNAPSHOT_MAX_CHARS,
  DEVTOOLS_CAPS_VERSION,
  MIN_SNAPSHOT_MAX_CHARS,
} from './protocol.ts'
import { isLoopbackBindAddress, startDiscoveryBeacon, type DiscoveryBeacon } from './discovery-beacon.ts'
import { isLoopbackAddress } from './server.ts'
import { withSessionDeferral } from './session-deferral.ts'
import { withSessionWorkspace } from './session-workspace.ts'
import { purgeSessionFiles, type SessionPurgeDeps } from './session-purge.ts'
import { resolveToken, verifyToken } from './token.ts'
import { BRIDGE_UPDATE_CHECK_PATH, checkForUpdate } from './update-check.ts'
import {
  createRemoteHostApi,
  type HostConnectionLike,
  type TypertGatewayLike,
} from './remote-host-api.ts'
import { isRecord, type BrowserHostApi } from './host-api.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'bridge-browser'

/** Services required by this plugin. */
export const inject = ['webServer', 'typertGateway', 'connection', 'tools', 'agents']

/** Default per-tool-call budget (ms). */
const DEFAULT_TOOL_TIMEOUT_MS = 90_000

/** Default cap on interactive inventory items per snapshot. */
const DEFAULT_MAX_INTERACTIVE_ITEMS = 60

/** Default cap on one developer-tools result's rendered characters. */
const DEFAULT_DEVTOOLS_MAX_CHARS = 24_000

/** Default directory backing the browser extension's session group. */
const DEFAULT_SESSION_WORKSPACE_PATH = dshHomePath('browser-sessions')

/** Durable session storage root written by the JSONL persistence plugin. */
const SESSIONS_ROOT = dshHomePath('sessions')

/** Default: sessions materialize only on the first message (open-and-close leaves no trace). */
const DEFAULT_DEFER_SESSION_CREATE = true

/** Default: advertise a fixed-port discovery beacon so a random host port stays discoverable. */
const DEFAULT_BEACON = true

/** Instance metadata the discovery endpoints advertise for the extension's picker. */
const INSTANCE_INFO = { pid: process.pid, startedAt: new Date().toISOString() }

/** Plugin config: deployment-varying tunables only; the wire contract stays fixed. */
export interface Config {
  /** Fixed bearer token. When absent, a token is generated on first boot and persisted under the dsh home (0600). */
  token?: string
  /** Per-tool-call timeout in ms. Defaults to 90000. */
  toolTimeoutMs?: number
  /** Upper bound on one snapshot's rendered characters. Defaults to 32000; minimum 500. */
  snapshotMaxChars?: number
  /** Upper bound on interactive inventory items per snapshot. Defaults to 60. */
  maxInteractiveItems?: number
  /** Upper bound on one developer-tools result's rendered characters. Defaults to 24000; minimum 500. */
  devToolsMaxChars?: number
  /** Dedicated workspace path for extension-created sessions. Empty disables grouping. */
  sessionWorkspacePath?: string
  /** Defer real session creation until the first prompt. Defaults to true. */
  deferSessionCreate?: boolean
  /**
   * Serve discovery and extension WebSocket upgrades on loopback. Defaults
   * to true; browser extensions require this endpoint on DSH 0.3 and 0.4.
   */
  beacon?: boolean
  /** Candidate beacon ports, tried in order. Defaults to {@link BEACON_PORTS}. */
  beaconPorts?: number[]
}

/** The shape after schemastery applies its defaults to every field. */
type ResolvedConfig = Required<Omit<Config, 'token'>> & Pick<Config, 'token'>

export const Config: z<Config, ResolvedConfig> = z.object({
  token: z.string(),
  toolTimeoutMs: z.number().step(1).min(1).default(DEFAULT_TOOL_TIMEOUT_MS),
  snapshotMaxChars: z.number().step(1).min(MIN_SNAPSHOT_MAX_CHARS).default(DEFAULT_SNAPSHOT_MAX_CHARS),
  maxInteractiveItems: z.number().step(1).min(1).default(DEFAULT_MAX_INTERACTIVE_ITEMS),
  devToolsMaxChars: z.number().step(1).min(MIN_SNAPSHOT_MAX_CHARS).default(DEFAULT_DEVTOOLS_MAX_CHARS),
  sessionWorkspacePath: z.string().default(DEFAULT_SESSION_WORKSPACE_PATH),
  deferSessionCreate: z.boolean().default(DEFAULT_DEFER_SESSION_CREATE),
  beacon: z.boolean().default(DEFAULT_BEACON),
  beaconPorts: z.array(z.number().step(1).min(1).max(65535)).default([...BEACON_PORTS]),
})

/**
 * Mount the bridge: resolve the token, register the upgrade route, the tool
 * set, and an optional system-prompt section, all effect-scoped for HMR.
 *
 * @param ctx - Cordis context.
 * @param resolved - Cordis 完成校验与默认值填充的配置。
 */
export async function apply(ctx: Context, resolved: ResolvedConfig): Promise<void> {
  if (resolved.beacon && resolved.beaconPorts.length === 0) {
    throw new Error('bridge-browser: beaconPorts must name at least one port when the beacon is enabled')
  }

  const gateway = ctx.get('typertGateway') as unknown as GatewayCandidate | undefined
  const connection = ctx.get('connection') as unknown as HostConnectionLike | undefined
  if (gateway === undefined || !hasRemoteWireStream(gateway)) {
    throw new Error('bridge-browser: dsh 0.3.0-rc.1 or later is required (Gateway wireStream unavailable)')
  }
  if (connection === undefined || typeof connection.createPeer !== 'function') {
    throw new Error('bridge-browser: dsh 0.3.0-rc.1 or later is required (connection.createPeer unavailable)')
  }
  const tokenRes = await resolveToken(resolved.token)
  await mountBridge(ctx, resolved, tokenRes, createRemoteHostApi(gateway, connection))
}

async function mountBridge(
  ctx: Context,
  resolved: ResolvedConfig,
  tokenRes: Awaited<ReturnType<typeof resolveToken>>,
  hostApi: BrowserHostApi,
): Promise<void> {
  // Workspace grouping wraps the gateway create; session deferral wraps the
  // result so materialization at first prompt still flows through grouping.
  const api = withSessionDeferral(
    withSessionWorkspace(
      hostApi,
      resolved.sessionWorkspacePath,
      message => { ctx.logger.warn(message) },
    ),
    resolved.deferSessionCreate,
    ctx.get('attachments')?.imageLimits,
  )
  const browserContext = new BrowserContextInjector(ctx.agents)
  // DSH 0.1.7+ replaced `agent/session-start` with `agent/created` as the
  // startup-driving extension point (agent registered with live session and
  // completed setup); bind there so deferred sessions still receive their
  // pending browser snapshot at materialization.
  ctx.on('agent/created', ({ agent }) => {
    browserContext.activate(agent)
  })

  const purgeSession = async (sessionId: string): Promise<void> => {
    const runningSessionIds = new Set<string>()
    try {
      const listed = await api.call({
        rpcId: randomUUID(),
        method: 'session.list',
        payload: {},
        signal: new AbortController().signal,
      })
      if (listed.ok && isRecord(listed.value) && Array.isArray(listed.value.items)) {
        for (const entry of listed.value.items) {
          if (isRecord(entry) && entry.running === true && typeof entry.sessionId === 'string') {
            runningSessionIds.add(entry.sessionId)
          }
        }
      }
    } catch {
      // Listing is advisory; the required exclusive persistence handle below
      // protects both active and idle sessions, including in other processes.
    }
    const deps: SessionPurgeDeps = {
      sessionsRoot: SESSIONS_ROOT,
      runningSessionIds,
      acquireOwnership: async (id) => {
        const persistence = ctx.get('sessionPersistence')
        if (persistence === undefined) {
          throw new Error('browser bridge: session persistence is required to safely purge a session')
        }
        return persistence.open(id as Parameters<typeof persistence.open>[0], 'write')
      },
      archiveSession: async (id) => {
        const workspace = await api.call({
          rpcId: randomUUID(), method: 'workspace.list', payload: {}, signal: new AbortController().signal,
        })
        if (!workspace.ok) throw new Error(workspace.error.message)
        if (!isRecord(workspace.value) || !Array.isArray(workspace.value.archivedSessionIds)) {
          throw new TypeError('workspace.list returned an invalid archive set')
        }
        const wasArchived = workspace.value.archivedSessionIds.includes(id)
        const archived = await api.call({
          rpcId: randomUUID(),
          method: 'workspace.archiveSession',
          payload: { sessionId: id },
          signal: new AbortController().signal,
        })
        if (!archived.ok) throw new Error(archived.error.message)
        if (wasArchived) return
        return async () => {
          const restored = await api.call({
            rpcId: randomUUID(), method: 'workspace.unarchiveSession', payload: { sessionId: id },
            signal: new AbortController().signal,
          })
          if (!restored.ok) throw new Error(restored.error.message)
        }
      },
      waitForArchiveCleanup: async (id) => {
        const worktrees = ctx.get('worktrees')
        if (worktrees === undefined) return
        const sessionId = id as Parameters<typeof worktrees.cleanupOf>[0]
        const pending = await worktrees.cleanupOf(sessionId, null)
        const cleanup = pending?.status === 'scheduled'
          ? await worktrees.cleanupOf(sessionId, pending.revision) : pending
        if (cleanup?.status === 'failed') throw new Error('worktree cleanup failed')
      },
    }
    await purgeSessionFiles(deps, sessionId)
  }

  let onExtensionLost = (): void => {}
  const server = new BridgeServer({
    token: tokenRes.token,
    api,
    toolTimeoutMs: resolved.toolTimeoutMs,
    caps: {
      textOnly: true,
      snapshotMaxChars: resolved.snapshotMaxChars,
      maxInteractiveItems: resolved.maxInteractiveItems,
      devTools: { version: DEVTOOLS_CAPS_VERSION },
    },
    injectBrowserSnapshot: (sessionId, snapshot, context) => {
      if (pageContent) browserContext.inject(sessionId, snapshot, context)
    },
    purgeSession,
    onCapsChange: caps => {
      // No active extension means no current consent to replay page data.
      syncBrowserTools(
        caps !== undefined && caps.pageContent !== false,
        server.devToolsSupported(),
        server.feishuSupported(),
      )
    },
    onConnectionLost: () => { onExtensionLost() },
  })
  const gate = new BrowserGate({
    requestTool: (name, args, signal, timeoutMs, sessionId) =>
      server.requestTool(name, args, signal, timeoutMs, sessionId),
    hasConnection: () => server.hasConnection(),
  }, { maxTimeoutMs: resolved.toolTimeoutMs })
  onExtensionLost = () => { gate.onExtensionDisconnected() }
  const toolBridge: BrowserToolBridge = gate

  // 异步 disposer：HMR/卸载时先等桥完全关闭（socket/泵/acceptor 静默）再继续。
  ctx.effect(() => () => server.close(), 'bridge-browser: bridge server')

  let pageContent = false
  let devTools = false
  let feishu = false
  let disposers = new Map<string, () => void>()
  const disposeTools = (): void => {
    for (const dispose of disposers.values()) dispose()
    disposers.clear()
  }
  const syncBrowserTools = (read: boolean, debug: boolean, feishuEnabled: boolean): void => {
    if (disposers.size && pageContent === read && devTools === debug && feishu === feishuEnabled) return
    disposeTools()
    pageContent = read
    devTools = debug
    feishu = feishuEnabled
    disposers = registerBrowserTools(ctx, toolBridge, {
      toolTimeoutMs: resolved.toolTimeoutMs,
      snapshotMaxChars: resolved.snapshotMaxChars,
      maxInteractiveItems: resolved.maxInteractiveItems,
      debuggerInput: debug,
      pageContent: read,
    })
    if (read) disposers.set('browser_screenshot', registerScreenshotTool(ctx, toolBridge, resolved))
    if (debug || feishuEnabled) {
      const call = createBrowserToolCall(toolBridge, resolved.toolTimeoutMs)
      if (debug) {
        for (const [name, dispose] of registerBrowserDevTools(ctx, call, resolved)) disposers.set(name, dispose)
      }
      if (feishuEnabled) {
        for (const [name, dispose] of registerBrowserFeishuTools(ctx, call, { toolTimeoutMs: resolved.toolTimeoutMs })) {
          disposers.set(name, dispose)
        }
      }
    }
  }
  ctx.effect(() => {
    syncBrowserTools(pageContent, devTools, feishu)
    return disposeTools
  }, 'bridge-browser: browser tools')

  const capabilities = () => ({ pageContent, devTools, feishu })
  installBrowserProjection(ctx, capabilities)
  const systemPrompt = ctx.get('systemPrompt')
  if (systemPrompt !== undefined) {
    ctx.effect(() => systemPrompt.section({
      name: 'tool:bridge-browser',
      order: 107,
      replacement: '',
      text: () => browserPrompt(capabilities()),
    }), 'bridge-browser: system prompt section')
  }

  // 完成工具和连接回调初始化后，再接受连接。
  const route: WebUpgradeRoute = {
    path: BRIDGE_PATH,
    handler: (req, socket, head) => { server.handleUpgrade(req, socket, head) },
  }
  ctx.effect(() => ctx.webServer.registerUpgrade(route), 'bridge-browser: /ext/bridge upgrade route')
  ctx.effect(() => ctx.webServer.registerUpgrade({
    path: BRIDGE_IDLE_PATH,
    handler: (req, socket, head) => { server.handleUpgrade(req, socket, head, true) },
  }), 'bridge-browser: /ext/bridge/idle upgrade route')
  const beacon = await mountDiscoveryBeacon(ctx, resolved, server)
  const configRoute: WebRoute = {
    kind: 'exact',
    path: BRIDGE_CONFIG_PATH,
    auth: 'anonymous',
    handler: (_req, res) => {
      const port = beacon?.port ?? ctx.webServer.port
      if (typeof port !== 'number' || port < 1) {
        res.writeHead(503)
        res.end()
        return
      }
      const body = JSON.stringify(bridgeConfigPayload(
        port,
        INSTANCE_INFO,
        beacon !== undefined,
        webServerOrigin(ctx),
      ))
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(body)
    },
  }
  ctx.effect(() => ctx.webServer.register(configRoute), 'bridge-browser: /ext/bridge-config route')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: MCP_PATH,
    auth: 'anonymous',
    handler: createMcpHandler({
      token: tokenRes.token,
      gate,
      toolTimeoutMs: resolved.toolTimeoutMs,
      verifyToken,
      isLoopback: isLoopbackAddress,
    }),
  } satisfies WebRoute), 'bridge-browser: /ext/mcp')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: BRIDGE_UPDATE_CHECK_PATH,
    auth: 'anonymous',
    handler: (req, res) => {
      if (req.method !== 'GET') {
        res.writeHead(405)
        res.end()
        return
      }
      if (!isSameOriginLoopbackRequest(req)) {
        res.writeHead(403)
        res.end()
        return
      }
      void checkForUpdate().then((result) => {
        if (res.writableEnded || res.destroyed) return
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify(result))
      }, () => {
        if (res.writableEnded || res.destroyed) return
        res.writeHead(500)
        res.end()
      })
    },
  }), 'bridge-browser: /ext/bridge-update-check route')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: BRIDGE_BROWSER_PAGES_PATH,
    auth: 'anonymous',
    handler: (req, res) => {
      if (!isSameOriginLoopbackRequest(req)) {
        res.writeHead(403)
        res.end()
        return
      }
      if (!server.hasConnection()) {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ connected: false, tabs: [] }))
        return
      }
      const signal = clientDisconnectSignal(res)
      void server.requestBrowserPages(signal).then(
        (tabs) => {
          if (res.writableEnded || signal.aborted) return
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ connected: true, tabs: Array.isArray(tabs) ? tabs : [] }))
        },
        () => {
          if (res.writableEnded || signal.aborted) return
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ connected: server.hasConnection(), tabs: [] }))
        },
      )
    },
  }), 'bridge-browser: /ext/browser-pages route')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: BRIDGE_BROWSER_READ_PATH,
    auth: 'anonymous',
    handler: (req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(405)
        res.end()
        return
      }
      if (!isSameOriginLoopbackRequest(req)) {
        res.writeHead(403)
        res.end()
        return
      }
      const contentType = String(req.headers['content-type'] ?? '').toLowerCase()
      if (!contentType.startsWith('application/json')) {
        res.writeHead(415, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: 'application/json is required' }))
        return
      }
      const signal = clientDisconnectSignal(res)
      void readJsonBody(req).then(async (body) => {
        if (res.writableEnded || signal.aborted) return
        const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
        const tabId = typeof body?.tabId === 'number' ? body.tabId : Number.NaN
        if (sessionId === '' || !Number.isSafeInteger(tabId) || tabId < 0) {
          res.writeHead(400, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: 'sessionId and tabId are required' }))
          return
        }
        try {
          await server.requestBrowserRead(sessionId, tabId, signal)
          if (res.writableEnded || signal.aborted) return
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ ok: true }))
        } catch (error: unknown) {
          if (res.writableEnded || signal.aborted) return
          res.writeHead(409, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }))
        }
      }, () => {
        if (res.writableEnded || signal.aborted) return
        res.writeHead(400)
        res.end()
      })
    },
  }), 'bridge-browser: /ext/browser-read route')

  ctx.logger.info(
    tokenRes.generated
      ? `browser bridge: new token generated and persisted at ${tokenRes.file} (chmod 0600); connect the extension and paste it in its settings`
      : `browser bridge: using token from ${tokenRes.file}`,
  )
  ctx.logger.info(`browser bridge: listening on ${BRIDGE_PATH}`)
}

/**
 * Serve discovery and extension upgrades on a dedicated loopback port.
 *
 * The effect owns the beacon's lifetime: HMR and unload close it, so a reloaded
 * plugin never leaks a listening socket. Binding failures reject activation.
 * @param ctx - Cordis context owning the effect.
 * @param resolved - validated plugin configuration.
 * @param server - authenticated bridge transport.
 */
async function mountDiscoveryBeacon(
  ctx: Context,
  resolved: ResolvedConfig,
  server: BridgeServer,
): Promise<DiscoveryBeacon | undefined> {
  if (!resolved.beacon) {
    ctx.logger.info('browser bridge: discovery beacon disabled by configuration')
    return
  }
  if (!isLoopbackBindAddress(ctx.webServer.host)) {
    ctx.logger.info(`browser bridge: discovery beacon skipped; the host binds ${ctx.webServer.host}, which is not loopback`)
    return
  }
  let beacon: DiscoveryBeacon | undefined
  await ctx.effect(async () => {
    beacon = await startDiscoveryBeacon({
      onUpgrade: (req, socket, head, ifIdle) => { server.handleUpgrade(req, socket, head, ifIdle) },
      ports: resolved.beaconPorts,
      info: INSTANCE_INFO,
      hostOrigin: () => webServerOrigin(ctx),
    })
    const bound = beacon
    ctx.logger.info(`browser bridge: discovery beacon on http://127.0.0.1:${String(bound.port)}${BRIDGE_CONFIG_PATH}`)
    return () => bound.close()
  }, 'bridge-browser: discovery beacon')
  return beacon
}

/** Current origin of the host webserver, where `/ext/mcp` is served. */
function webServerOrigin(ctx: Context): string | undefined {
  const port = ctx.webServer.port
  if (typeof port !== 'number' || port < 1) return undefined
  try {
    return ctx.webServer.getOrigin()
  } catch {
    // A bind address without a URL form has no origin to advertise.
    return undefined
  }
}

// IncomingMessage also closes on normal body completion, before the extension replies.
function clientDisconnectSignal(res: ServerResponse): AbortSignal {
  const controller = new AbortController()
  res.once('close', () => {
    if (!res.writableFinished) controller.abort()
  })
  return controller.signal
}

/** Reject non-loopback or cross-origin browser requests to local composer routes. */
function isSameOriginLoopbackRequest(req: {
  socket: { remoteAddress?: string | undefined }
  headers: Record<string, string | string[] | undefined>
}): boolean {
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false
  const fetchSite = req.headers['sec-fetch-site']
  if (typeof fetchSite === 'string' && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false
  }
  const origin = req.headers.origin
  if (typeof origin === 'string' && origin !== '') {
    const host = req.headers.host
    if (typeof host !== 'string' || host === '') return false
    try {
      const parsed = new URL(origin)
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.host !== host) {
        return false
      }
    } catch {
      return false
    }
  }
  return true
}

/** Read a small JSON object from a composer request. */
function readJsonBody(req: {
  on: (event: 'data' | 'end' | 'error', listener: (chunk?: unknown) => void) => void
  destroy?: () => void
}): Promise<Record<string, unknown> | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    req.on('data', (chunk) => {
      if (done) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk ?? ''))
      size += buffer.length
      if (size > 4096) {
        done = true
        req.destroy?.()
        reject(new Error('request body too large'))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (done) return
      done = true
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        resolve(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
          ? parsed as Record<string, unknown>
          : undefined)
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    req.on('error', () => {
      if (done) return
      done = true
      reject(new Error('request body failed'))
    })
  })
}

type GatewayCandidate = Pick<TypertGatewayLike, 'invoke'> & {
  readonly wireStream?: TypertGatewayLike['wireStream']
}

/** Check the minimum supported Gateway contract before mounting the bridge. */
function hasRemoteWireStream(gateway: GatewayCandidate): gateway is TypertGatewayLike {
  return gateway.wireStream !== undefined
    && typeof gateway.wireStream.open === 'function'
    && typeof gateway.wireStream.failure === 'function'
}
