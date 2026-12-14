import { describe, expect, it } from 'vitest'
import { BrowserGate, GateError, type ToolDispatcher } from '../src/browser-gate.ts'
import { brandClientId, brandLeaseId, type LeaseId } from '../src/mcp-protocol.ts'

const CURSOR = brandClientId('11111111-1111-4111-8111-111111111111')
const CODEX = brandClientId('33333333-3333-4333-8333-333333333333')

function ids(): () => string {
  const values = [
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  ]
  return () => {
    const next = values.shift()
    if (next === undefined) throw new Error('test minted too many leases')
    return next
  }
}

interface RecordedCall {
  name: string
  args: Record<string, unknown>
  timeoutMs: number | undefined
  argc: number
  sessionId: string | undefined
}

class FakeTool implements ToolDispatcher {
  connected = true
  calls: RecordedCall[] = []
  pending: Array<(value: unknown) => void> = []
  error: Error | undefined

  requestTool(
    name: string,
    args: Record<string, unknown>,
    _signal: AbortSignal,
    timeoutMs?: number,
    sessionId?: string,
  ): Promise<unknown> {
    this.calls.push({ name, args, timeoutMs, argc: arguments.length, sessionId })
    if (this.error !== undefined) return Promise.reject(this.error)
    return new Promise((resolve) => {
      this.pending.push(resolve)
    })
  }

  hasConnection(): boolean {
    return this.connected
  }

  settle(value: unknown = { text: 'ok' }): void {
    const resolve = this.pending.shift()
    if (resolve === undefined) throw new Error('nothing in flight')
    resolve(value)
  }
}

function gate(tool: FakeTool, now: { t: number } = { t: 1_000 }): BrowserGate {
  return new BrowserGate(tool, { maxTimeoutMs: 5_000, ttlMs: 15_000, now: () => now.t, mintLeaseId: ids() })
}

function leaseOf(value: string): LeaseId {
  return brandLeaseId(value)
}

