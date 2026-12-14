/**
 * Model-facing browser tools. Every tool executes by dispatching a `tool.call`
 * over the bridge to the connected extension, which performs the action in the
 * user's explicitly controlled tab and returns a pure-text result.
 *
 * The browser tool surface uses structured text by design:
 * `browser_snapshot` renders the page as structured text with a numbered
 * interactive inventory, and every other tool addresses elements by that
 * inventory's stable index. Results are single `{ text }` objects rendered as
 * one text ContentBlock.
 *
 * @module
 */

import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { browserOperation, TOOL_ACTIONS } from './tool-actions.ts'

/** The bridge call surface browser tools need. `BrowserGate` implements the same shape. */
export interface BrowserToolBridge {
  requestTool(
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    timeoutMs?: number,
    sessionId?: string,
  ): Promise<unknown>
}

/** Options resolved from plugin config before tool registration. */
export interface BrowserToolsOptions {
  /** Effective capabilities of the authenticated extension. */
  debuggerInput?: boolean
  pageContent?: boolean
  /** Per-tool-call budget in ms (also the bridge's default). */
  toolTimeoutMs: number
  /** Upper bound on one snapshot's rendered characters. */
  snapshotMaxChars: number
  /** Upper bound on interactive inventory items per snapshot. */
  maxInteractiveItems: number
}

/** Canonical tool result: one text payload. */
interface TextResult {
  text: string
}

/**
 * Build the shared dispatcher every browser tool (baseline and devtools) uses
 * to reach the extension: session-scoped when the Agent is known.
 * @param bridge - the authenticated bridge server.
 * @param toolTimeoutMs - per-call budget.
 * @returns a dispatcher returning the canonical `{ text }` result.
 */
export function createBrowserToolCall(
  bridge: BrowserToolBridge,
  toolTimeoutMs: number,
): (exec: Pick<ToolRunContext, 'agent' | 'signal'>, name: string, args: Record<string, unknown>) => Promise<TextResult> {
  return async (exec, name, args) => {
    const sessionId = exec.agent === undefined ? undefined : String(exec.agent.id)
    const result = sessionId === undefined
      ? await bridge.requestTool(name, args, exec.signal, toolTimeoutMs)
      : await bridge.requestTool(name, args, exec.signal, toolTimeoutMs, sessionId)
    return normalizeTextResult(result, name)
  }
}

/** Output contract shared by every browser tool. */
const TEXT_OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: { text: { type: 'string', required: true } },
  },
  render: (_args: unknown, value: unknown) => {
    const result = value as TextResult
    return [{ type: 'text' as const, text: result.text }]
  },
} as const

// Target syntax is shared in browserPrompt rather than repeated per tool.
const FRAME_PARAMETER = { type: 'number' } as const
const TARGET = {
  ref: { type: 'string' },
  index: { type: 'number' },
  selector: { type: 'string' },
  frame: FRAME_PARAMETER,
} as const
const MODIFIERS_PARAMETER = {
  type: 'array' as const,
  items: { type: 'string' as const, enum: ['Alt', 'Control', 'Meta', 'Shift'] },
}
const TRUSTED_PARAMETER = {
  type: 'boolean' as const,
  description: 'Auto unless set. True native, false synthetic.',
}

/** Public browser tools. Grouped actions dispatch to distinct extension operations. */
export const BROWSER_TOOL_NAMES = [
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_press',
  'browser_scroll',
  'browser_navigate',
  'browser_tabs',
  'browser_open_window',
  'browser_get_text',
  'browser_wait',
  'browser_clipboard',
  'browser_upload',
] as const

/**
 * Register the browser tools on `ctx.tools`. Disposers are returned for the
 * caller's effect to own; each tool's cooperative timeout budget is declared
 * so `@deepseek-ai/dsh-timeout-policy` can enforce it, and every execute
 * forwards `exec.signal` into the bridge call (abort settles it).
 *
 * @param ctx - Cordis context with the tools service.
 * @param bridge - the authenticated bridge server.
 * @param options - resolved tool budgets.
 * @returns disposers keyed by tool name.
 */
export function registerBrowserTools(
  ctx: Context,
  bridge: BrowserToolBridge,
  options: BrowserToolsOptions,
): Map<string, () => void> {
  const disposers = new Map<string, () => void>()
  const call = createBrowserToolCall(bridge, options.toolTimeoutMs)

  for (const tool of defineTools(call, options)) {
    disposers.set(tool.name, ctx.tools.register(tool))
  }
  return disposers
}

/** Normalize the extension's result payload to the canonical `{ text }` shape. */
function normalizeTextResult(result: unknown, name: string): TextResult {
  if (typeof result === 'object' && result !== null && typeof (result as { text?: unknown }).text === 'string') {
    return { text: (result as { text: string }).text }
  }
  return { text: `${name} returned no text: ${JSON.stringify(result)}` }
}

