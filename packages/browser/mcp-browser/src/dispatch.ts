/**
 * Turn an MCP tool call into gate ops.
 * The heartbeat renews. It does not acquire. A dead process must not take the browser back on a timer.
 *
 * @module
 */

import type { GateClient } from './gate-client.ts'
import { MCP_TOOLS, type McpToolSpec } from './tools.ts'
import {
  isPhase1ToolName,
  type ClientId,
  type GateFailure,
  type LeaseId,
  type McpFailure,
  type Phase1ToolName,
} from './types.ts'

export interface McpSession {
  clientId: ClientId
  label: string
  leaseId?: LeaseId
}

export interface ToolReply {
  isError: boolean
  text: string
}

/**
 * Run one registered tool. Browser tools omit `sessionId` because `GateClient.call` has no session field.
 * @param client - the host gate.
 * @param session - this process's client id and current lease id.
 * @param toolName - MCP tool name.
 * @param args - tool arguments.
 * @param signal - cancelled when the IDE aborts the call.
 * @param timeoutMs - per-call budget.
 */
export async function dispatchTool(
  client: GateClient,
  session: McpSession,
  toolName: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<ToolReply> {
  const tool = MCP_TOOLS.find((item) => item.name === toolName)
  if (tool === undefined) return { isError: true, text: 'unknown tool' }
  if (tool.name === 'browser_lease_status') {
    const status = await client.status()
    return { isError: false, text: JSON.stringify(status) }
  }
  if (tool.name === 'browser_lease_acquire') {
    const acquired = await client.acquire(session.clientId, session.label)
    if (!acquired.ok) return fail(acquired)
    session.leaseId = acquired.lease.leaseId
    return { isError: false, text: `lease held by ${session.label}` }
  }
  if (tool.name === 'browser_lease_release') return release(client, session)
  if (!tool.requiresLease || !isPhase1ToolName(tool.name)) return { isError: true, text: 'unknown tool' }
  const name: Phase1ToolName = tool.name
  const ready = await ensureLease(client, session)
  if (ready !== undefined) return fail(ready)
  const leaseId = session.leaseId
  if (leaseId === undefined) return { isError: true, text: 'lease expired' }
  const called = await client.call(leaseId, name, args, signal, timeoutMs)
  if (!called.ok && called.code === 'lease-expired') {
    delete session.leaseId
    const again = await ensureLease(client, session)
    if (again !== undefined) return fail(again)
    const retriedId = session.leaseId
    if (retriedId === undefined) return { isError: true, text: 'lease expired' }
    return toReply(await client.call(retriedId, name, args, signal, timeoutMs))
  }
  return toReply(called)
}

async function release(client: GateClient, session: McpSession): Promise<ToolReply> {
  if (session.leaseId === undefined) return { isError: false, text: 'no lease' }
  const released = await client.release(session.leaseId)
  if (!released.ok && released.code !== 'lease-expired') return fail(released)
  delete session.leaseId
  return { isError: false, text: 'lease released' }
}

async function ensureLease(client: GateClient, session: McpSession): Promise<McpFailure | undefined> {
  if (session.leaseId !== undefined) return undefined
  const acquired = await client.acquire(session.clientId, session.label)
  if (!acquired.ok) return acquired
  session.leaseId = acquired.lease.leaseId
  return undefined
}

function fail(failure: GateFailure | McpFailure): ToolReply {
  return { isError: true, text: failure.message }
}

function toReply(result: { ok: true; result: unknown } | McpFailure): ToolReply {
  if (!result.ok) return fail(result)
  return { isError: false, text: textOf(result.result) }
}

function textOf(result: unknown): string {
  if (typeof result === 'object' && result !== null && 'text' in result && typeof result.text === 'string') {
    return result.text
  }
  return JSON.stringify(result)
}

/** @param name - tool name. @returns the spec when that tool needs a lease. */
export function leasedTool(name: string): McpToolSpec | undefined {
  return MCP_TOOLS.find((tool) => tool.name === name && tool.requiresLease)
}
