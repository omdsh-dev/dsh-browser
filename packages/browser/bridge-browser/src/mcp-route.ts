/**
 * Loopback HTTP boundary for {@link MCP_PATH}.
 * Parses and authenticates here. The gate trusts {@link ParsedMcpOp}.
 *
 * @module
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  MCP_MAX_BODY_BYTES,
  MCP_MAX_TIMEOUT_MS,
  MCP_PATH,
  type McpFailure,
  type McpSuccess,
  type ParsedMcpOp,
  parseMcpRequest,
} from './mcp-protocol.ts'
import type { BrowserGate } from './browser-gate.ts'

export interface McpRouteDeps {
  token: string
  gate: Pick<BrowserGate, 'status' | 'acquire' | 'renew' | 'release' | 'call'>
  /** Plugin tool budget. Requested timeouts cannot exceed it. */
  toolTimeoutMs: number
  verifyToken: (expected: string, actual: string) => boolean
  isLoopback: (address: string | undefined) => boolean
}

export interface McpAuthInput {
  method?: string | undefined
  remoteAddress?: string | undefined
  authorization?: string | undefined
}

export type RouteReply = { status: number; body: string }

/** Thrown when the inbound body exceeds {@link MCP_MAX_BODY_BYTES}. */
export class McpBodyTooLargeError extends Error {
  constructor() {
    super('body too large')
    this.name = 'McpBodyTooLargeError'
  }
}

/**
 * Auth check shared by the HTTP handler and tests.
 * Loopback is required even when the host binds a public address.
 * @param input - method, peer address, and Authorization header.
 * @param deps - token and the two predicates.
 * @returns a denial, or undefined when the request may proceed.
 */
export function authorizeMcpRequest(
  input: McpAuthInput,
  deps: Pick<McpRouteDeps, 'token' | 'verifyToken' | 'isLoopback'>,
): RouteReply | undefined {
  if (input.method !== 'POST') {
    return jsonReply(405, { ok: false, code: 'method-not-allowed', message: 'POST only' })
  }
  if (!deps.isLoopback(input.remoteAddress)) {
    return jsonReply(403, { ok: false, code: 'forbidden', message: 'loopback only' })
  }
  const token = bearer(input.authorization)
  if (token === undefined || !deps.verifyToken(deps.token, token)) {
    return jsonReply(401, { ok: false, code: 'unauthorized', message: 'bad token' })
  }
  return undefined
}

/**
 * Run one already-buffered body.
 * @param deps - gate and auth.
 * @param auth - the request's method, peer, and header.
 * @param rawBody - the raw JSON text.
 * @param signal - aborted when the HTTP client disconnects before the reply finishes.
 */
export async function handleMcpBody(
  deps: McpRouteDeps,
  auth: McpAuthInput,
  rawBody: string,
  signal: AbortSignal,
): Promise<RouteReply> {
  const denied = authorizeMcpRequest(auth, deps)
  if (denied !== undefined) return denied
  if (Buffer.byteLength(rawBody) > MCP_MAX_BODY_BYTES) {
    return jsonReply(400, { ok: false, code: 'bad-request', message: 'body too large' })
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(rawBody)
  } catch {
    return jsonReply(400, { ok: false, code: 'bad-request', message: 'invalid JSON' })
  }
  const parsed = parseMcpRequest(parsedJson)
  if (!parsed.ok) return jsonReply(400, parsed)
  const result = await runOp(deps, parsed.op, signal)
  return jsonReply(200, result)
}

/**
 * Node HTTP adapter. Aborts the tool call when the client disconnects early.
 * @param deps - gate and auth.
 */
export function createMcpHandler(deps: McpRouteDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const cancel = attachClientCancel(req, res)
    try {
      const header = req.headers.authorization
      const authorization = Array.isArray(header) ? header[0] : header
      const auth = {
        method: req.method,
        remoteAddress: req.socket.remoteAddress,
        authorization,
      }
      const denied = authorizeMcpRequest(auth, deps)
      if (denied !== undefined) {
        req.resume()
        writeReply(res, denied)
        return
      }
      const raw = await readBody(req)
      writeReply(res, await handleMcpBody(deps, auth, raw, cancel.signal))
    } catch (error) {
      if (error instanceof McpBodyTooLargeError) {
        rejectOversizedBody(req, res)
        return
      }
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: false, code: 'internal', message: error instanceof Error ? error.message : String(error) }))
      }
    } finally {
      cancel.dispose()
    }
  }
}

export { MCP_PATH }

/**
 * Abort when the IDE drops the HTTP response before we finish writing.
 * Normal request-body completion must not abort — DSH may close the inbound
 * stream after the body is read while the tool is still running.
 */
