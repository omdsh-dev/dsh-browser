/**
 * Find the running DSH host the extension already uses.
 * Probe order is {@link BEACON_PORTS}, then {@link LEGACY_BRIDGE_PORTS}.
 *
 * @module
 */

import {
  BEACON_PORTS,
  BRIDGE_CONFIG_PATH,
  BRIDGE_PATH,
  LEGACY_BRIDGE_PORTS,
} from '@yuxianglin/dsh-bridge-browser/src/protocol.ts'
import { MCP_PATH } from './types.ts'

/** Beacon ports, then the legacy host ports. Same lists the extension scans. */
export const DISCOVERY_PORTS: readonly number[] = [...BEACON_PORTS, ...LEGACY_BRIDGE_PORTS]

export interface DiscoverOptions {
  /** Skip the probe. Must be an HTTP loopback origin. */
  baseUrl?: string
  ports?: readonly number[]
  fetchImpl?: typeof fetch
  readToken: () => Promise<string | undefined>
  probeTimeoutMs?: number
}

export interface DiscoveredHost {
  baseUrl: string
  token: string
}

/**
 * Read the token, then resolve the host origin.
 * A missing token throws before any port is probed.
 * @param options - token reader and optional fixed origin.
 */
export async function discoverHost(options: DiscoverOptions): Promise<DiscoveredHost> {
  const token = await options.readToken()
  if (token === undefined || token.length === 0) {
    throw new Error('bridge token file is missing')
  }
  const baseUrl = options.baseUrl !== undefined
    ? requireLoopbackOrigin(options.baseUrl)
    : await probe(options.ports ?? DISCOVERY_PORTS, options.fetchImpl ?? fetch, options.probeTimeoutMs ?? 300)
  if (baseUrl === undefined) {
    throw new Error('dsh host not found. Start dsh with the bridge-browser plugin.')
  }
  return { baseUrl, token }
}

/** @param value - `DSH_MCP_BASE_URL`. @returns the origin. */
export function requireLoopbackOrigin(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('DSH_MCP_BASE_URL is not a URL')
  }
  if (url.protocol !== 'http:') throw new Error('DSH_MCP_BASE_URL must be http on loopback')
  if (url.pathname !== '/' && url.pathname !== '') throw new Error('DSH_MCP_BASE_URL must be an origin')
  if (!isLoopbackHost(url.hostname)) throw new Error('DSH_MCP_BASE_URL must be loopback')
  return url.origin
}

async function probe(ports: readonly number[], fetchImpl: typeof fetch, timeoutMs: number): Promise<string | undefined> {
  for (const port of ports) {
    const origin = await probePort(port, fetchImpl, timeoutMs)
    if (origin !== undefined) return origin
  }
  return undefined
}

async function probePort(port: number, fetchImpl: typeof fetch, timeoutMs: number): Promise<string | undefined> {
  const ac = new AbortController()
  const timer = setTimeout(() => { ac.abort() }, timeoutMs)
  try {
    const response = await fetchImpl(`http://127.0.0.1:${String(port)}${BRIDGE_CONFIG_PATH}`, { signal: ac.signal })
    if (!response.ok) return undefined
    const body: unknown = await response.json()
    return originFromConfig(body)
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function originFromConfig(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined
  // Beacon answers point `wsUrl` at themselves (extension Origin bypass) and
  // name the real host in `httpOrigin` for MCP `POST /ext/mcp`.
  if (typeof body.httpOrigin === 'string') {
    try {
      return requireLoopbackOrigin(body.httpOrigin)
    } catch {
      return undefined
    }
  }
  const wsUrl = body.wsUrl
  if (typeof wsUrl !== 'string') return undefined
  let url: URL
  try {
    url = new URL(wsUrl)
  } catch {
    return undefined
  }
  if (url.protocol !== 'ws:') return undefined
  if (url.pathname !== BRIDGE_PATH) return undefined
  if (!isLoopbackHost(url.hostname)) return undefined
  url.protocol = 'http:'
  url.pathname = ''
  url.search = ''
  url.hash = ''
  return url.origin
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  // WHATWG URL.hostname keeps brackets for IPv6 literals (`[::1]`).
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
}

export { MCP_PATH }
