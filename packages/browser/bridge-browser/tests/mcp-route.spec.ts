import { Readable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { BrowserGate, type ToolDispatcher } from '../src/browser-gate.ts'
import { brandClientId, MCP_MAX_BODY_BYTES } from '../src/mcp-protocol.ts'
import {
  authorizeMcpRequest,
  createMcpHandler,
  handleMcpBody,
  McpBodyTooLargeError,
  type McpRouteDeps,
} from '../src/mcp-route.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'

const TOKEN = 'fixed-token'

function deps(gate: BrowserGate): McpRouteDeps {
  return {
    token: TOKEN,
    gate,
    toolTimeoutMs: 3_000,
    verifyToken: (expected, actual) => expected === actual,
    isLoopback: (address) => address === '127.0.0.1' || address === '::1',
  }
}

function tool(): ToolDispatcher {
  return {
    requestTool: () => Promise.resolve({ text: 'ok' }),
    hasConnection: () => true,
  }
}

describe('authorizeMcpRequest', () => {
  it('rejects a non-loopback peer and a bad token before the gate', () => {
    const forbidden = authorizeMcpRequest(
      { method: 'POST', remoteAddress: '10.0.0.8', authorization: `Bearer ${TOKEN}` },
      deps(new BrowserGate(tool(), { maxTimeoutMs: 1000 })),
    )
    expect(forbidden?.status).toBe(403)
    const unauthorized = authorizeMcpRequest(
      { method: 'POST', remoteAddress: '127.0.0.1', authorization: 'Bearer nope' },
      deps(new BrowserGate(tool(), { maxTimeoutMs: 1000 })),
    )
    expect(unauthorized?.status).toBe(401)
  })
})

describe('handleMcpBody', () => {
  it('returns status and a busy acquire as HTTP 200 domain results', async () => {
    const browser = new BrowserGate(tool(), {
      maxTimeoutMs: 1000,
      ttlMs: 15_000,
      now: () => 50,
      mintLeaseId: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    })
    const route = deps(browser)
    const auth = { method: 'POST', remoteAddress: '127.0.0.1', authorization: `Bearer ${TOKEN}` }
    const status = await handleMcpBody(route, auth, JSON.stringify({ op: 'status' }), new AbortController().signal)
    expect(status.status).toBe(200)
    const statusBody = JSON.parse(status.body) as { ok: boolean; status: { holder: null } }
    expect(statusBody.ok).toBe(true)
    expect(statusBody.status.holder).toBeNull()

    const client = brandClientId('11111111-1111-4111-8111-111111111111')
    const acquired = await handleMcpBody(route, auth, JSON.stringify({
      op: 'acquire',
      clientId: client,
      label: 'cursor',
    }), new AbortController().signal)
    expect(acquired.status).toBe(200)
    const other = await handleMcpBody(route, auth, JSON.stringify({
      op: 'acquire',
      clientId: '33333333-3333-4333-8333-333333333333',
      label: 'codex',
    }), new AbortController().signal)
    expect(other.status).toBe(200)
    const busy = JSON.parse(other.body) as { ok: boolean; code: string; holder: { label: string } }
    expect(busy.ok).toBe(false)
    expect(busy.code).toBe('busy')
    expect(busy.holder.label).toBe('cursor')
    expect(other.body.includes('leaseId')).toBe(false)
  })

  it('rejects an unknown tool with 400', async () => {
    const route = deps(new BrowserGate(tool(), { maxTimeoutMs: 1000 }))
    const reply = await handleMcpBody(route, {
      method: 'POST',
      remoteAddress: '::1',
      authorization: `Bearer ${TOKEN}`,
    }, JSON.stringify({
      op: 'call',
      leaseId: '22222222-2222-4222-8222-222222222222',
      name: 'browser_press',
      args: {},
    }), new AbortController().signal)
    expect(reply.status).toBe(400)
  })

  it('rejects an already-buffered oversized body with 400', async () => {
    const route = deps(new BrowserGate(tool(), { maxTimeoutMs: 1000 }))
    const oversized = 'x'.repeat(MCP_MAX_BODY_BYTES + 1)
    const reply = await handleMcpBody(route, {
      method: 'POST',
      remoteAddress: '127.0.0.1',
      authorization: `Bearer ${TOKEN}`,
    }, oversized, new AbortController().signal)
    expect(reply.status).toBe(400)
    expect(JSON.parse(reply.body)).toMatchObject({ code: 'bad-request', message: 'body too large' })
  })
})

describe('createMcpHandler', () => {
  it('returns 413 when the streamed body exceeds the limit', async () => {
    const handler = createMcpHandler(deps(new BrowserGate(tool(), { maxTimeoutMs: 1000 })))
    const req = Readable.from([Buffer.alloc(MCP_MAX_BODY_BYTES + 1, 0x61)]) as IncomingMessage
    req.method = 'POST'
    req.headers = { authorization: `Bearer ${TOKEN}` }
    Object.defineProperty(req, 'socket', { value: { remoteAddress: '127.0.0.1' } })
    const chunks: Buffer[] = []
    const res = {
      headersSent: false,
      writableFinished: false,
      writeHead(status: number) {
        this.statusCode = status
        this.headersSent = true
      },
      end(body?: string) {
        this.writableFinished = true
        if (typeof body === 'string') chunks.push(Buffer.from(body))
      },
      on() { return this },
      off() { return this },
      statusCode: 0,
    } as unknown as ServerResponse & { statusCode: number }
    await handler(req, res)
    expect(res.statusCode).toBe(413)
    expect(JSON.parse(Buffer.concat(chunks).toString('utf8'))).toMatchObject({
      code: 'bad-request',
      message: 'body too large',
    })
  })

  it('aborts the gate call when the IDE closes the response early', async () => {
    let seen: AbortSignal | undefined
    const gate = {
      status: () => ({ holder: null, ttlMs: 15_000 }),
      acquire: () => ({ ok: false as const, code: 'busy' as const, message: 'x', holder: { clientId: brandClientId('11111111-1111-4111-8111-111111111111'), label: 'cursor', expiresAt: 1 } }),
      renew: () => ({ ok: false as const, code: 'lease-expired' as const, message: 'x' }),
      release: () => ({ ok: false as const, code: 'lease-expired' as const, message: 'x' }),
      call: (_leaseId: string, _name: string, _args: unknown, signal: AbortSignal) => {
        seen = signal
        return new Promise((resolve) => {
          signal.addEventListener('abort', () => {
            resolve({ ok: false as const, code: 'cancelled' as const, message: 'aborted' })
          }, { once: true })
        })
      },
    }
    const handler = createMcpHandler({
      ...deps(new BrowserGate(tool(), { maxTimeoutMs: 1000 })),
      gate,
      toolTimeoutMs: 60_000,
    })
    const body = JSON.stringify({
      op: 'call',
      leaseId: '22222222-2222-4222-8222-222222222222',
      name: 'browser_navigate',
      args: { url: 'https://example.com' },
    })
    const req = Readable.from([body]) as IncomingMessage
    req.method = 'POST'
    req.headers = { authorization: `Bearer ${TOKEN}` }
    Object.defineProperty(req, 'socket', { value: { remoteAddress: '127.0.0.1' } })
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    const res = {
      headersSent: false,
      writableFinished: false,
      writeHead() { this.headersSent = true },
      end() { this.writableFinished = true },
      on(event: string, fn: (...args: unknown[]) => void) {
        const list = listeners.get(event) ?? []
        list.push(fn)
        listeners.set(event, list)
        return this
      },
      off(event: string, fn: (...args: unknown[]) => void) {
        const list = listeners.get(event) ?? []
        listeners.set(event, list.filter((item) => item !== fn))
        return this
      },
    } as unknown as ServerResponse
    const done = handler(req, res)
    await vi.waitFor(() => { expect(seen).toBeDefined() })
    for (const fn of listeners.get('close') ?? []) fn()
    await done
    expect(seen?.aborted).toBe(true)
  })
})
