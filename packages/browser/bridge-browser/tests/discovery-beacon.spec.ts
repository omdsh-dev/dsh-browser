import { createServer, request, type Server } from 'node:http'
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import WebSocket, { WebSocketServer } from 'ws'
import {
  isBeaconHost,
  isLoopbackBindAddress,
  sanitizeBeaconPorts,
  startDiscoveryBeacon,
  type DiscoveryBeacon,
} from '../src/discovery-beacon.ts'

const servers: Server[] = []
const beacons: DiscoveryBeacon[] = []
const acceptors: WebSocketServer[] = []
// Linux 的低端口权限限制提供真实 EACCES；其他环境继续运行端口占用检查。
const restrictsLowPorts = process.platform === 'linux' && process.getuid?.() !== 0
  && Number(readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8')) > 1

async function startBeacon(
  ports: number[],
  info?: { pid: number; startedAt: string },
  hostOrigin?: () => string | undefined,
): Promise<DiscoveryBeacon> {
  const acceptor = new WebSocketServer({ noServer: true })
  acceptors.push(acceptor)
  const beacon = await startDiscoveryBeacon({
    ports,
    info,
    ...(hostOrigin === undefined ? {} : { hostOrigin }),
    onUpgrade: (req, socket, head, ifIdle) => {
      acceptor.handleUpgrade(req, socket, head, ws => { ws.send(JSON.stringify({ ifIdle })) })
    },
  })
  beacons.push(beacon)
  return beacon
}

/** Bind a throwaway server on an ephemeral loopback port, run `answer`, and report the port. */
async function occupy(answer?: (port: number) => (req: unknown, res: import('node:http').ServerResponse) => void): Promise<number> {
  const server = createServer(answer === undefined
    ? undefined
    : (req, res) => {
        const port = (server.address() as AddressInfo).port
        answer(port)(req, res)
      })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => { resolve() }) })
  return (server.address() as AddressInfo).port
}

/** A loopback port that no test server holds right now. */
async function freePort(taken: ReadonlySet<number> = new Set()): Promise<number> {
  for (;;) {
    const port = await occupy()
    const server = servers.pop() as Server
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    if (!taken.has(port)) return port
  }
}

/** One HTTP request against a beacon, with full control over the Host header. */
function send(
  port: number,
  path: string,
  options: { method?: string; host?: string } = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {}
    if (options.host !== undefined) headers.host = options.host
    const req = request({
      host: '127.0.0.1',
      port,
      path,
      method: options.method ?? 'GET',
      headers,
    }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => { body += chunk })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    })
    req.on('error', reject)
    req.end()
  })
}

afterEach(async () => {
  for (const beacon of beacons.splice(0)) await beacon.close()
  for (const acceptor of acceptors.splice(0)) await new Promise<void>(resolve => { acceptor.close(() => { resolve() }) })
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
})

describe('sanitizeBeaconPorts', () => {
  it('drops unusable ports and duplicates while preserving order', () => {
    expect(sanitizeBeaconPorts([43190, 0, 43189, 43190, 70000, 1.5, 22])).toEqual([43190, 43189, 22])
  })
})

describe('isBeaconHost', () => {
  it('accepts the loopback authorities a browser probe sends', () => {
    expect(isBeaconHost('127.0.0.1:43189', 43189)).toBe(true)
    expect(isBeaconHost('127.0.0.1', 43189)).toBe(true)
    expect(isBeaconHost('localhost:43189', 43189)).toBe(true)
  })

  it('rejects a foreign name, a different port, and IPv6 authorities', () => {
    expect(isBeaconHost('evil.example:43189', 43189)).toBe(false)
    expect(isBeaconHost('127.0.0.1:43190', 43189)).toBe(false)
    expect(isBeaconHost('[::1]:43189', 43189)).toBe(false)
    expect(isBeaconHost(undefined, 43189)).toBe(false)
  })
})

describe('isLoopbackBindAddress', () => {
  it('accepts loopback literals, including zone and mapped forms', () => {
    expect(isLoopbackBindAddress('127.0.0.1')).toBe(true)
    expect(isLoopbackBindAddress('127.5.5.5')).toBe(true)
    expect(isLoopbackBindAddress('::1')).toBe(true)
    expect(isLoopbackBindAddress('::ffff:127.0.0.1')).toBe(true)
    expect(isLoopbackBindAddress('fe80::1%eth0')).toBe(false)
  })

  it('rejects wildcard and routable binds', () => {
    expect(isLoopbackBindAddress('0.0.0.0')).toBe(false)
    expect(isLoopbackBindAddress('10.0.0.7')).toBe(false)
    expect(isLoopbackBindAddress('::')).toBe(false)
  })

  it('assumes loopback when the host does not report an address', () => {
    expect(isLoopbackBindAddress(undefined)).toBe(true)
  })
})

