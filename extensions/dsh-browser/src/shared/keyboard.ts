/**
 * Synthetic keyboard events for content-script actions.
 *
 * React (and classic TodoMVC) often gate on `keyCode`/`which`/`code`, not just
 * `key`. Trusted CDP input already sends those fields; the synthetic path must
 * match so Enter/submit works without a debugger attachment.
 *
 * @module
 */

/** Minimal stroke description shared with content-script key dispatch. */
export interface SyntheticKeyStroke {
  key: string
  code: string
  keyCode: number
}

const NAMED: Readonly<Record<string, SyntheticKeyStroke>> = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
  ' ': { key: ' ', code: 'Space', keyCode: 32 },
}

const ALIASES: Readonly<Record<string, string>> = {
  return: 'Enter',
  enter: 'Enter',
  esc: 'Escape',
  escape: 'Escape',
  space: ' ',
  spacebar: ' ',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
}

/**
 * Resolve a model-facing key name into DOM KeyboardEvent fields.
 * Unknown names fall back to `{ key, code: key, keyCode: 0 }` so callers still
 * dispatch something observable.
 */
export function syntheticKeyStroke(key: string): SyntheticKeyStroke {
  const alias = ALIASES[key.toLowerCase()]
  const name = alias ?? key
  const named = NAMED[name]
  if (named !== undefined) return named
  if (name.length === 1) {
    const lower = name.toLowerCase()
    if (/^[a-z]$/.test(lower)) {
      return { key: name, code: `Key${lower.toUpperCase()}`, keyCode: lower.toUpperCase().charCodeAt(0) }
    }
    if (/^[0-9]$/.test(lower)) {
      return { key: name, code: `Digit${lower}`, keyCode: lower.charCodeAt(0) }
    }
  }
  return { key: name, code: name, keyCode: 0 }
}

/** Options for {@link dispatchSyntheticKey}. */
export interface DispatchKeyOptions {
  modifiers?: readonly string[]
  /** When false, skip keyup (for "down" holds). Defaults to true. */
  keyup?: boolean
  /** When false, skip keydown. Defaults to true. */
  keydown?: boolean
}

/**
 * Dispatch a bubbling keydown/keyup pair that React and classic apps accept.
 * @returns false when keydown was cancelled.
 */
export function dispatchSyntheticKey(
  target: EventTarget,
  key: string,
  options: DispatchKeyOptions = {},
): boolean {
  const stroke = syntheticKeyStroke(key)
  const modifiers = options.modifiers ?? []
  const init: KeyboardEventInit = {
    key: stroke.key,
    code: stroke.code,
    bubbles: true,
    cancelable: true,
    altKey: modifiers.includes('Alt'),
    ctrlKey: modifiers.includes('Control'),
    metaKey: modifiers.includes('Meta'),
    shiftKey: modifiers.includes('Shift'),
  }
  const down = options.keydown !== false
    ? new KeyboardEvent('keydown', init)
    : undefined
  if (down !== undefined) {
    Object.defineProperty(down, 'keyCode', { get: () => stroke.keyCode })
    Object.defineProperty(down, 'which', { get: () => stroke.keyCode })
    Object.defineProperty(down, 'charCode', { get: () => 0 })
    if (!target.dispatchEvent(down)) return false
  }
  if (options.keyup !== false) {
    const up = new KeyboardEvent('keyup', init)
    Object.defineProperty(up, 'keyCode', { get: () => stroke.keyCode })
    Object.defineProperty(up, 'which', { get: () => stroke.keyCode })
    Object.defineProperty(up, 'charCode', { get: () => 0 })
    target.dispatchEvent(up)
  }
  return true
}

/**
 * Dispatch one key from the page world.
 *
 * Chrome hides content-script expandos from page listeners, so a React
 * `event.keyCode` check still sees 0 when the content script defines
 * `keyCode` on the event. This function is serialized into the page by
 * `chrome.scripting.executeScript`, so it must not close over module state.
 * The target is the element marked with `data-dsh-key`.
 *
 * @returns false when the target is missing or keydown was cancelled.
 */
export function dispatchPageWorldKey(
  token: string,
  key: string,
  code: string,
  keyCode: number,
  altKey: boolean,
  ctrlKey: boolean,
  metaKey: boolean,
  shiftKey: boolean,
  keydown: boolean,
  keyup: boolean,
): boolean {
  const safe = token.replace(/[^a-zA-Z0-9]/g, '')
  if (safe === '') return false
  const target = document.querySelector(`[data-dsh-key="${safe}"]`)
  if (target === null) return false
  const init: KeyboardEventInit = {
    key,
    code,
    bubbles: true,
    cancelable: true,
    altKey,
    ctrlKey,
    metaKey,
    shiftKey,
  }
  if (keydown) {
    const down = new KeyboardEvent('keydown', init)
    Object.defineProperty(down, 'keyCode', { get: () => keyCode })
    Object.defineProperty(down, 'which', { get: () => keyCode })
    Object.defineProperty(down, 'charCode', { get: () => 0 })
    if (!target.dispatchEvent(down)) return false
  }
  if (keyup) {
    const up = new KeyboardEvent('keyup', init)
    Object.defineProperty(up, 'keyCode', { get: () => keyCode })
    Object.defineProperty(up, 'which', { get: () => keyCode })
    Object.defineProperty(up, 'charCode', { get: () => 0 })
    target.dispatchEvent(up)
  }
  return true
}
