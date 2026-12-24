/**
 * Ask the background to paste in the page world.
 *
 * Feishu reads `clipboardData` from its own paste handler. A ClipboardEvent
 * built in the content-script world can be invisible to that handler, so the
 * isolated dispatch is only the unit-test fallback.
 *
 * @module
 */

import { dispatchPaste } from './paste.ts'

const PASTE_ATTR = 'data-dsh-paste'

/** Paste plain text at `target` so the page's own paste handler can read it. */
export async function dispatchPageVisiblePaste(target: Element, text: string): Promise<boolean> {
  if (!canAskPageWorld()) return dispatchPaste(target, { text })
  const token = crypto.randomUUID().replaceAll('-', '')
  target.setAttribute(PASTE_ATTR, token)
  try {
    const answer = await chrome.runtime.sendMessage({
      type: 'DSH_PAGE_PASTE',
      token,
      text,
    }) as { ok?: unknown; accepted?: unknown } | undefined
    if (answer?.ok === true) return answer.accepted === true
  } catch {
    // Fall through when the page-world hop fails.
  } finally {
    target.removeAttribute(PASTE_ATTR)
  }
  return dispatchPaste(target, { text })
}

function canAskPageWorld(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function'
}