interface Call {
  (exec: Pick<ToolRunContext, 'agent' | 'signal'>, name: string, args: Record<string, unknown>): Promise<TextResult>
}

function requireUrl(url: unknown): string {
  if (typeof url !== 'string' || !URL.canParse(url) || !/^https?:\/\//i.test(url)) {
    throw new Error('A complete HTTP(S) url is required.')
  }
  return url
}

/** The browser tool set, model-perspective contracts only (no transport vocabulary). */
function defineTools(call: Call, options: BrowserToolsOptions): ToolDefinition[] {
  const native = options.debuggerInput === true
  const read = options.pageContent !== false
  const snapshot = (): ToolDefinition => defineTool({
    name: 'browser_snapshot',
    description: 'Read refs and content. CSS region, delta changes or element query.',
    parameters: {
      delta: { type: 'boolean' },
      region: { type: 'string' },
      frame: FRAME_PARAMETER,
      query: {
        type: 'object',
        additionalProperties: false,
        description: 'Text substring or CSS selector, never both.',
        properties: {
          text: { type: 'string' },
          selector: { type: 'string' },
          role: { type: 'string' },
          includeHidden: { type: 'boolean' },
          limit: { type: 'number', description: '1-30, default 10.' },
        },
      },
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      // Accept legacy spellings without advertising duplicate parameters.
      const a = args as {
        delta?: boolean
        includeDiff?: boolean
        region?: string
        selector?: string
        frame?: number
        query?: Record<string, unknown>
      }
      const delta = a.includeDiff === true ? true : a.delta
      const region = a.region || a.selector
      return call(exec, 'browser_snapshot', {
        ...delta !== undefined ? { delta } : {},
        ...region !== undefined ? { region } : {},
        ...a.frame !== undefined ? { frame: a.frame } : {},
        ...a.query !== undefined ? { query: a.query } : {},
      })
    },
  })

  const click = (): ToolDefinition => defineTool({
    name: 'browser_click',
    description: 'Click 1-3 times. Default left.',
    parameters: {
      ...TARGET,
      button: { type: 'string', enum: ['left', 'right', 'middle'] },
      clicks: { type: 'number' },
      modifiers: MODIFIERS_PARAMETER,
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => call(exec, 'browser_click', args as Record<string, unknown>),
  })

  const type = (): ToolDefinition => defineTool({
    name: 'browser_type',
    description: 'Type at target/focus. submit sends Enter.',
    parameters: {
      ...TARGET,
      text: { type: 'string', required: true },
      replace: { type: 'boolean' },
      submit: { type: 'boolean' },
      mode: { type: 'string', enum: native ? ['auto', 'insert', 'keystrokes'] : ['auto', 'insert'] },
      ...native ? { trusted: TRUSTED_PARAMETER } : {},
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => call(exec, 'browser_type', args as Record<string, unknown>),
  })

  const press = (): ToolDefinition => defineTool({
    name: 'browser_press',
    description: 'Key/chord (Cmd+A). Optional target, repeat 1-100.',
    parameters: {
      key: { type: 'string', required: true },
      ...TARGET,
      modifiers: MODIFIERS_PARAMETER,
      action: { type: 'string', enum: ['press', 'down', 'up'] },
      repeat: { type: 'number' },
      ...native ? { trusted: TRUSTED_PARAMETER } : {},
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => call(exec, 'browser_press', args as Record<string, unknown>),
  })

  const scroll = (): ToolDefinition => defineTool({
    name: 'browser_scroll',
    description: 'Scroll up/down by pixels or jump.',
    parameters: {
      direction: { type: 'string', required: true, enum: ['up', 'down', 'top', 'bottom'] },
      amount: { type: 'number' },
      frame: FRAME_PARAMETER,
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => call(exec, 'browser_scroll', args as Record<string, unknown>),
  })

  const navigate = (): ToolDefinition => defineTool({
    name: 'browser_navigate',
    description: 'Navigate. Default goto needs HTTP(S) url.',
    parameters: {
      action: { type: 'string', enum: Object.keys(TOOL_ACTIONS.browser_navigate) },
      url: { type: 'string' },
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const { action = 'goto', url } = args
      const operation = browserOperation('browser_navigate', action)
      if (!operation) throw new Error('Unknown navigation action.')
      if (action === 'goto') return call(exec, operation, { url: requireUrl(url) })
      if (url !== undefined) throw new Error('Only goto accepts url.')
      return call(exec, operation, {})
    },
  })

  const tabs = (): ToolDefinition => defineTool({
    name: 'browser_tabs',
    description: 'Open HTTP(S) url or follow/close by listed tabId. Never guess IDs.',
    parameters: {
      action: { type: 'string', required: true, enum: Object.keys(TOOL_ACTIONS.browser_tabs) },
      url: { type: 'string' },
      tabId: { type: 'number' },
      activate: { type: 'boolean', description: 'Focus. Default true only for open.' },
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const { action, url, tabId, activate } = args
      const operation = browserOperation('browser_tabs', action)
      if (!operation) throw new Error('Unknown tab action.')
      if (action !== 'open' && url !== undefined) throw new Error('Only open accepts url.')
      if (action !== 'follow' && action !== 'close' && tabId !== undefined) throw new Error('Unexpected tabId.')
      if (action !== 'open' && action !== 'follow' && activate !== undefined) throw new Error('Unexpected activate.')
      if (action === 'list') return call(exec, operation, {})
      if (action === 'open') {
        return call(exec, operation, { url: requireUrl(url), ...activate !== undefined ? { active: activate } : {} })
      }
      if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 0) {
        throw new Error('Use a tabId from browser_tabs list.')
      }
      return call(exec, operation, { tabId, ...activate !== undefined ? { activate } : {} })
    },
  })

  const clipboard = (): ToolDefinition => defineTool({
    name: 'browser_clipboard',
    description: native ? 'Write clipboard or paste. Event needs text (default), system uses shortcut.'
      : 'Write clipboard or paste text (+ HTML).',
    parameters: {
      action: { type: 'string', required: true, enum: ['write', 'paste'] },
      text: { type: 'string' },
      html: { type: 'string' },
      ...TARGET,
      ...native ? { method: { type: 'string' as const, enum: ['event', 'system'] } } : {},
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => call(exec, 'browser_clipboard', args as Record<string, unknown>),
  })

  const upload = (): ToolDefinition => defineTool({
    name: 'browser_upload',
    description: 'Attach absolute paths to file input.',
    parameters: {
      ...TARGET,
      paths: {
        type: 'array',
        required: true,
        items: { type: 'string' },
      },
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const a = args as { ref?: string; index?: number; selector?: string; frame?: number; paths: string[] }
      // Validate on the host: the page reports a failed attach as a generic
      // upload error, and a missing path would look like success otherwise.
      for (const path of a.paths) {
        if (!isAbsolute(path)) {
          throw new Error(`browser_upload needs absolute paths; "${path}" is relative.`)
        }
        let stats
        try {
          stats = statSync(path)
        } catch {
          throw new Error(`browser_upload: "${path}" does not exist or is not readable by this host.`)
        }
        if (!stats.isFile()) throw new Error(`browser_upload: "${path}" is not a regular file.`)
      }
      return call(exec, 'browser_upload', {
        ...a.ref !== undefined ? { ref: a.ref } : {},
        ...a.index !== undefined ? { index: a.index } : {},
        ...a.selector !== undefined ? { selector: a.selector } : {},
        ...a.frame !== undefined ? { frame: a.frame } : {},
        paths: a.paths,
      })
    },
  })

  const openWindow = (): ToolDefinition => defineTool({
    name: 'browser_open_window',
    description: 'Open and control HTTP(S) url in a new window. Prefer browser_tabs for a tab.',
    parameters: {
      url: { type: 'string', required: true },
      focused: { type: 'boolean', description: 'Default true.' },
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const a = args as { url: string; focused?: boolean }
      return call(exec, 'browser_open_window', {
        url: requireUrl(a.url),
        ...a.focused !== undefined ? { focused: a.focused } : {},
      })
    },
  })

  const getText = (): ToolDefinition => defineTool({
    name: 'browser_get_text',
    description: 'Extract page or element text.',
    parameters: {
      selector: { type: 'string' },
      frame: FRAME_PARAMETER,
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const a = args as { selector?: string; frame?: number }
      return call(exec, 'browser_get_text', {
        ...a.selector !== undefined ? { selector: a.selector } : {},
        ...a.frame !== undefined ? { frame: a.frame } : {},
      })
    },
  })

  const wait = (): ToolDefinition => defineTool({
    name: 'browser_wait',
    description: 'Wait for stable DOM + ms.',
    parameters: {
      ms: { type: 'number' },
      frame: FRAME_PARAMETER,
    },
    timeoutMs: options.toolTimeoutMs,
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const a = args as { ms?: number; frame?: number }
      return call(exec, 'browser_wait', {
        ...a.ms !== undefined ? { ms: a.ms } : {},
        ...a.frame !== undefined ? { frame: a.frame } : {},
      })
    },
  })

  return [
    ...read ? [snapshot()] : [],
    click(),
    type(),
    press(),
    scroll(),
    navigate(),
    tabs(),
    openWindow(),
    ...read ? [getText()] : [],
    wait(),
    clipboard(),
    ...native ? [upload()] : [],
  ]
}
