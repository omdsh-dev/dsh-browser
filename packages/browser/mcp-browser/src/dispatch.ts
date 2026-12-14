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
  const translated = translateGroupedCall(tool.name, args)
  if ('error' in translated) return { isError: true, text: translated.error }
  const name: Phase1ToolName = translated.name
  const ready = await ensureLease(client, session)
  if (ready !== undefined) return fail(ready)
  const leaseId = session.leaseId
  if (leaseId === undefined) return { isError: true, text: 'lease expired' }
  const called = await client.call(leaseId, name, translated.args, signal, timeoutMs)
  if (!called.ok && called.code === 'lease-expired') {
    delete session.leaseId
    const again = await ensureLease(client, session)
    if (again !== undefined) return fail(again)
    const retriedId = session.leaseId
    if (retriedId === undefined) return { isError: true, text: 'lease expired' }
    return toReply(await client.call(retriedId, name, translated.args, signal, timeoutMs))
  }
  return toReply(called)
}

/** Map grouped public tools onto the extension wire operations. */
function translateGroupedCall(
  name: string,
  args: Record<string, unknown>,
): { name: Phase1ToolName; args: Record<string, unknown> } | { error: string } {
  if (name === 'browser_navigate') {
    const action = args.action === undefined ? 'goto' : args.action
    if (action === 'goto') {
      if (typeof args.url !== 'string' || args.url.trim() === '') return { error: 'goto requires url' }
      return { name: 'browser_navigate', args: { url: args.url } }
    }
    if (args.url !== undefined) return { error: 'Only goto accepts url.' }
    if (action === 'back') return { name: 'browser_back', args: {} }
    if (action === 'forward') return { name: 'browser_forward', args: {} }
    if (action === 'reload') return { name: 'browser_reload', args: {} }
    return { error: 'Unknown navigation action.' }
  }
  if (name === 'browser_tabs') {
    const action = args.action
    if (action !== 'open' && args.url !== undefined) return { error: 'Only open accepts url.' }
    if (action !== 'follow' && action !== 'close' && args.tabId !== undefined) return { error: 'Unexpected tabId.' }
    if (action !== 'open' && action !== 'follow' && args.activate !== undefined) return { error: 'Unexpected activate.' }
    if (action === 'list') return { name: 'browser_list_tabs', args: {} }
    if (action === 'open') {
      if (typeof args.url !== 'string' || args.url.trim() === '') return { error: 'open requires url' }
      return {
        name: 'browser_open_tab',
        args: {
          url: args.url,
          ...args.activate !== undefined ? { active: args.activate } : {},
        },
      }
    }
    if (action === 'follow' || action === 'close') {
      if (typeof args.tabId !== 'number' || !Number.isSafeInteger(args.tabId) || args.tabId < 0) {
        return { error: 'Use a tabId from browser_tabs list.' }
      }
      return {
        name: action === 'close' ? 'browser_close_tab' : 'browser_follow_tab',
        args: {
          tabId: args.tabId,
          ...args.activate !== undefined ? { activate: args.activate } : {},
        },
      }
    }
    return { error: 'Unknown tab action.' }
  }
  if (!isPhase1ToolName(name)) return { error: 'unknown tool' }
  return { name, args }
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
