import { describe, expect, it, vi } from 'vitest'
import { brandClientId, brandLeaseId } from '@yuxianglin/dsh-bridge-browser/src/mcp-protocol.ts'
import type { GateClient } from '../src/gate-client.ts'
import { LeaseHeartbeat, serve } from '../src/stdio.ts'
import type { McpSession } from '../src/dispatch.ts'

const CLIENT = brandClientId('11111111-1111-4111-8111-111111111111')
const LEASE = brandLeaseId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')

type HeartbeatProbe = {
  tick(): Promise<void>
  timer?: ReturnType<typeof setInterval>
}

describe('LeaseHeartbeat', () => {
  it('clears an expired lease without stopping the timer', async () => {
    const renew = vi.fn(async () => ({ ok: false as const, code: 'lease-expired' as const, message: 'gone' }))
    const client = { renew } as unknown as GateClient
    const session: McpSession = { clientId: CLIENT, label: 'cursor', leaseId: LEASE }
    const beat = new LeaseHeartbeat(client, session, 60_000)
    beat.start()
    await (beat as unknown as HeartbeatProbe).tick()
    expect(session.leaseId).toBeUndefined()
    expect((beat as unknown as HeartbeatProbe).timer).toBeDefined()
    beat.stop()
  })

  it('swallows renew transport errors so the MCP process stays up', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const renew = vi.fn(async () => { throw new Error('ECONNREFUSED') })
    const client = { renew } as unknown as GateClient
    const session: McpSession = { clientId: CLIENT, label: 'cursor', leaseId: LEASE }
    const beat = new LeaseHeartbeat(client, session, 60_000)
    beat.start()
    await expect((beat as unknown as HeartbeatProbe).tick()).resolves.toBeUndefined()
    expect(session.leaseId).toBe(LEASE)
    expect(err.mock.calls.some((call) => String(call[0]).includes('ECONNREFUSED'))).toBe(true)
    beat.stop()
    err.mockRestore()
  })

  it('does not overlap renewals', async () => {
    let finish: (() => void) | undefined
    const renew = vi.fn(() => new Promise((resolve) => {
      finish = () => { resolve({ ok: true, lease: { leaseId: LEASE } }) }
    }))
    const client = { renew } as unknown as GateClient
    const session: McpSession = { clientId: CLIENT, label: 'cursor', leaseId: LEASE }
    const probe = new LeaseHeartbeat(client, session, 60_000) as unknown as HeartbeatProbe
    const first = probe.tick()
    await probe.tick()
    expect(renew).toHaveBeenCalledTimes(1)
    finish?.()
    await first
    const next = probe.tick()
    expect(renew).toHaveBeenCalledTimes(2)
    finish?.()
    await next
  })
})

describe('serve', () => {
  it('shuts down cleanly when releasing the lease fails', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const release = vi.fn(async () => { throw new Error('ECONNREFUSED') })
    const session: McpSession = { clientId: CLIENT, label: 'cursor', leaseId: LEASE }
    await expect(serve({
      client: { release } as unknown as GateClient,
      session,
      host: { register: () => {}, connect: () => Promise.resolve() },
      timeoutMs: 1000,
    })).resolves.toBeUndefined()
    expect(release).toHaveBeenCalledWith(LEASE)
    expect(session.leaseId).toBeUndefined()
    err.mockRestore()
  })
})
