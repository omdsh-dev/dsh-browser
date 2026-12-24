/**
 * Normalize BrowserUse-aligned model calls onto the extension's internal names.
 *
 * The model sees `browser_press_key`, `browser_tabs`, refs, and Cursor-style
 * snapshot flags. Dispatch, approvals, and existing tests keep the internal
 * action names. Old names remain accepted so internal callers do not break.
 *
 * @module
 */

import { parseElementRef } from '../shared/element-ref.ts'
import type { ToolAnswer, ToolCall } from './tools.ts'

const NAME_ALIASES: Record<string, string> = {
  browser_fill: 'browser_type',
  browser_press_key: 'browser_press',
  browser_navigate_back: 'browser_back',
  browser_take_screenshot: 'browser_screenshot',
}

const REF_KEYS = ['ref', 'startRef', 'endRef', 'targetRef'] as const

/** Rewrite one model call into the internal dispatch shape. */
export function normalizeBrowserCall(call: ToolCall): ToolCall | ToolAnswer {
  const args = { ...call.args }
  const tabs = expandTabs(call.name, args)
  if (tabs !== undefined && 'ok' in tabs) return tabs
  const name = tabs?.name ?? NAME_ALIASES[call.name] ?? call.name
  const nextArgs = tabs?.args ?? args

  for (const key of REF_KEYS) {
    const parsed = parseElementRef(nextArgs[key])
    if (parsed === undefined) continue
    const frame = nextArgs.frame
    if (frame !== undefined && frame !== parsed.frameId) {
      return bad(`ref ${String(nextArgs[key])} belongs to frame ${parsed.frameId}, not frame ${String(frame)}.`)
    }
    nextArgs.frame = parsed.frameId
    if (key === 'ref') nextArgs.index = parsed.id
    if (key === 'startRef') nextArgs.startIndex = parsed.id
    if (key === 'endRef') nextArgs.endIndex = parsed.id
    if (key === 'targetRef') nextArgs.index = parsed.id
  }

  if (name === 'browser_snapshot') {
    if (nextArgs.includeDiff === true) nextArgs.delta = true
    if (typeof nextArgs.selector === 'string' && nextArgs.selector !== '' && nextArgs.region === undefined) {
      nextArgs.region = nextArgs.selector
    }
  }
  if (name === 'browser_click' && nextArgs.doubleClick === true) nextArgs.action = 'dblclick'
  if (call.name === 'browser_fill') {
    nextArgs.clear = true
    nextArgs.replace = true
  }
  if (name === 'browser_type') {
    if (nextArgs.clear === true) nextArgs.replace = true
    if (nextArgs.slowly === true) nextArgs.mode = 'keystrokes'
  }
  if (name === 'browser_scroll') {
    if (typeof nextArgs.deltaY === 'number' && nextArgs.direction === undefined) {
      nextArgs.direction = nextArgs.deltaY < 0 ? 'up' : 'down'
      nextArgs.amount = Math.abs(nextArgs.deltaY)
    } else if (typeof nextArgs.deltaX === 'number' && nextArgs.direction === undefined) {
      nextArgs.direction = nextArgs.deltaX < 0 ? 'up' : 'down'
      nextArgs.amount = Math.abs(nextArgs.deltaX)
    }
  }
  return { ...call, name, args: nextArgs }
}

function expandTabs(
  name: string,
  args: Record<string, unknown>,
): { name: string; args: Record<string, unknown> } | ToolAnswer | undefined {
  if (name !== 'browser_tabs') return undefined
  const action = args.action
  if (action === 'list') return { name: 'browser_list_tabs', args: {} }
  if (action === 'new' || action === 'open') {
    return {
      name: 'browser_open_tab',
      args: {
        ...(typeof args.url === 'string' ? { url: args.url } : {}),
        ...(args.active !== undefined ? { active: args.active } : {}),
      },
    }
  }
  if (action === 'close' || action === 'select' || action === 'follow') {
    const tabId = args.tabId
    if (typeof tabId !== 'number') return bad('browser_tabs close/select/follow requires tabId from a previous list.')
    return {
      name: action === 'close' ? 'browser_close_tab' : 'browser_follow_tab',
      args: {
        tabId,
        ...((action === 'select' || action === 'follow') && args.activate !== undefined ? { activate: args.activate } : {}),
      },
    }
  }
  return bad('browser_tabs action must be list, open, new, close, follow, or select.')
}

function bad(message: string): ToolAnswer {
  return { ok: false, error: { code: 'bad-args', message } }
}
