/**
 * Exclusive browser slot in front of `BridgeServer.requestTool`.
 *
 * The slot is one of three kinds. `free` means nobody holds the browser.
 * `mcp` is one timed lease for a stdio process. `dsh` is a counter of
 * in-process tool calls. There is no durable DSH lease.
 *
 * Slot changes go through {@link reduceSlot}. The class owns the clock,
 * the id mint, and the `requestTool` await.
 *
 * @module
 */

import { randomUUID } from 'node:crypto'
import {
  MCP_LEASE_TTL_MS,
  type ClientId,
  type GateFailure,
  type LeaseId,
  type LeaseView,
  type McpFailure,
  type Phase1ToolName,
  type PublicHolder,
  type StatusView,
  brandLeaseId,
} from './mcp-protocol.ts'

/**
 * The slice of `BridgeServer` this gate calls.
 * `hasConnection` is the existing socket check. MCP calls omit `sessionId`.
 */
export interface ToolDispatcher {
  requestTool(
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    timeoutMs?: number,
    sessionId?: string,
  ): Promise<unknown>
  hasConnection(): boolean
}

export interface BrowserGateOptions {
  /** Host tool budget. MCP timeouts are capped to this. */
  maxTimeoutMs: number
  /** Lease lifetime. Defaults to {@link MCP_LEASE_TTL_MS}. */
  ttlMs?: number
  now?: () => number
  mintLeaseId?: () => string
}

export type AcquireResult = { ok: true; lease: LeaseView } | GateFailure
export type RenewResult = { ok: true; lease: LeaseView } | GateFailure
export type ReleaseResult = { ok: true } | GateFailure
export type CallResult = { ok: true; result: unknown } | McpFailure

export class GateError extends Error {
  readonly failure: GateFailure

  constructor(failure: GateFailure) {
    super(failure.message)
    this.name = 'GateError'
    this.failure = failure
  }
}

type Slot =
  | { kind: 'free' }
  | { kind: 'dsh'; inflight: number }
  | {
    kind: 'mcp'
    leaseId: LeaseId
    clientId: ClientId
    label: string
    renewBy: number
    inflight: boolean
    /** Set when release arrives during a call. The slot frees when the call ends. */
    dropAfterCall: boolean
  }

type SlotCommand =
  | { type: 'expire'; now: number }
  | { type: 'extension-lost' }
  | { type: 'acquire'; clientId: ClientId; label: string; now: number; ttl: number; leaseId?: LeaseId }
  | { type: 'renew'; leaseId: LeaseId; now: number; ttl: number }
  | { type: 'release'; leaseId: LeaseId; now: number }
  | { type: 'classify-call'; leaseId: LeaseId; now: number }
  | { type: 'arm-call'; leaseId: LeaseId; now: number; timeout: number }
  | { type: 'finish-call'; leaseId: LeaseId; aborted: boolean; now: number; ttl: number }
  | { type: 'begin-dsh'; now: number }
  | { type: 'finish-dsh' }

type SlotEffect =
  | 'ok'
  | 'busy'
  | 'leased'
  | 'released'
  | 'expired'
  | 'mismatch'
  | 'in-flight'
  | 'ready'
  | 'armed'
  | 'dsh-armed'

interface SlotDecision {
  slot: Slot
  effect: SlotEffect
}

/**
 * One browser for every caller that reaches `requestTool`.
 * Failures of acquire, renew, and release are return values.
 * `callDsh` throws {@link GateError} so existing tool executors stay throw-shaped.
 */
export class BrowserGate {
  private slot: Slot = { kind: 'free' }
  private readonly tools: ToolDispatcher
  private readonly options: BrowserGateOptions

  constructor(tools: ToolDispatcher, options: BrowserGateOptions) {
    this.tools = tools
    this.options = options
  }

  /** @returns the public view. A stale idle lease is already cleared. */
  status(): StatusView {
    this.slot = reduceSlot(this.slot, { type: 'expire', now: this.now() }).slot
    return {
      extensionConnected: this.tools.hasConnection(),
      holder: publicHolder(this.slot),
      inflight: isInflight(this.slot),
    }
  }

