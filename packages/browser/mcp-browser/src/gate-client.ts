/**
 * HTTP client for `POST /ext/mcp`.
 *
 * @module
 */

import {
  MCP_LEASE_TTL_MS,
  MCP_PATH,
  parseMcpResponse,
  type ClientId,
  type LeaseId,
  type LeaseView,
  type McpFailure,
  type McpSuccess,
  type ParsedMcpOp,
  type Phase1ToolName,
  type StatusView,
} from './types.ts'

export class GateTransportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GateTransportError'
  }
}

export type AcquireResult = { ok: true; lease: LeaseView } | McpFailure
export type RenewResult = { ok: true; lease: LeaseView } | McpFailure
export type ReleaseResult = { ok: true } | McpFailure
export type CallResult = { ok: true; result: unknown } | McpFailure

/** What `dispatchTool` needs. `BrowserGate` and {@link HttpGateClient} both match it. */
export interface GateClient {
  status(): Promise<StatusView>
  acquire(clientId: ClientId, label: string): Promise<AcquireResult>
  renew(leaseId: LeaseId): Promise<RenewResult>
  release(leaseId: LeaseId): Promise<ReleaseResult>
  call(
    leaseId: LeaseId,
    name: Phase1ToolName,
    args: Record<string, unknown>,
    signal: AbortSignal,
    timeoutMs: number,
  ): Promise<CallResult>
}

type ParsedBody = McpSuccess | McpFailure

export class HttpGateClient implements GateClient {
  private readonly baseUrl: string
  private readonly token: string
  private readonly fetchImpl: typeof fetch

  constructor(baseUrl: string, token: string, fetchImpl: typeof fetch = fetch) {
    this.baseUrl = baseUrl
    this.token = token
    this.fetchImpl = fetchImpl
  }

  status(): Promise<StatusView> {
    return this.post({ op: 'status' }).then((body) => {
      if (!body.ok || body.op !== 'status') throw new GateTransportError('status failed')
      return body.status
    })
  }

  acquire(clientId: ClientId, label: string): Promise<AcquireResult> {
    return this.post({ op: 'acquire', clientId, label }).then((body) => {
      if (!body.ok) return body
      if (body.op !== 'acquire') throw new GateTransportError('acquire returned the wrong op')
      return { ok: true, lease: body.lease }
    })
  }

  renew(leaseId: LeaseId): Promise<RenewResult> {
    return this.post({ op: 'renew', leaseId }, AbortSignal.timeout(MCP_LEASE_TTL_MS)).then((body) => {
      if (!body.ok) return body
      if (body.op !== 'renew') throw new GateTransportError('renew returned the wrong op')
      return { ok: true, lease: body.lease }
    })
  }

  release(leaseId: LeaseId): Promise<ReleaseResult> {
    return this.post({ op: 'release', leaseId }).then((body) => {
      if (!body.ok) return body
      if (body.op !== 'release') throw new GateTransportError('release returned the wrong op')
      return { ok: true }
    })
  }

  call(
    leaseId: LeaseId,
    name: Phase1ToolName,
    args: Record<string, unknown>,
    signal: AbortSignal,
    timeoutMs: number,
  ): Promise<CallResult> {
    return this.post({ op: 'call', leaseId, name, args, timeoutMs }, signal).then((body) => {
      if (!body.ok) return body
      if (body.op !== 'call') throw new GateTransportError('call returned the wrong op')
      return { ok: true, result: body.result }
    })
  }

  private async post(op: ParsedMcpOp, signal?: AbortSignal): Promise<ParsedBody> {
    const init: RequestInit = {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify(op),
    }
    if (signal !== undefined) init.signal = signal
    const response = await this.fetchImpl(`${this.baseUrl}${MCP_PATH}`, init)
    if (response.status !== 200) throw new GateTransportError(`gate HTTP ${String(response.status)}`)
    const payload: unknown = await response.json()
    const parsed = parseMcpResponse(payload)
    if (parsed === undefined) throw new GateTransportError('gate returned an unreadable body')
    return parsed
  }
}
