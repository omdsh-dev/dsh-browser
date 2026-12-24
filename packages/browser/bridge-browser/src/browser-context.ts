/**
 * Model-facing browser page context injected after an explicit tab handoff.
 *
 * The extension captures the page immediately after the user chooses to
 * follow it. A live Agent receives that snapshot at once; a deferred session
 * keeps only its newest snapshot until `agent/created` publishes the
 * Agent. Live inboxes also keep only the newest unclaimed browser snapshot.
 * Injection deliberately does not wake an idle Agent — the snapshot is
 * claimed together with the user's next message.
 *
 * @module
 */

import type { Agent, AgentRegistry } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type ContextFormed, type UserMessage } from '@deepseek-ai/dsh-llm'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Followed-tab browser page snapshot owned by bridge-browser. */
    'browser-context': {
      kind: 'browser-context'
    } & ContextFormed
  }
}

/** MessageSource.kind for snapshot supersession and transcript presentation. */
export const BROWSER_CONTEXT_KIND = 'browser-context' as const

/** Bound orphaned provisional sessions while retaining normal recent tabs. */
const DEFAULT_MAX_PENDING = 32

const FOLLOW_SNAPSHOT_PREAMBLE =
  'User followed this tab. Reuse this browser_snapshot and its indices/refs unless context is missing.'

const NAMED_SNAPSHOT_GUIDANCE =
  'Reuse this browser_snapshot and its indices/refs unless context is missing.'

/** Build one immutable context message from a captured browser snapshot. */
export function createBrowserSnapshotMessage(snapshot: string, preamble?: string): UserMessage {
  const custom = preamble?.trim()
  const isNamed = custom !== undefined && custom !== ''
  const text = isNamed
    ? [custom, NAMED_SNAPSHOT_GUIDANCE, snapshot].join('\n\n')
    : [FOLLOW_SNAPSHOT_PREAMBLE, snapshot].join('\n\n')
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: {
      kind: BROWSER_CONTEXT_KIND,
      form: 'snapshot',
      sections: [{ name: isNamed ? 'browser-named-page' : 'browser-page', text }],
    },
  })
}

/** One snapshot waiting for its Agent, with the reason it was captured. */
interface PendingBrowserSnapshot {
  snapshot: string
  preamble?: string
}

interface PendingSessionSnapshots {
  follow?: PendingBrowserSnapshot
  named: PendingBrowserSnapshot[]
}

const MAX_NAMED_PER_SESSION = 8

/** Supersede pending follow-tab context while preserving explicit `@` page reads. */
function injectLatestSnapshot(agent: Agent, pending: PendingBrowserSnapshot): void {
  if (pending.preamble === undefined) {
    for (const message of agent.inbox.nextStep) {
      if (message.source.kind === BROWSER_CONTEXT_KIND
        && message.source.form === 'snapshot'
        && message.source.sections?.some(section => section.name === 'browser-page')) {
        agent.inbox.remove(message.id)
      }
    }
  }
  agent.inject(createBrowserSnapshotMessage(pending.snapshot, pending.preamble))
}

/** Deliver followed-page snapshots to live or not-yet-materialized Agents. */
export class BrowserContextInjector {
  private readonly pending = new Map<string, PendingSessionSnapshots>()

  constructor(
    private readonly agents: Pick<AgentRegistry, 'get'>,
    private readonly maxPending = DEFAULT_MAX_PENDING,
  ) {
    if (!Number.isInteger(maxPending) || maxPending < 1) {
      throw new Error('browser context maxPending must be a positive integer')
    }
  }

  /** Inject now when possible; otherwise retain pending snapshots per session. */
  inject(sessionId: string, snapshot: string, preamble?: string): 'injected' | 'queued' {
    const trimmed = preamble?.trim()
    const pending: PendingBrowserSnapshot = trimmed === undefined || trimmed === ''
      ? { snapshot }
      : { snapshot, preamble: trimmed }
    const agent = this.agents.get(sessionId as Parameters<AgentRegistry['get']>[0])
    if (agent !== undefined) {
      this.pending.delete(sessionId)
      injectLatestSnapshot(agent, pending)
      return 'injected'
    }

    const existing = this.pending.get(sessionId) ?? { named: [] }
    if (pending.preamble === undefined) {
      existing.follow = pending
    } else {
      existing.named.push(pending)
      if (existing.named.length > MAX_NAMED_PER_SESSION) {
        existing.named.splice(0, existing.named.length - MAX_NAMED_PER_SESSION)
      }
    }
    // Refresh insertion order when the same provisional session receives another snapshot.
    this.pending.delete(sessionId)
    while (this.pending.size >= this.maxPending) {
      const oldest = this.pending.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.pending.delete(oldest)
    }
    this.pending.set(sessionId, existing)
    return 'queued'
  }

  /** Flush one provisional session at the supported Agent startup boundary. */
  activate(agent: Agent): boolean {
    const sessionId = String(agent.id)
    const entry = this.pending.get(sessionId)
    if (entry === undefined) return false
    if (entry.follow !== undefined) injectLatestSnapshot(agent, entry.follow)
    for (const named of entry.named) injectLatestSnapshot(agent, named)
    this.pending.delete(sessionId)
    return true
  }
}
