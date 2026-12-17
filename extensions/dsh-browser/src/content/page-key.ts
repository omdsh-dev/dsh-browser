/**
 * Ask the background to press a key in the page world.
 *
 * Page listeners cannot see `keyCode` defined on a content-script event.
 * When the extension runtime is absent (unit tests), the isolated dispatch
 * remains the fallback.
 *
 * @module
 */

import { dispatchSyntheticKey, syntheticKeyStroke, type DispatchKeyOptions } from '../shared/keyboard.ts'

const KEY_ATTR = 'data-dsh-key'

/** Press one key on `target` so page scripts observe `keyCode`/`which`. */
export async function dispatchPageVisibleKey(
  target: EventTarget,
  key: string,
  options: DispatchKeyOptions = {},
): Promise<boolean> {
  if (!(target instanceof Element) || !canAskPageWorld()) {
    return dispatchSyntheticKey(target, key, options)
  }
  const token = crypto.randomUUID().replaceAll('-', '')
  target.setAttribute(KEY_ATTR, token)
  try {
    const stroke = syntheticKeyStroke(key)
    const modifiers = options.modifiers ?? []
    const answer = await chrome.runtime.sendMessage({
      type: 'DSH_PAGE_KEY',
      token,
      key: stroke.key,
      code: stroke.code,
      keyCode: stroke.keyCode,
      modifiers,
      keydown: options.keydown !== false,
      keyup: options.keyup !== false,
    }) as { ok?: unknown; accepted?: unknown } | undefined
    if (answer?.ok === true) return answer.accepted !== false
  } catch {
    // Fall through to the isolated dispatch when the page-world hop fails.
  } finally {
    target.removeAttribute(KEY_ATTR)
  }
  return dispatchSyntheticKey(target, key, options)
}

function canAskPageWorld(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function'
}