describe('startDiscoveryBeacon', () => {
  it('advertises its own bridge URL on the first free port', async () => {
    const port = await freePort()
    const beacon = await startBeacon([port, await freePort(new Set([port]))], {
      pid: 4242, startedAt: '2026-10-18T00:00:00.000Z',
    })
    expect(beacon.port).toBe(port)

    const response = await send(port, '/ext/bridge-config')
    expect(response.status).toBe(200)
    expect(JSON.parse(response.body)).toEqual({
      wsUrl: `ws://127.0.0.1:${port}/ext/bridge`,
      idleClaim: true,
      beacon: true,
      pid: 4242,
      startedAt: '2026-10-18T00:00:00.000Z',
    })
  })

  it('includes the current httpOrigin once the host HTTP origin is known', async () => {
    const port = await freePort()
    let origin: string | undefined
    await startBeacon([port], undefined, () => origin)
    expect(JSON.parse((await send(port, '/ext/bridge-config')).body)).not.toHaveProperty('httpOrigin')
    origin = 'http://127.0.0.1:56751'
    const response = await send(port, '/ext/bridge-config')
    expect(JSON.parse(response.body)).toMatchObject({
      wsUrl: `ws://127.0.0.1:${port}/ext/bridge`,
      beacon: true,
      httpOrigin: 'http://127.0.0.1:56751',
    })
    origin = 'http://[::1]:56751'
    expect(JSON.parse((await send(port, '/ext/bridge-config')).body).httpOrigin).toBe('http://[::1]:56751')
    for (const unusable of ['https://127.0.0.1:56751', 'http://10.0.0.7:56751']) {
      origin = unusable
      expect(JSON.parse((await send(port, '/ext/bridge-config')).body)).not.toHaveProperty('httpOrigin')
    }
  })

  it('moves to the next candidate when the first port is taken', async () => {
    const taken = await occupy()
    const free = await freePort(new Set([taken]))
    const beacon = await startBeacon([taken, free])

    expect(beacon.port).toBe(free)
    const response = await send(free, '/ext/bridge-config')
    expect(JSON.parse(response.body).wsUrl).toBe(`ws://127.0.0.1:${free}/ext/bridge`)
  })

  it.runIf(restrictsLowPorts)('moves to the next candidate after a real permission-denied bind', async () => {
    const restricted = createServer()
    servers.push(restricted)
    const listening = once(restricted, 'listening')
    restricted.listen(1, '127.0.0.1')
    await expect(listening).rejects.toMatchObject({ code: 'EACCES' })

    const free = await freePort()
    const beacon = await startBeacon([1, free])
    expect(beacon.port).toBe(free)
    expect((await send(free, '/ext/bridge-config')).status).toBe(200)
    await expect(startBeacon([1])).rejects.toThrow('no discovery port available')
  })

  it('serves only the config path over GET and HEAD', async () => {
    const port = await freePort()
    await startBeacon([port])

    expect((await send(port, '/ext/bridge')).status).toBe(404)
    expect((await send(port, '/ext/bridge-config', { method: 'POST' })).status).toBe(405)
    expect((await send(port, '/ext/bridge-config', { method: 'HEAD' })).status).toBe(200)
  })

  it('rejects a rebound Host header', async () => {
    const port = await freePort()
    await startBeacon([port])

    expect((await send(port, '/ext/bridge-config', { host: 'attacker.example' })).status).toBe(403)
  })

  it.each(['/ext/bridge', '/ext/bridge/idle'])('accepts an extension upgrade on %s and closes it on disposal', async (pathname) => {
    const port = await freePort()
    const beacon = await startBeacon([port])
    const ws = new WebSocket(`ws://127.0.0.1:${port}${pathname}`, { origin: 'chrome-extension://beacon-test' })
    const [frame] = await once(ws, 'message')
    expect(JSON.parse(String(frame))).toEqual({ ifIdle: pathname.endsWith('/idle') })
    const closed = once(ws, 'close')
    await beacon.close()
    await closed
  })

  it.each([
    { pathname: '/ext/bridge', host: 'attacker.example', status: 403 },
    { pathname: '/ext/bridge/idle', host: 'attacker.example', status: 403 },
    { pathname: '/api', host: 'localhost', status: 404 },
  ])('rejects an upgrade with $host and $pathname', async ({ pathname, host, status }) => {
    const port = await freePort()
    await startBeacon([port])
    const ws = new WebSocket(`ws://127.0.0.1:${port}${pathname}`, { headers: { host } })
    const [, response] = await once(ws, 'unexpected-response')
    expect(response.statusCode).toBe(status)
    response.resume()
    ws.on('error', () => {})
    ws.terminate()
  })

  it('fails activation when every candidate is taken', async () => {
    const first = await occupy()
    const second = await occupy()
    await expect(startBeacon([first, second])).rejects.toThrow('no discovery port available')
  })

  it('releases the port on close', async () => {
    const port = await freePort()
    const beacon = await startBeacon([port])

    await beacon.close()

    await expect(send(port, '/ext/bridge-config')).rejects.toThrow()
  })
})
