import { describe, expect, it } from 'vitest'
import { BEACON_PORTS, LEGACY_BRIDGE_PORTS } from '@yuxianglin/dsh-bridge-browser/src/protocol.ts'
import { DISCOVERY_PORTS, discoverHost, requireLoopbackOrigin } from '../src/discover.ts'

describe('discoverHost', () => {
  it('uses beacon ports and then legacy ports from the bridge protocol', () => {
    expect(DISCOVERY_PORTS).toEqual([...BEACON_PORTS, ...LEGACY_BRIDGE_PORTS])
  })

  it('uses the first beacon that names the local bridge', async () => {
    const seen: string[] = []
    const fetchImpl: typeof fetch = (input) => {
      const url = String(input)
      seen.push(url)
      if (url.includes(':43190')) {
        return Promise.resolve(new Response(JSON.stringify({
          wsUrl: 'ws://127.0.0.1:5555/ext/bridge',
        }), { status: 200 }))
      }
      return Promise.resolve(new Response('', { status: 404 }))
    }
    const found = await discoverHost({
      ports: [43189, 43190],
      fetchImpl,
      readToken: () => Promise.resolve('tok'),
      probeTimeoutMs: 50,
    })
    expect(found.baseUrl).toBe('http://127.0.0.1:5555')
    expect(found.token).toBe('tok')
    expect(seen).toEqual([
      'http://127.0.0.1:43189/ext/bridge-config',
      'http://127.0.0.1:43190/ext/bridge-config',
    ])
  })

  it('prefers httpOrigin from a beacon so MCP dials the host, not the beacon', async () => {
    const fetchImpl: typeof fetch = () => Promise.resolve(new Response(JSON.stringify({
      wsUrl: 'ws://127.0.0.1:43189/ext/bridge',
      beacon: true,
      httpOrigin: 'http://127.0.0.1:56751',
    }), { status: 200 }))
    const found = await discoverHost({
      ports: [43189],
      fetchImpl,
      readToken: () => Promise.resolve('tok'),
      probeTimeoutMs: 50,
    })
    expect(found.baseUrl).toBe('http://127.0.0.1:56751')
  })

  it('skips a beacon that advertises no host origin', async () => {
    const fetchImpl: typeof fetch = (input) => Promise.resolve(new Response(JSON.stringify(
      String(input).includes(':43189')
        ? { wsUrl: 'ws://127.0.0.1:43189/ext/bridge', beacon: true }
        : { wsUrl: 'ws://127.0.0.1:43190/ext/bridge', beacon: true, httpOrigin: 'http://[::1]:56751' },
    ), { status: 200 }))
    const found = await discoverHost({
      ports: [43189, 43190],
      fetchImpl,
      readToken: () => Promise.resolve('tok'),
      probeTimeoutMs: 50,
    })
    expect(found.baseUrl).toBe('http://[::1]:56751')
  })

  it('rejects a non-loopback base URL', () => {
    expect(() => { requireLoopbackOrigin('http://10.0.0.4:3080') }).toThrow(/loopback/)
  })

  it('accepts bracketed IPv6 loopback origins', () => {
    expect(requireLoopbackOrigin('http://[::1]:3080')).toBe('http://[::1]:3080')
  })

  it('fails a missing token before any probe', async () => {
    let probed = false
    await expect(discoverHost({
      readToken: () => Promise.resolve(undefined),
      fetchImpl: () => {
        probed = true
        return Promise.resolve(new Response(''))
      },
    })).rejects.toThrow(/token file is missing/)
    expect(probed).toBe(false)
  })
})
