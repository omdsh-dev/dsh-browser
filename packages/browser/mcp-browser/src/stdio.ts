/**
 * Stdio session lifetime.
 *
 * `serve` registers tools, renews a held lease, and releases it when `connect` resolves.
 * The renew timer calls `renew` only. It does not call `acquire`.
 *
 * @module
 */

import type { GateClient } from './gate-client.ts'
import { dispatchTool, type McpSession, type ToolReply } from './dispatch.ts'
import { MCP_TOOLS } from './tools.ts'
import { MCP_LEASE_RENEW_MS } from './types.ts'

export interface McpHost {
  register(
    name: string,
    description: string,
    inputSchema: Record<string, unknown>,
    handler: (args: Record<string, unknown>, signal: AbortSignal) => Promise<ToolReply>,
  ): void
  /** Resolves when the IDE closes the stdio streams. */
  connect(): Promise<void>
}

export interface ServeDeps {
  client: GateClient
  session: McpSession
  host: McpHost
  timeoutMs: number
  renewMs?: number
}

/**
 * Register tools, renew while a lease id is set, and release when `connect` returns.
 * @param deps - gate client, this process's session, and the MCP host.
 */
export async function serve(deps: ServeDeps): Promise<void> {
  const beat = new LeaseHeartbeat(deps.client, deps.session, deps.renewMs ?? MCP_LEASE_RENEW_MS)
  beat.start()
  for (const tool of MCP_TOOLS) {
    deps.host.register(tool.name, tool.description, tool.inputSchema, (args, signal) => {
      return dispatchTool(deps.client, deps.session, tool.name, args, signal, deps.timeoutMs)
    })
  }
  try {
    await deps.host.connect()
  } finally {
    beat.stop()
    const leaseId = deps.session.leaseId
    if (leaseId !== undefined) {
      delete deps.session.leaseId
      try {
        await deps.client.release(leaseId)
      } catch (error: unknown) {
        // The lease expires on its own when the host is gone.
        reportLeaseError('release', error)
      }
    }
  }
}

export class LeaseHeartbeat {
  private timer: ReturnType<typeof setInterval> | undefined
  private renewing = false
  private readonly client: GateClient
  private readonly session: McpSession
  private readonly intervalMs: number

  constructor(client: GateClient, session: McpSession, intervalMs: number) {
    this.client = client
    this.session = session
    this.intervalMs = intervalMs
  }

  start(): void {
    this.stop()
    const timer = setInterval(() => { void this.tick() }, this.intervalMs)
    timer.unref?.()
    this.timer = timer
  }

  stop(): void {
    if (this.timer === undefined) return
    clearInterval(this.timer)
    this.timer = undefined
  }

  private async tick(): Promise<void> {
    const leaseId = this.session.leaseId
    if (leaseId === undefined || this.renewing) return
    this.renewing = true
    try {
      const renewed = await this.client.renew(leaseId)
      if (!renewed.ok) {
        // Clear only the lease that failed; keep the timer so a later acquire
        // is renewed without waiting for process restart.
        if (this.session.leaseId === leaseId) delete this.session.leaseId
      }
    } catch (error: unknown) {
      reportLeaseError('renew', error)
    } finally {
      this.renewing = false
    }
  }
}

function reportLeaseError(op: 'renew' | 'release', error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error)
  process.stderr.write(`dsh-browser-mcp: lease ${op} failed: ${detail}\n`)
}
