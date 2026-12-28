/**
 * Loopback ops between the stdio MCP process and the host gate.
 *
 * The extension bundle imports `protocol.ts`. These ops stay out of that file.
 *
 * @module
 */

/** POST path on the host webserver. */
export const MCP_PATH = '/ext/mcp'

/** How long an MCP lease survives without a renew or a finished call. */
export const MCP_LEASE_TTL_MS = 15_000

/** How often the stdio process renews while it holds a lease. */
export const MCP_LEASE_RENEW_MS = 5_000

/** Largest JSON body the route will read. */
export const MCP_MAX_BODY_BYTES = 1_000_000

/** Absolute cap for one MCP tool timeout. The host config can be lower. */
export const MCP_MAX_TIMEOUT_MS = 600_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,63}$/

declare const clientIdBrand: unique symbol
declare const leaseIdBrand: unique symbol

/** One stdio process. Mint with `randomUUID` and {@link brandClientId}. */
export type ClientId = string & { readonly [clientIdBrand]: true }

/** One grant. Only the gate mints this. Callers treat it as opaque. */
export type LeaseId = string & { readonly [leaseIdBrand]: true }

/** Browser tools phase 1 forwards to `BridgeServer.requestTool`. */
export const PHASE1_TOOL_NAMES = [
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_press',
  'browser_scroll',
  'browser_navigate',
  'browser_back',
  'browser_forward',
  'browser_reload',
  'browser_tabs',
  'browser_list_tabs',
  'browser_open_tab',
  'browser_follow_tab',
  'browser_close_tab',
  'browser_open_window',
  'browser_get_text',
  'browser_wait',
  'browser_clipboard',
  'browser_upload',
  'browser_screenshot',
  'browser_feishu',
] as const

export type Phase1ToolName = (typeof PHASE1_TOOL_NAMES)[number]

export type GateErrorCode = 'busy' | 'lease-expired' | 'lease-mismatch' | 'in-flight'

/** What another IDE may see. No lease id and no client id. */
export interface PublicHolder {
  kind: 'mcp' | 'dsh'
  label: string
  /** Epoch ms. Present only for an MCP lease. */
  renewBy?: number
}

export interface StatusView {
  extensionConnected: boolean
  holder: PublicHolder | null
  inflight: boolean
}

/** Returned only to the process that holds the lease. */
export interface LeaseView {
  leaseId: LeaseId
  clientId: ClientId
  label: string
  renewBy: number
}

export interface GateFailure {
  ok: false
  code: GateErrorCode
  message: string
  holder?: PublicHolder
}

/** Extension or bridge failure forwarded unchanged, plus the four gate codes. */
export interface McpFailure {
  ok: false
  code: string
  message: string
  holder?: PublicHolder
}

export type ParsedMcpOp =
  | { op: 'status' }
  | { op: 'acquire'; clientId: ClientId; label: string }
  | { op: 'renew'; leaseId: LeaseId }
  | { op: 'release'; leaseId: LeaseId }
  | { op: 'call'; leaseId: LeaseId; name: Phase1ToolName; args: Record<string, unknown>; timeoutMs?: number }

export type ParseResult =
  | { ok: true; op: ParsedMcpOp }
  | { ok: false; code: 'bad-request'; message: string }

function isClientId(value: string): value is ClientId {
  return UUID.test(value)
}

function isLeaseId(value: string): value is LeaseId {
  return UUID.test(value)
}

/** @param value - UUID minted by the stdio process. @returns the branded id. */
export function brandClientId(value: string): ClientId {
  if (!isClientId(value)) throw new Error('bad clientId')
  return value
}

/** @param value - UUID minted by the gate. @returns the branded id. */
export function brandLeaseId(value: string): LeaseId {
  if (!isLeaseId(value)) throw new Error('bad leaseId')
  return value
}

/** @param name - tool name from a request body. */
export function isPhase1ToolName(name: string): name is Phase1ToolName {
  for (const tool of PHASE1_TOOL_NAMES) {
    if (tool === name) return true
  }
  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function bad(message: string): ParseResult {
  return { ok: false, code: 'bad-request', message }
}

function rejectUnknown(body: Record<string, unknown>, allowed: readonly string[]): string | undefined {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) return `unknown field ${key}`
  }
  return undefined
}

/**
 * Parse one POST body into a gate op.
 * Ids are branded only after the UUID check. Tool names must be in {@link PHASE1_TOOL_NAMES}.
 * @param input - decoded JSON body.
 */
