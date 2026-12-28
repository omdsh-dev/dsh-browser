/**
 * Loopback discovery and WebSocket endpoint for this dsh instance.
 *
 * DSH Desktop launches its host with `--port 0`, so every launch lands on a
 * different OS-assigned port and no fixed list of real ports can find it. The
 * beacon binds the first free port of {@link BEACON_PORTS} and answers
 * {@link BRIDGE_CONFIG_PATH} with its own bridge URL, so discovery becomes a
 * handful of bounded probes instead of an ephemeral-range scan. Ports are tried
 * in order, so a machine running several dsh instances keeps them all
 * discoverable.
 *
 * Hardening: binds loopback only, sends no CORS headers (a web page cannot read
 * the answer), rejects a foreign `Host` header (DNS rebinding), and carries
 * nothing secret — the bridge WebSocket still authenticates every client.
 *
 * @module @yuxianglin/dsh-bridge-browser/src/discovery-beacon
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  BRIDGE_CONFIG_PATH,
  BRIDGE_PATH,
  BRIDGE_IDLE_PATH,
  bridgeConfigPayload,
  type BridgeInstanceInfo,
} from './protocol.ts'

/** Options for {@link startDiscoveryBeacon}. */
export interface DiscoveryBeaconOptions {
  /** 将通过 Host 和路径检查的连接交给桥接服务器。 */
  onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, ifIdle: boolean): void
  /** Candidate ports, tried in order until one binds. */
  ports: readonly number[]
  /** Instance metadata carried in every answer. */
  info?: BridgeInstanceInfo
  /**
   * Real host HTTP origin, read for each answer. When it names a loopback
   * origin, the answer includes `httpOrigin` so MCP clients dial `/ext/mcp`
   * on the host instead of POSTing to the beacon.
   */
  hostOrigin?: () => string | undefined
}

/** A bound beacon. */
export interface DiscoveryBeacon {
  /** Loopback port the beacon actually bound. */
  port: number
  /** Stop listening and release the port. */
  close(): Promise<void>
}

/** Loopback authorities a browser on this machine may send. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost'])

/**
 * Validate and deduplicate candidate beacon ports, preserving order.
 * @param ports - candidate ports from configuration.
 * @returns the usable ports; invalid entries are dropped.
 */
export function sanitizeBeaconPorts(ports: readonly number[]): number[] {
  const seen = new Set<number>()
  for (const port of ports) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue
    seen.add(port)
  }
  return [...seen]
}

/**
 * Whether a configured bind address names this machine's loopback interface.
 * Non-loopback binds (a remote deployment) get no beacon: their clients cannot
 * use a `127.0.0.1` answer anyway.
 * @param host - bind address from the host webserver configuration.
 * @returns true for `127/8`, `::1`, and their IPv4-mapped forms.
 */
export function isLoopbackBindAddress(host: unknown): boolean {
  if (typeof host !== 'string') return true // unknown shape: the beacon is loopback-only anyway
  const bare = host.replace(/%.*$/u, '').toLowerCase()
  return bare === '::1'
    || bare === '0:0:0:0:0:0:0:1'
    || bare === '::ffff:127.0.0.1'
    || /^127\./u.test(bare)
}

/**
 * Whether a request's `Host` header names this beacon. A page that resolves its
 * own hostname to 127.0.0.1 (DNS rebinding) sends its own name here and is
 * rejected; the browser's loopback probes always send the address.
 * @param header - raw `Host` header.
 * @param port - port the beacon bound.
 */
export function isBeaconHost(header: string | undefined, port: number): boolean {
  if (header === undefined) return false
  const parts = header.toLowerCase().split(':')
  if (parts.length > 2) return false
  const [name = '', rawPort = ''] = parts
  if (!LOOPBACK_HOSTS.has(name)) return false
  return rawPort === '' || Number(rawPort) === port
}

/**
 * Bind the first free discovery port and serve the config answer.
 *
 * @param options - ports, upgrade handler and instance metadata.
 * @returns the bound beacon; binding failures reject plugin activation.
 */
export async function startDiscoveryBeacon(
  options: DiscoveryBeaconOptions,
): Promise<DiscoveryBeacon> {
  const ports = sanitizeBeaconPorts(options.ports)
  for (const port of ports) {
    const server = createServer((req, res) => { answer(req, res, server, options) })
    const sockets = new Set<Duplex>()
    server.on('connection', socket => {
      sockets.add(socket)
      socket.once('close', () => { sockets.delete(socket) })
    })
    server.on('upgrade', (req, socket, head) => {
      if (!isBeaconHost(req.headers.host, boundPort(server))) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        return
      }
      if (!URL.canParse(req.url ?? '/', 'http://127.0.0.1')) {
        socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        return
      }
      const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      if (pathname !== BRIDGE_PATH && pathname !== BRIDGE_IDLE_PATH) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        return
      }
      options.onUpgrade(req, socket, head, pathname === BRIDGE_IDLE_PATH)
    })
    try {
      await listen(server, port)
    } catch (error) {
      server.close()
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EADDRINUSE' && code !== 'EACCES') throw error
      continue
    }
    // The beacon must never keep the process alive; the host server owns that.
    server.unref()
    const bound = boundPort(server)
    return {
      port: bound,
      close: () => closeServer(server, sockets),
    }
  }
  throw new Error(`browser bridge: no discovery port available (${ports.join(', ')})`)
}

/** Answer one beacon request. */
function answer(
  req: IncomingMessage,
  res: ServerResponse,
  server: Server,
  options: DiscoveryBeaconOptions,
): void {
  const port = boundPort(server)
  if (!isBeaconHost(req.headers.host, port)) {
    return finish(res, 403, { 'content-type': 'text/plain; charset=utf-8' }, 'forbidden')
  }
  let pathname: string
  try {
    pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
  } catch {
    return finish(res, 400)
  }
  if (pathname !== BRIDGE_CONFIG_PATH) return finish(res, 404)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return finish(res, 405, { allow: 'GET, HEAD' })
  }
  const body = JSON.stringify(bridgeConfigPayload(port, options.info, true, options.hostOrigin?.()))
  finish(res, 200, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(body)),
  }, req.method === 'HEAD' ? undefined : body)
}

/** Write a minimal response and end it. */
function finish(
  res: ServerResponse,
  status: number,
  headers: Record<string, string> = {},
  body?: string,
): void {
  res.writeHead(status, headers)
  res.end(body)
}

/** Subscribe, bind, and settle once the socket is listening. */
function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = (): void => {
      server.off('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, '127.0.0.1')
  })
}

/** Port a listening server bound. */
function boundPort(server: Server): number {
  const address = server.address()
  return typeof address === 'object' && address !== null ? address.port : 0
}

/** Close a beacon, dropping idle keep-alive sockets so the port frees at once. */
function closeServer(server: Server, sockets: ReadonlySet<Duplex>): Promise<void> {
  return new Promise<void>((resolve) => {
    server.close(() => { resolve() })
    for (const socket of sockets) socket.destroy()
  })
}