  /**
   * Take or refresh the MCP lease.
   * The same client keeps its id. Another client, or any DSH call, is busy.
   */
  acquire(clientId: ClientId, label: string): AcquireResult {
    const now = this.now()
    const preview = expireSlot(this.slot, now)
    const decision = reduceSlot(this.slot, preview.kind === 'free'
      ? { type: 'acquire', clientId, label, now, ttl: this.ttl(), leaseId: this.mint() }
      : { type: 'acquire', clientId, label, now, ttl: this.ttl() })
    this.slot = decision.slot
    if (decision.effect === 'busy') return busyFailure(this.slot)
    return { ok: true, lease: requireLease(this.slot) }
  }

  /** Extend the current lease. Any other id is `lease-expired` and carries no holder. */
  renew(leaseId: LeaseId): RenewResult {
    const decision = reduceSlot(this.slot, { type: 'renew', leaseId, now: this.now(), ttl: this.ttl() })
    this.slot = decision.slot
    if (decision.effect === 'expired') return { ok: false, code: 'lease-expired', message: 'lease expired' }
    return { ok: true, lease: requireLease(this.slot) }
  }

  /**
   * Free a matching lease. A second release of any id while the slot is free returns ok.
   * During a call the slot stays occupied until the call finishes, then it frees.
   */
  release(leaseId: LeaseId): ReleaseResult {
    const decision = reduceSlot(this.slot, { type: 'release', leaseId, now: this.now() })
    this.slot = decision.slot
    if (decision.effect === 'mismatch') return { ok: false, code: 'lease-mismatch', message: 'lease mismatch' }
    return { ok: true }
  }

  /**
   * Forward one phase-1 tool. Omits `sessionId`, so the frame is not an agent session.
   */
  async call(
    leaseId: LeaseId,
    name: Phase1ToolName,
    args: Record<string, unknown>,
    signal: AbortSignal,
    timeoutMs: number,
  ): Promise<CallResult> {
    const classified = reduceSlot(this.slot, { type: 'classify-call', leaseId, now: this.now() })
    this.slot = classified.slot
    if (classified.effect === 'expired') return { ok: false, code: 'lease-expired', message: 'lease expired' }
    if (classified.effect === 'in-flight') return { ok: false, code: 'in-flight', message: 'browser call already in flight' }
    if (classified.effect !== 'ready') throw new Error(`classify-call returned ${classified.effect}`)
    if (signal.aborted) {
      return { ok: false, code: 'bridge-closed', message: 'tool call cancelled before dispatch' }
    }
    if (!this.tools.hasConnection()) {
      return { ok: false, code: 'bridge-closed', message: 'no browser extension is connected to the bridge' }
    }
    const timeout = Math.min(timeoutMs, this.options.maxTimeoutMs)
    const armed = reduceSlot(this.slot, { type: 'arm-call', leaseId, now: this.now(), timeout })
    this.slot = armed.slot
    if (armed.effect !== 'armed') return { ok: false, code: 'lease-expired', message: 'lease expired' }
    try {
      const result = await this.tools.requestTool(name, args, signal, timeout)
      return { ok: true, result }
    } catch (error) {
      const mapped = toolFailure(error)
      if (mapped !== undefined) return mapped
      throw error
    } finally {
      const finished = reduceSlot(this.slot, {
        type: 'finish-call',
        leaseId,
        aborted: signal.aborted,
        now: this.now(),
        ttl: this.ttl(),
      })
      this.slot = finished.slot
    }
  }

  /**
   * Bridge-shaped entry used by the model-facing tools.
   * Same exclusion as {@link callDsh}.
   */
  requestTool(
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    timeoutMs: number = this.options.maxTimeoutMs,
    sessionId?: string,
  ): Promise<unknown> {
    return this.callDsh(sessionId, name, args, signal, timeoutMs)
  }