export function parseMcpRequest(input: unknown): ParseResult {
  if (!isRecord(input)) return bad('body must be a JSON object')
  const op = input.op
  if (op === 'status') {
    const unknown = rejectUnknown(input, ['op'])
    if (unknown !== undefined) return bad(unknown)
    return { ok: true, op: { op: 'status' } }
  }
  if (op === 'acquire') {
    const unknown = rejectUnknown(input, ['op', 'clientId', 'label'])
    if (unknown !== undefined) return bad(unknown)
    if (typeof input.clientId !== 'string' || !isClientId(input.clientId)) return bad('clientId must be a UUID')
    if (typeof input.label !== 'string' || !LABEL.test(input.label)) return bad('label must be 1 to 64 characters')
    return { ok: true, op: { op: 'acquire', clientId: input.clientId, label: input.label } }
  }
  if (op === 'renew' || op === 'release') {
    const unknown = rejectUnknown(input, ['op', 'leaseId'])
    if (unknown !== undefined) return bad(unknown)
    if (typeof input.leaseId !== 'string' || !isLeaseId(input.leaseId)) return bad('leaseId must be a UUID')
    const leaseId = input.leaseId
    return { ok: true, op: op === 'renew' ? { op: 'renew', leaseId } : { op: 'release', leaseId } }
  }
  if (op === 'call') return parseCall(input)
  return bad('unknown op')
}

function parseCall(input: Record<string, unknown>): ParseResult {
  const unknown = rejectUnknown(input, ['op', 'leaseId', 'name', 'args', 'timeoutMs'])
  if (unknown !== undefined) return bad(unknown)
  if (typeof input.leaseId !== 'string' || !isLeaseId(input.leaseId)) return bad('leaseId must be a UUID')
  if (typeof input.name !== 'string' || !isPhase1ToolName(input.name)) return bad('unknown tool name')
  if (!isRecord(input.args)) return bad('args must be an object')
  const leaseId = input.leaseId
  const name = input.name
  const args = input.args
  if (input.timeoutMs === undefined) return { ok: true, op: { op: 'call', leaseId, name, args } }
  if (typeof input.timeoutMs !== 'number' || !Number.isInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > MCP_MAX_TIMEOUT_MS) {
    return bad('timeoutMs must be an integer from 1 to 600000')
  }
  return { ok: true, op: { op: 'call', leaseId, name, args, timeoutMs: input.timeoutMs } }
}

function parseHolder(value: unknown): PublicHolder | undefined {
  if (!isRecord(value)) return undefined
  if (value.kind !== 'mcp' && value.kind !== 'dsh') return undefined
  if (typeof value.label !== 'string' || value.label === '') return undefined
  if (value.renewBy === undefined) return { kind: value.kind, label: value.label }
  if (typeof value.renewBy !== 'number' || !Number.isFinite(value.renewBy)) return undefined
  return { kind: value.kind, label: value.label, renewBy: value.renewBy }
}

function parseFailure(body: Record<string, unknown>): McpFailure | undefined {
  if (body.ok !== false) return undefined
  if (typeof body.code !== 'string' || body.code === '') return undefined
  if (typeof body.message !== 'string') return undefined
  if (body.holder === undefined) return { ok: false, code: body.code, message: body.message }
  const holder = parseHolder(body.holder)
  if (holder === undefined) return undefined
  return { ok: false, code: body.code, message: body.message, holder }
}

function parseLease(value: unknown): LeaseView | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.leaseId !== 'string' || !isLeaseId(value.leaseId)) return undefined
  if (typeof value.clientId !== 'string' || !isClientId(value.clientId)) return undefined
  if (typeof value.label !== 'string' || !LABEL.test(value.label)) return undefined
  if (typeof value.renewBy !== 'number' || !Number.isFinite(value.renewBy)) return undefined
  return {
    leaseId: value.leaseId,
    clientId: value.clientId,
    label: value.label,
    renewBy: value.renewBy,
  }
}

export type McpSuccess =
  | { ok: true; op: 'status'; status: StatusView }
  | { ok: true; op: 'acquire' | 'renew'; lease: LeaseView }
  | { ok: true; op: 'release' }
  | { ok: true; op: 'call'; result: unknown }

/**
 * Parse a 200 response body. Unknown tool-error codes are kept.
 * A body that does not match is undefined so the client can fail closed.
 * @param input - decoded JSON body.
 */
export function parseMcpResponse(input: unknown): McpSuccess | McpFailure | undefined {
  if (!isRecord(input)) return undefined
  if (input.ok === false) return parseFailure(input)
  if (input.ok !== true) return undefined
  if (input.op === 'status') return parseStatus(input)
  if (input.op === 'acquire' || input.op === 'renew') {
    const lease = parseLease(input.lease)
    if (lease === undefined) return undefined
    return { ok: true, op: input.op, lease }
  }
  if (input.op === 'release') return { ok: true, op: 'release' }
  if (input.op === 'call') return { ok: true, op: 'call', result: input.result }
  return undefined
}

function parseStatus(input: Record<string, unknown>): McpSuccess | undefined {
  if (!isRecord(input.status)) return undefined
  if (typeof input.status.extensionConnected !== 'boolean') return undefined
  if (typeof input.status.inflight !== 'boolean') return undefined
  const extensionConnected = input.status.extensionConnected
  const inflight = input.status.inflight
  if (input.status.holder === null) {
    return { ok: true, op: 'status', status: { extensionConnected, holder: null, inflight } }
  }
  const holder = parseHolder(input.status.holder)
  if (holder === undefined) return undefined
  return { ok: true, op: 'status', status: { extensionConnected, holder, inflight } }
}