describe('BrowserGate', () => {
  it('a second client gets busy and does not see the lease id', () => {
    const tool = new FakeTool()
    const browser = gate(tool)
    const first = browser.acquire(CURSOR, 'cursor')
    expect(first.ok).toBe(true)
    const second = browser.acquire(CODEX, 'codex')
    expect(second.ok).toBe(false)
    if (second.ok) return
    expect(second.code).toBe('busy')
    expect(second.holder?.label).toBe('cursor')
    expect(JSON.stringify(second).includes('leaseId')).toBe(false)
    expect(tool.calls).toHaveLength(0)
  })

  it('the same client keeps one lease id and refresh extends renewBy', () => {
    const tool = new FakeTool()
    const now = { t: 1_000 }
    const browser = gate(tool, now)
    const first = browser.acquire(CURSOR, 'cursor')
    expect(first.ok).toBe(true)
    if (!first.ok) return
    now.t = 2_000
    const again = browser.acquire(CURSOR, 'cursor')
    expect(again.ok).toBe(true)
    if (!again.ok) return
    expect(again.lease.leaseId).toBe(first.lease.leaseId)
    expect(again.lease.renewBy).toBe(17_000)
  })

  it('release lets the other client acquire, and a free release is ok', () => {
    const tool = new FakeTool()
    const browser = gate(tool)
    const first = browser.acquire(CURSOR, 'cursor')
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const mismatch = browser.release(leaseOf('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'))
    expect(mismatch.ok).toBe(false)
    if (mismatch.ok) return
    expect(mismatch.code).toBe('lease-mismatch')
    expect(browser.release(first.lease.leaseId).ok).toBe(true)
    expect(browser.release(first.lease.leaseId).ok).toBe(true)
    const second = browser.acquire(CODEX, 'codex')
    expect(second.ok).toBe(true)
  })

  it('a stale lease is free for the next acquire', () => {
    const tool = new FakeTool()
    const now = { t: 1_000 }
    const browser = gate(tool, now)
    const first = browser.acquire(CURSOR, 'cursor')
    expect(first.ok).toBe(true)
    if (!first.ok) return
    now.t = first.lease.renewBy + 1
    const status = browser.status()
    expect(status.holder).toBeNull()
    const second = browser.acquire(CODEX, 'codex')
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.lease.leaseId).not.toBe(first.lease.leaseId)
  })

  it('call forwards to requestTool without a session id', async () => {
    const tool = new FakeTool()
    const browser = gate(tool)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    if (!held.ok) return
    const pending = browser.call(held.lease.leaseId, 'browser_navigate', { url: 'https://example.com' }, new AbortController().signal, 4_000)
    expect(tool.calls).toHaveLength(1)
    const call = tool.calls[0]
    expect(call).toBeDefined()
    expect(call?.name).toBe('browser_navigate')
    expect(call?.argc).toBe(4)
    expect(call?.timeoutMs).toBe(4_000)
    expect(call?.sessionId).toBeUndefined()
    tool.settle({ text: 'done' })
    const result = await pending
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.result).toEqual({ text: 'done' })
  })

  it('an MCP lease blocks callDsh, and a DSH call blocks acquire', async () => {
    const tool = new FakeTool()
    const browser = gate(tool)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    await expect(browser.callDsh('session-1', 'browser_click', {}, new AbortController().signal, 1000)).rejects.toBeInstanceOf(GateError)
    expect(tool.calls).toHaveLength(0)
    if (!held.ok) return
    expect(browser.release(held.lease.leaseId).ok).toBe(true)

    const dsh = browser.callDsh('session-1', 'browser_click', { index: 1 }, new AbortController().signal, 1000)
    const blocked = browser.acquire(CODEX, 'codex')
    expect(blocked.ok).toBe(false)
    if (blocked.ok) return
    expect(blocked.holder?.kind).toBe('dsh')
    expect(blocked.holder?.label).toBe('dsh')
    tool.settle()
    await dsh
    expect(browser.acquire(CODEX, 'codex').ok).toBe(true)
    const dshCall = tool.calls[0]
    expect(dshCall?.argc).toBe(5)
    expect(dshCall?.sessionId).toBe('session-1')
  })

  it('overlapping DSH calls are allowed and hold the slot until both finish', async () => {
    const tool = new FakeTool()
    const browser = gate(tool)
    const first = browser.callDsh(undefined, 'browser_snapshot', {}, new AbortController().signal, 1000)
    const second = browser.callDsh(undefined, 'browser_snapshot', {}, new AbortController().signal, 1000)
    expect(browser.acquire(CURSOR, 'cursor').ok).toBe(false)
    tool.settle()
    await first
    expect(browser.acquire(CURSOR, 'cursor').ok).toBe(false)
    tool.settle()
    await second
    expect(browser.acquire(CURSOR, 'cursor').ok).toBe(true)
    expect(tool.calls[0]?.argc).toBe(4)
  })

  it('a second MCP call is in-flight, and release during a call frees after it ends', async () => {
    const tool = new FakeTool()
    const browser = gate(tool)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    if (!held.ok) return
    const pending = browser.call(held.lease.leaseId, 'browser_snapshot', {}, new AbortController().signal, 1000)
    const overlapped = await browser.call(held.lease.leaseId, 'browser_click', {}, new AbortController().signal, 1000)
    expect(overlapped.ok).toBe(false)
    if (overlapped.ok) return
    expect(overlapped.code).toBe('in-flight')
    expect(browser.release(held.lease.leaseId).ok).toBe(true)
    expect(browser.status().holder?.label).toBe('cursor')
    expect(browser.acquire(CODEX, 'codex').ok).toBe(false)
    tool.settle({ text: 'snap' })
    await pending
    expect(browser.status().holder).toBeNull()
    expect(browser.acquire(CODEX, 'codex').ok).toBe(true)
  })

  it('a call does not go stale while it is in flight', async () => {
    const tool = new FakeTool()
    const now = { t: 1_000 }
    const browser = gate(tool, now)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    if (!held.ok) return
    const pending = browser.call(held.lease.leaseId, 'browser_snapshot', {}, new AbortController().signal, 1000)
    now.t = 100_000
    expect(browser.acquire(CODEX, 'codex').ok).toBe(false)
    tool.settle()
    await pending
    expect(browser.status().holder?.label).toBe('cursor')
  })

  it('abort frees the lease when the call ends', async () => {
    const tool = new FakeTool()
    const browser = gate(tool)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    if (!held.ok) return
    const ac = new AbortController()
    const pending = browser.call(held.lease.leaseId, 'browser_click', {}, ac.signal, 1000)
    ac.abort()
    tool.settle({ text: 'late' })
    const result = await pending
    expect(result.ok).toBe(true)
    expect(browser.status().holder).toBeNull()
  })

  it('a disconnected extension does not dispatch', async () => {
    const tool = new FakeTool()
    tool.connected = false
    const browser = gate(tool)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    if (!held.ok) return
    const result = await browser.call(held.lease.leaseId, 'browser_list_tabs', {}, new AbortController().signal, 1000)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('bridge-closed')
    expect(tool.calls).toHaveLength(0)
    expect(browser.status().extensionConnected).toBe(false)
  })

  it('renew of another id expires and does not reveal the holder lease', () => {
    const tool = new FakeTool()
    const browser = gate(tool)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    const renewed = browser.renew(leaseOf('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'))
    expect(renewed.ok).toBe(false)
    if (renewed.ok) return
    expect(renewed.code).toBe('lease-expired')
    expect(renewed.holder).toBeUndefined()
  })

  it('drops an MCP lease when the extension connection is lost', () => {
    const tool = new FakeTool()
    const now = { t: 1_000 }
    const browser = gate(tool, now)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    browser.onExtensionDisconnected()
    expect(browser.status().holder).toBeNull()
    now.t = 1_001
    expect(browser.acquire(CODEX, 'codex').ok).toBe(true)
  })

  it('a lost extension frees an in-flight MCP lease and the finish does not restore it', async () => {
    const tool = new FakeTool()
    const browser = gate(tool)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    if (!held.ok) return
    const pending = browser.call(held.lease.leaseId, 'browser_snapshot', {}, new AbortController().signal, 1000)
    browser.onExtensionDisconnected()
    expect(browser.status().holder).toBeNull()
    const taken = browser.acquire(CODEX, 'codex')
    expect(taken.ok).toBe(true)
    tool.settle({ text: 'late' })
    await pending
    expect(browser.status().holder?.label).toBe('codex')
    expect(browser.renew(held.lease.leaseId).ok).toBe(false)
  })

  it('returns a BridgeToolError and keeps the lease after the call', async () => {
    const tool = new FakeTool()
    const error = new Error('the extension connection was replaced')
    error.name = 'BridgeToolError'
    Object.assign(error, { code: 'bridge-closed' })
    tool.error = error
    const browser = gate(tool)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    if (!held.ok) return
    const result = await browser.call(held.lease.leaseId, 'browser_click', {}, new AbortController().signal, 1000)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('bridge-closed')
    expect(browser.status().holder?.label).toBe('cursor')
  })

  it('rethrows an unexpected tool failure and keeps the lease', async () => {
    const tool = new FakeTool()
    tool.error = new Error('boom')
    const browser = gate(tool)
    const held = browser.acquire(CURSOR, 'cursor')
    expect(held.ok).toBe(true)
    if (!held.ok) return
    await expect(browser.call(held.lease.leaseId, 'browser_click', {}, new AbortController().signal, 1000)).rejects.toThrow('boom')
    expect(browser.status().holder?.label).toBe('cursor')
  })
})