function attachClientCancel(
  req: IncomingMessage,
  res: ServerResponse,
): { signal: AbortSignal; dispose: () => void } {
  const ac = new AbortController()
  const abort = (): void => {
    if (!ac.signal.aborted) ac.abort()
  }
  const onResClose = (): void => {
    if (!res.writableFinished) abort()
  }
  const onReqAborted = (): void => { abort() }
  res.on('close', onResClose)
  req.on('aborted', onReqAborted)
  if (res.destroyed) abort()
  return {
    signal: ac.signal,
    dispose: () => {
      res.off('close', onResClose)
      req.off('aborted', onReqAborted)
    },
  }
}

async function runOp(deps: McpRouteDeps, op: ParsedMcpOp, signal: AbortSignal): Promise<McpSuccess | McpFailure> {
  switch (op.op) {
    case 'status':
      return { ok: true, op: 'status', status: deps.gate.status() }
    case 'acquire': {
      const acquired = deps.gate.acquire(op.clientId, op.label)
      if (!acquired.ok) return acquired
      return { ok: true, op: 'acquire', lease: acquired.lease }
    }
    case 'renew': {
      const renewed = deps.gate.renew(op.leaseId)
      if (!renewed.ok) return renewed
      return { ok: true, op: 'renew', lease: renewed.lease }
    }
    case 'release': {
      const released = deps.gate.release(op.leaseId)
      if (!released.ok) return released
      return { ok: true, op: 'release' }
    }
    case 'call': {
      const timeoutMs = Math.min(op.timeoutMs ?? deps.toolTimeoutMs, deps.toolTimeoutMs, MCP_MAX_TIMEOUT_MS)
      const callSignal = AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
      const called = await deps.gate.call(op.leaseId, op.name, op.args, callSignal, timeoutMs)
      if (!called.ok) return called
      return { ok: true, op: 'call', result: called.result }
    }
    default: {
      const _exhaustive: never = op
      return _exhaustive
    }
  }
}

function bearer(header: string | undefined): string | undefined {
  if (header === undefined) return undefined
  const match = /^Bearer (.+)$/i.exec(header)
  const token = match?.[1]
  if (token === undefined || token.length === 0) return undefined
  return token
}

function jsonReply(status: number, body: unknown): RouteReply {
  return { status, body: JSON.stringify(body) }
}

function writeReply(res: ServerResponse, reply: RouteReply): void {
  if (res.destroyed) return
  res.writeHead(reply.status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(reply.body)
}

/** How long an oversized upload may keep draining before the socket is dropped. */
const OVERSIZED_DRAIN_MS = 2_000

/**
 * Answer 413 and let the client finish sending, so it reads the status
 * instead of a reset connection. The rest of the body is discarded unread.
 */
function rejectOversizedBody(req: IncomingMessage, res: ServerResponse): void {
  if (res.headersSent || res.destroyed) return
  const reply = jsonReply(413, { ok: false, code: 'bad-request', message: 'body too large' })
  res.writeHead(reply.status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(reply.body)),
  })
  res.end(reply.body)
  if (req.readableEnded) return
  const drop = setTimeout(() => { req.destroy() }, OVERSIZED_DRAIN_MS)
  drop.unref()
  const done = (): void => { clearTimeout(drop) }
  req.once('end', done)
  req.once('close', done)
  req.once('error', done)
  req.resume()
}

function readBody(req: IncomingMessage): Promise<string> {
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > MCP_MAX_BODY_BYTES) {
    return Promise.reject(new McpBodyTooLargeError())
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    const cleanup = (): void => {
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onError)
      req.off('close', onClose)
    }
    const onData = (chunk: unknown): void => {
      let buf: Buffer
      try {
        buf = chunkBuffer(chunk)
      } catch (error) {
        onError(error)
        return
      }
      total += buf.length
      if (total > MCP_MAX_BODY_BYTES) {
        chunks.length = 0
        onError(new McpBodyTooLargeError())
        return
      }
      chunks.push(buf)
    }
    const onEnd = (): void => {
      cleanup()
      resolve(Buffer.concat(chunks).toString('utf8'))
    }
    const onError = (error: unknown): void => {
      cleanup()
      reject(error instanceof Error ? error : new Error(String(error)))
    }
    const onClose = (): void => {
      onError(new Error('request closed before the body was read'))
    }
    if (req.destroyed) {
      onClose()
      return
    }
    req.on('data', onData)
    req.once('end', onEnd)
    req.once('error', onError)
    req.once('close', onClose)
  })
}

function chunkBuffer(chunk: unknown): Buffer {
  if (typeof chunk === 'string') return Buffer.from(chunk)
  if (Buffer.isBuffer(chunk)) return chunk
  if (chunk instanceof Uint8Array) return Buffer.from(chunk)
  throw new Error('unsupported body chunk')
}