  /**
   * In-process DSH path. Overlapping DSH calls share the slot.
   * An MCP lease blocks the call before `requestTool`.
   * @throws GateError when an MCP client holds the browser.
   */
  async callDsh(
    sessionId: string | undefined,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    timeoutMs: number,
  ): Promise<unknown> {
    const begun = reduceSlot(this.slot, { type: 'begin-dsh', now: this.now() })
    this.slot = begun.slot
    if (begun.effect === 'busy') throw new GateError(busyFailure(this.slot))
    if (begun.effect !== 'dsh-armed') throw new Error(`begin-dsh returned ${begun.effect}`)
    try {
      if (sessionId === undefined) return await this.tools.requestTool(name, args, signal, timeoutMs)
      return await this.tools.requestTool(name, args, signal, timeoutMs, sessionId)
    } finally {
      this.slot = reduceSlot(this.slot, { type: 'finish-dsh' }).slot
    }
  }

  /**
   * Drop an MCP lease as soon as the extension socket is replaced or closed.
   * A DSH counter stays until those calls settle. An in-flight MCP call does
   * not restore the lease when it finishes.
   */
  onExtensionDisconnected(): void {
    this.slot = reduceSlot(this.slot, { type: 'extension-lost' }).slot
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private ttl(): number {
    return this.options.ttlMs ?? MCP_LEASE_TTL_MS
  }

  private mint(): LeaseId {
    return brandLeaseId(this.options.mintLeaseId?.() ?? randomUUID())
  }
}

/**
 * Apply one slot command. Callers commit `slot` and branch on `effect`.
 * Expiry of an idle MCP lease happens inside the commands that read the slot.
 * `extension-lost` clears an MCP lease even while a call is in flight.
 */
function reduceSlot(slot: Slot, command: SlotCommand): SlotDecision {
  switch (command.type) {
    case 'expire':
      return { slot: expireSlot(slot, command.now), effect: 'ok' }
    case 'extension-lost':
      if (slot.kind === 'mcp') return { slot: { kind: 'free' }, effect: 'ok' }
      return { slot, effect: 'ok' }
    case 'acquire':
      return reduceAcquire(slot, command)
    case 'renew':
      return reduceRenew(slot, command)
    case 'release':
      return reduceRelease(slot, command)
    case 'classify-call':
      return reduceClassifyCall(slot, command)
    case 'arm-call':
      return reduceArmCall(slot, command)
    case 'finish-call':
      return { slot: finishCall(slot, command), effect: 'ok' }
    case 'begin-dsh':
      return reduceBeginDsh(slot, command.now)
    case 'finish-dsh':
      return { slot: finishDsh(slot), effect: 'ok' }
    default: {
      const _exhaustive: never = command
      return _exhaustive
    }
  }
}

function expireSlot(slot: Slot, now: number): Slot {
  if (slot.kind !== 'mcp') return slot
  if (slot.inflight) return slot
  if (now <= slot.renewBy) return slot
  return { kind: 'free' }
}

function reduceAcquire(slot: Slot, command: Extract<SlotCommand, { type: 'acquire' }>): SlotDecision {
  const current = expireSlot(slot, command.now)
  if (current.kind === 'dsh') return { slot: current, effect: 'busy' }
  if (current.kind === 'mcp') {
    if (current.clientId !== command.clientId) return { slot: current, effect: 'busy' }
    return {
      slot: {
        ...current,
        label: command.label,
        renewBy: command.now + command.ttl,
        dropAfterCall: false,
      },
      effect: 'leased',
    }
  }
  if (command.leaseId === undefined) throw new Error('acquire from a free slot needs a lease id')
  return {
    slot: {
      kind: 'mcp',
      leaseId: command.leaseId,
      clientId: command.clientId,
      label: command.label,
      renewBy: command.now + command.ttl,
      inflight: false,
      dropAfterCall: false,
    },
    effect: 'leased',
  }
}

function reduceRenew(slot: Slot, command: Extract<SlotCommand, { type: 'renew' }>): SlotDecision {
  const current = expireSlot(slot, command.now)
  if (current.kind !== 'mcp' || current.leaseId !== command.leaseId) {
    return { slot: current, effect: 'expired' }
  }
  return { slot: { ...current, renewBy: command.now + command.ttl }, effect: 'leased' }
}

function reduceRelease(slot: Slot, command: Extract<SlotCommand, { type: 'release' }>): SlotDecision {
  const current = expireSlot(slot, command.now)
  if (current.kind === 'free') return { slot: current, effect: 'released' }
  if (current.kind !== 'mcp' || current.leaseId !== command.leaseId) {
    return { slot: current, effect: 'mismatch' }
  }
  if (current.inflight) return { slot: { ...current, dropAfterCall: true }, effect: 'released' }
  return { slot: { kind: 'free' }, effect: 'released' }
}

function reduceClassifyCall(slot: Slot, command: Extract<SlotCommand, { type: 'classify-call' }>): SlotDecision {
  const current = expireSlot(slot, command.now)
  if (current.kind !== 'mcp' || current.leaseId !== command.leaseId) {
    return { slot: current, effect: 'expired' }
  }
  if (current.inflight) return { slot: current, effect: 'in-flight' }
  return { slot: current, effect: 'ready' }
}

function reduceArmCall(slot: Slot, command: Extract<SlotCommand, { type: 'arm-call' }>): SlotDecision {
  if (slot.kind !== 'mcp' || slot.leaseId !== command.leaseId) {
    return { slot, effect: 'expired' }
  }
  return {
    slot: {
      ...slot,
      inflight: true,
      renewBy: Math.max(slot.renewBy, command.now + command.timeout),
    },
    effect: 'armed',
  }
}

function finishCall(slot: Slot, command: Extract<SlotCommand, { type: 'finish-call' }>): Slot {
  if (slot.kind !== 'mcp' || slot.leaseId !== command.leaseId) return slot
  if (command.aborted || slot.dropAfterCall) return { kind: 'free' }
  return { ...slot, inflight: false, renewBy: command.now + command.ttl }
}

function reduceBeginDsh(slot: Slot, now: number): SlotDecision {
  const current = expireSlot(slot, now)
  if (current.kind === 'mcp') return { slot: current, effect: 'busy' }
  if (current.kind === 'free') return { slot: { kind: 'dsh', inflight: 1 }, effect: 'dsh-armed' }
  return { slot: { kind: 'dsh', inflight: current.inflight + 1 }, effect: 'dsh-armed' }
}

function finishDsh(slot: Slot): Slot {
  if (slot.kind !== 'dsh') return slot
  if (slot.inflight <= 1) return { kind: 'free' }
  return { kind: 'dsh', inflight: slot.inflight - 1 }
}

function isInflight(slot: Slot): boolean {
  if (slot.kind === 'dsh') return slot.inflight > 0
  if (slot.kind === 'mcp') return slot.inflight
  return false
}

function publicHolder(slot: Slot): PublicHolder | null {
  if (slot.kind === 'mcp') return { kind: 'mcp', label: slot.label, renewBy: slot.renewBy }
  if (slot.kind === 'dsh') return { kind: 'dsh', label: 'dsh' }
  return null
}

function requireLease(slot: Slot): LeaseView {
  if (slot.kind !== 'mcp') throw new Error('lease viewed without an MCP holder')
  return {
    leaseId: slot.leaseId,
    clientId: slot.clientId,
    label: slot.label,
    renewBy: slot.renewBy,
  }
}

function busyFailure(slot: Slot): GateFailure {
  const holder = publicHolder(slot)
  const label = holder?.label ?? 'unknown'
  const renewBy = holder?.renewBy
  const message = renewBy === undefined
    ? `browser held by ${label}`
    : `browser held by ${label} until ${String(renewBy)}`
  if (holder === null) return { ok: false, code: 'busy', message }
  return { ok: false, code: 'busy', message, holder }
}

function toolFailure(error: unknown): McpFailure | undefined {
  if (!(error instanceof Error) || error.name !== 'BridgeToolError') return undefined
  if (!('code' in error) || typeof error.code !== 'string' || error.code === '') return undefined
  return { ok: false, code: error.code, message: error.message }
}
