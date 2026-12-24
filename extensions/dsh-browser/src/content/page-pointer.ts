/**
 * Ask the background to click in the page world.
 *
 * Feishu table chrome listens in the page world. Pointer events built in the
 * content-script world can miss those handlers, so the isolated dispatch is
 * only the unit-test fallback.
 *
 * @module
 */

const POINTER_ATTR = 'data-dsh-pointer'

export interface PagePointerOptions {
  button?: number
  clicks?: number
  modifiers?: readonly string[]
  offsetX?: number
  offsetY?: number
}

/**
 * Page-world pointer sequence. Must stay self-contained: the background injects
 * this function into the page.
 */
export function dispatchPageWorldPointer(
  token: string,
  button: number,
  clicks: number,
  altKey: boolean,
  ctrlKey: boolean,
  metaKey: boolean,
  shiftKey: boolean,
  offsetX: number,
  offsetY: number,
): boolean {
  function focusPointerTarget(el: HTMLElement): void {
    const tag = el.tagName
    const editable = el.getAttribute('contenteditable')
    const focusable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A'
      || editable === 'true' || editable === ''
      || el.hasAttribute('tabindex')
    const nested = focusable ? null : el.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [contenteditable=""]',
    )
    const focusTarget = focusable ? el : nested
    if (focusTarget === null) return
    try {
      focusTarget.focus({ preventScroll: true })
    } catch {
      focusTarget.focus()
    }
  }

  function fire(el: HTMLElement, type: string, init: MouseEventInit): void {
    try {
      if (typeof PointerEvent === 'function') {
        el.dispatchEvent(new PointerEvent(type, {
          ...init,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
        }))
        return
      }
    } catch {
      // jsdom may reject PointerEvent. Mouse events below still run.
    }
    if (type === 'pointerdown' || type === 'pointerup') return
    el.dispatchEvent(new MouseEvent(type, init))
  }

  const safe = token.replace(/[^a-zA-Z0-9]/g, '')
  if (safe === '') return false
  const target = document.querySelector(`[data-dsh-pointer="${safe}"]`)
  if (!(target instanceof HTMLElement)) return false
  const rect = target.getBoundingClientRect()
  const localX = Number.isFinite(offsetX) ? offsetX : Math.max(rect.width / 2, 0)
  const localY = Number.isFinite(offsetY) ? offsetY : Math.max(rect.height / 2, 0)
  const clientX = rect.left + localX
  const clientY = rect.top + localY
  const buttons = button === 2 ? 2 : button === 1 ? 4 : 1
  const base = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX,
    clientY,
    button,
    altKey,
    ctrlKey,
    metaKey,
    shiftKey,
  }
  const hover = { ...base, button: 0, buttons: 0 }
  fire(target, 'pointerover', hover)
  target.dispatchEvent(new MouseEvent('mouseover', hover))
  fire(target, 'pointerenter', { ...hover, bubbles: false })
  target.dispatchEvent(new MouseEvent('mouseenter', { ...hover, bubbles: false }))
  fire(target, 'pointermove', hover)
  target.dispatchEvent(new MouseEvent('mousemove', hover))
  const count = clicks === 2 ? 2 : 1
  for (let detail = 1; detail <= count; detail += 1) {
    const down = { ...base, buttons, detail }
    fire(target, 'pointerdown', down)
    target.dispatchEvent(new MouseEvent('mousedown', down))
    focusPointerTarget(target)
    const up = { ...base, buttons: 0, detail }
    fire(target, 'pointerup', up)
    target.dispatchEvent(new MouseEvent('mouseup', up))
    if (button === 2) {
      target.dispatchEvent(new MouseEvent('contextmenu', { ...up, button: 2, detail }))
    } else {
      target.dispatchEvent(new MouseEvent('click', { ...up, detail }))
    }
  }
  if (button === 0 && count === 2) {
    target.dispatchEvent(new MouseEvent('dblclick', { ...base, buttons: 0, detail: 2 }))
  }
  return true
}

/** Click `target` where page scripts observe the pointer sequence. */
export async function dispatchPageVisiblePointer(
  target: Element,
  options: PagePointerOptions = {},
): Promise<boolean> {
  if (!(target instanceof HTMLElement) || !canAskPageWorld()) return false
  const token = crypto.randomUUID().replaceAll('-', '')
  const modifiers = options.modifiers ?? []
  target.setAttribute(POINTER_ATTR, token)
  try {
    const answer = await chrome.runtime.sendMessage({
      type: 'DSH_PAGE_POINTER',
      token,
      button: options.button ?? 0,
      clicks: options.clicks ?? 1,
      modifiers,
      offsetX: options.offsetX,
      offsetY: options.offsetY,
    }) as { ok?: unknown; accepted?: unknown } | undefined
    if (answer?.ok === true) return answer.accepted === true
  } catch {
    // Fall through when the page-world hop fails.
  } finally {
    target.removeAttribute(POINTER_ATTR)
  }
  return false
}

function canAskPageWorld(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function'
}
