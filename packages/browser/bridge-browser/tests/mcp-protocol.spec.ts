import { describe, expect, it } from 'vitest'
import { brandClientId, parseMcpRequest, parseMcpResponse } from '../src/mcp-protocol.ts'

const CLIENT = '11111111-1111-4111-8111-111111111111'
const LEASE = '22222222-2222-4222-8222-222222222222'

describe('parseMcpRequest', () => {
  it('accepts the five ops and brands ids', () => {
    const status = parseMcpRequest({ op: 'status' })
    expect(status.ok).toBe(true)

    const acquire = parseMcpRequest({ op: 'acquire', clientId: CLIENT, label: 'cursor' })
    expect(acquire.ok).toBe(true)
    if (!acquire.ok || acquire.op.op !== 'acquire') return
    expect(acquire.op.clientId).toBe(brandClientId(CLIENT))

    const call = parseMcpRequest({
      op: 'call',
      leaseId: LEASE,
      name: 'browser_snapshot',
      args: { delta: true },
      timeoutMs: 1000,
    })
    expect(call.ok).toBe(true)
    if (!call.ok || call.op.op !== 'call') return
    expect(call.op.timeoutMs).toBe(1000)
  })

  it('rejects unknown tools, unknown fields, and non-uuid ids', () => {
    expect(parseMcpRequest({ op: 'call', leaseId: LEASE, name: 'browser_hover', args: {} }).ok).toBe(false)
    expect(parseMcpRequest({ op: 'call', leaseId: LEASE, name: 'browser_press', args: { key: 'Enter' } }).ok).toBe(true)
    expect(parseMcpRequest({ op: 'call', leaseId: LEASE, name: 'browser_tabs', args: { action: 'list' } }).ok).toBe(true)
    expect(parseMcpRequest({ op: 'status', extra: true }).ok).toBe(false)
    expect(parseMcpRequest({ op: 'acquire', clientId: 'nope', label: 'cursor' }).ok).toBe(false)
    expect(parseMcpRequest({ op: 'call', leaseId: LEASE, name: 'browser_click', args: [] }).ok).toBe(false)
    expect(parseMcpRequest({ op: 'nope' }).ok).toBe(false)
  })
})

describe('parseMcpResponse', () => {
  it('keeps a busy holder and drops a malformed lease', () => {
    const busy = parseMcpResponse({
      ok: false,
      code: 'busy',
      message: 'browser held by cursor until 10',
      holder: { kind: 'mcp', label: 'cursor', renewBy: 10 },
    })
    expect(busy?.ok).toBe(false)
    if (busy === undefined || busy.ok) return
    expect(busy.holder?.label).toBe('cursor')
    expect(JSON.stringify(busy).includes('leaseId')).toBe(false)

    const bad = parseMcpResponse({ ok: true, op: 'acquire', lease: { leaseId: LEASE } })
    expect(bad).toBeUndefined()

    const unknownCode = parseMcpResponse({ ok: false, code: 'timeout', message: 'timed out' })
    expect(unknownCode?.ok).toBe(false)
    if (unknownCode === undefined || unknownCode.ok) return
    expect(unknownCode.code).toBe('timeout')
  })

  it('round-trips a status body', () => {
    const body = {
      ok: true,
      op: 'status',
      status: { extensionConnected: true, holder: null, inflight: false },
    }
    expect(parseMcpResponse(body)).toEqual(body)
  })
})
