import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserGate, type ToolDispatcher } from '../src/browser-gate.ts'
import { brandClientId, MCP_MAX_BODY_BYTES } from '../src/mcp-protocol.ts'
import {
  authorizeMcpRequest,
  createMcpHandler,
  handleMcpBody,
  type McpRouteDeps,
} from '../src/mcp-route.ts'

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
      name: 'browser_hover',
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
  const servers: Server[] = []
  const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      server.closeAllConnections()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  })

  async function listen(route: McpRouteDeps): Promise<string> {
    const handler = createMcpHandler(route)
    const server = createServer((req, res) => { void handler(req, res) })
    servers.push(server)
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/ext/mcp`
  }

  it('returns 413 when the declared body length exceeds the limit', async () => {
    const url = await listen(deps(new BrowserGate(tool(), { maxTimeoutMs: 1000 })))
    const response = await fetch(url, { method: 'POST', headers, body: 'a'.repeat(MCP_MAX_BODY_BYTES + 1) })
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ code: 'bad-request', message: 'body too large' })
  })

  it('returns 413 and runs nothing when a chunked body exceeds the limit', async () => {
    const browser = new BrowserGate(tool(), { maxTimeoutMs: 1000 })
    const url = await listen(deps(browser))
    const prefix = JSON.stringify({ op: 'acquire', clientId: '11111111-1111-4111-8111-111111111111', label: 'cursor' })
    const reply = await new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
      const req = request(url, { method: 'POST', headers }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => { chunks.push(chunk) })
        res.on('end', () => { resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }) })
      })
      req.on('error', reject)
      req.write(prefix)
      req.end(' '.repeat(MCP_MAX_BODY_BYTES))
    })
    expect(reply.status).toBe(413)
    expect(JSON.parse(reply.body)).toMatchObject({ code: 'bad-request', message: 'body too large' })
    expect(browser.status().holder).toBeNull()
  })

  it('authenticates before reading the body', async () => {
    const url = await listen(deps(new BrowserGate(tool(), { maxTimeoutMs: 1000 })))
    const response = await fetch(url, { method: 'POST', body: 'a'.repeat(MCP_MAX_BODY_BYTES + 1) })
    expect(response.status).toBe(401)
  })

  it('aborts the gate call when the IDE cancels the request', async () => {
    let seen: AbortSignal | undefined
    const browser = new BrowserGate({
      hasConnection: () => true,
      requestTool: (_name, _args, signal) => {
        seen = signal
        return new Promise((resolve) => {
          signal.addEventListener('abort', () => { resolve({ text: 'aborted' }) }, { once: true })
        })
      },
    }, { maxTimeoutMs: 60_000 })
    const acquired = browser.acquire(brandClientId('11111111-1111-4111-8111-111111111111'), 'cursor')
    if (!acquired.ok) throw new Error('expected a lease')
    const url = await listen({ ...deps(browser), toolTimeoutMs: 60_000 })
    const ide = new AbortController()
    const pending = fetch(url, {
      method: 'POST',
      headers,
      signal: ide.signal,
      body: JSON.stringify({
        op: 'call',
        leaseId: acquired.lease.leaseId,
        name: 'browser_navigate',
        args: { url: 'https://example.com' },
      }),
    }).catch((error: unknown) => error)
    await vi.waitFor(() => { expect(seen).toBeDefined() })
    expect(seen?.aborted).toBe(false)
    ide.abort()
    await pending
    await vi.waitFor(() => { expect(seen?.aborted).toBe(true) })
  })
})
