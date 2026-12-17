/**
 * Page-world keyboard dispatch for content-script actions.
 *
 * The content script marks the target, then this module runs the self-contained
 * dispatcher in the page world so React and classic handlers see `keyCode`.
 *
 * @module
 */

import { dispatchPageWorldKey } from '../shared/keyboard.ts'

/** One content-script request to press a key where the page can see it. */
export interface PageKeyRequest {
  token: string
  key: string
  code: string
  keyCode: number
  modifiers: string[]
  keydown: boolean
  keyup: boolean
}

/** Parse a content-script page-key message. Returns undefined when it is not one. */
export function parsePageKeyRequest(message: unknown): PageKeyRequest | undefined {
  if (typeof message !== 'object' || message === null) return undefined
  const body = message as Record<string, unknown>
  if (body.type !== 'DSH_PAGE_KEY') return undefined
  if (typeof body.token !== 'string' || body.token.replace(/[^a-zA-Z0-9]/g, '') === '') return undefined
  if (typeof body.key !== 'string' || body.key === '' || body.key.length > 32) return undefined
  if (typeof body.code !== 'string' || body.code.length > 32) return undefined
  if (typeof body.keyCode !== 'number' || !Number.isInteger(body.keyCode) || body.keyCode < 0 || body.keyCode > 255) {
    return undefined
  }
  const modifiers = Array.isArray(body.modifiers)
    ? body.modifiers.filter((value): value is string => typeof value === 'string')
    : []
  return {
    token: body.token,
    key: body.key,
    code: body.code,
    keyCode: body.keyCode,
    modifiers,
    keydown: body.keydown !== false,
    keyup: body.keyup !== false,
  }
}

/**
 * Dispatch the requested key in the tab's page world.
 * @returns whether keydown was accepted. Missing targets return false.
 */
export async function dispatchPageKey(
  tabId: number,
  frameId: number,
  request: PageKeyRequest,
): Promise<boolean> {
  const modifiers = request.modifiers
  const injected = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    world: 'MAIN',
    func: dispatchPageWorldKey,
    args: [
      request.token,
      request.key,
      request.code,
      request.keyCode,
      modifiers.includes('Alt'),
      modifiers.includes('Control'),
      modifiers.includes('Meta'),
      modifiers.includes('Shift'),
      request.keydown,
      request.keyup,
    ],
  })
  return injected[0]?.result === true
}
