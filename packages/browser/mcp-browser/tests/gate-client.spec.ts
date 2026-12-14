import { describe, expect, it } from 'vitest'
import { brandLeaseId } from '@yuxianglin/dsh-bridge-browser/src/mcp-protocol.ts'
import { HttpGateClient } from '../src/gate-client.ts'

const LEASE = brandLeaseId('22222222-2222-4222-8222-222222222222')

describe('HttpGateClient', () => {
  it('posts a tool call without sessionId', async () => {
    let body = ''
    const fetchImpl: typeof fetch = (_input, init) => {
      body = String(init?.body)
      return Promise.resolve(new Response(JSON.stringify({
        ok: true,
        op: 'call',
        result: { text: 'ok' },
      })))
    }
    const client = new HttpGateClient('http://127.0.0.1:9', 'tok', fetchImpl)
    const result = await client.call(LEASE, 'browser_click', { index: 1 }, new AbortController().signal, 1000)
    expect(result.ok).toBe(true)
    expect(body.includes('sessionId')).toBe(false)
    expect(JSON.parse(body)).toEqual({
      op: 'call',
      leaseId: LEASE,
      name: 'browser_click',
      args: { index: 1 },
      timeoutMs: 1000,
    })
  })
})
