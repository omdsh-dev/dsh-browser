import { describe, expect, it } from 'vitest'
import { BrowserGate, type ToolDispatcher } from '@yuxianglin/dsh-bridge-browser/src/browser-gate.ts'
import { brandClientId } from '@yuxianglin/dsh-bridge-browser/src/mcp-protocol.ts'
import { dispatchTool, type McpSession } from '../src/dispatch.ts'
import type { GateClient } from '../src/gate-client.ts'
import { serve, type McpHost } from '../src/stdio.ts'

const CURSOR = brandClientId('11111111-1111-4111-8111-111111111111')
const CODEX = brandClientId('33333333-3333-4333-8333-333333333333')

function adapter(browser: BrowserGate): GateClient {
  return {
    status: () => Promise.resolve(browser.status()),
    acquire: (clientId, label) => Promise.resolve(browser.acquire(clientId, label)),
    renew: (leaseId) => Promise.resolve(browser.renew(leaseId)),
    release: (leaseId) => Promise.resolve(browser.release(leaseId)),
    call: (leaseId, name, args, signal, timeoutMs) => browser.call(leaseId, name, args, signal, timeoutMs),
  }
}

function connectedTool(): ToolDispatcher {
  return {
    requestTool: () => Promise.resolve({ text: 'snap' }),
    hasConnection: () => true,
  }
}

describe('dispatchTool', () => {
  it('acquires once for a leased tool, and a busy peer does not run the tool', async () => {
    let calls = 0
    const browser = new BrowserGate({
      requestTool: () => {
        calls += 1
        return Promise.resolve({ text: 'snap' })
      },
      hasConnection: () => true,
    }, { maxTimeoutMs: 1000, mintLeaseId: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })
    const client = adapter(browser)
    const cursor: McpSession = { clientId: CURSOR, label: 'cursor' }
    const first = await dispatchTool(client, cursor, 'browser_snapshot', {}, new AbortController().signal, 1000)
    expect(first.isError).toBe(false)
    expect(first.text).toBe('snap')
    expect(calls).toBe(1)
    const again = await dispatchTool(client, cursor, 'browser_click', { index: 1 }, new AbortController().signal, 1000)
    expect(again.text).toBe('snap')
    expect(cursor.leaseId).toBeDefined()

    const codex: McpSession = { clientId: CODEX, label: 'codex' }
    const blocked = await dispatchTool(client, codex, 'browser_navigate', { url: 'https://example.com' }, new AbortController().signal, 1000)
    expect(blocked.isError).toBe(true)
    expect(blocked.text).toMatch(/cursor/)
    expect(calls).toBe(2)
  })

  it('translates grouped navigate and tabs calls onto extension wire operations', async () => {
    const seen: Array<{ name: string; args: Record<string, unknown> }> = []
    const browser = new BrowserGate({
      requestTool: (name, args) => {
        seen.push({ name, args })
        return Promise.resolve({ text: 'ok' })
      },
      hasConnection: () => true,
    }, { maxTimeoutMs: 1000, mintLeaseId: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })
    const client = adapter(browser)
    const session: McpSession = { clientId: CURSOR, label: 'cursor' }
    const signal = new AbortController().signal
    await dispatchTool(client, session, 'browser_navigate', { action: 'back' }, signal, 1000)
    await dispatchTool(client, session, 'browser_tabs', { action: 'open', url: 'https://example.com/new', activate: false }, signal, 1000)
    await dispatchTool(client, session, 'browser_tabs', { action: 'list' }, signal, 1000)
    await dispatchTool(client, session, 'browser_open_window', { url: 'https://example.com/window', focused: false }, signal, 1000)
    expect(seen).toEqual([
      { name: 'browser_back', args: {} },
      { name: 'browser_open_tab', args: { url: 'https://example.com/new', active: false } },
      { name: 'browser_list_tabs', args: {} },
      { name: 'browser_open_window', args: { url: 'https://example.com/window', focused: false } },
    ])
  })

  it('hides the lease id in status, and release is repeatable', async () => {
    const browser = new BrowserGate(connectedTool(), {
      maxTimeoutMs: 1000,
      mintLeaseId: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    })
    const client = adapter(browser)
    const session: McpSession = { clientId: CURSOR, label: 'cursor' }
    await dispatchTool(client, session, 'browser_lease_acquire', {}, new AbortController().signal, 1000)
    const status = await dispatchTool(client, session, 'browser_lease_status', {}, new AbortController().signal, 1000)
    expect(status.isError).toBe(false)
    expect(status.text.includes('leaseId')).toBe(false)
    expect(status.text).toMatch(/cursor/)
    const released = await dispatchTool(client, session, 'browser_lease_release', {}, new AbortController().signal, 1000)
    expect(released.text).toBe('lease released')
    expect(session.leaseId).toBeUndefined()
    const again = await dispatchTool(client, session, 'browser_lease_release', {}, new AbortController().signal, 1000)
    expect(again.text).toBe('no lease')
  })

  it('releases the lease when the host connection ends', async () => {
    const browser = new BrowserGate(connectedTool(), {
      maxTimeoutMs: 1000,
      ttlMs: 60_000,
      mintLeaseId: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    })
    const client = adapter(browser)
    const session: McpSession = { clientId: CURSOR, label: 'cursor' }
    let pending: Promise<unknown> = Promise.resolve()
    const host: McpHost = {
      register(name, _description, _schema, handler) {
        if (name !== 'browser_lease_acquire') return
        pending = handler({}, new AbortController().signal)
      },
      async connect() {
        await pending
      },
    }
    await serve({ client, session, host, timeoutMs: 1000, renewMs: 60_000 })
    expect(browser.status().holder).toBeNull()
    expect(session.leaseId).toBeUndefined()
  })
})
