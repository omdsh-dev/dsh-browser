/**
 * Page-world pointer dispatch for content-script clicks.
 *
 * The content script marks the target, then this module runs the self-contained
 * dispatcher in the page world so editor chrome can see the pointer sequence.
 *
 * @module
 */

import { dispatchPageWorldPointer } from '../content/page-pointer.ts'

/** One content-script request to click where the page can see it. */
export interface PagePointerRequest {
  token: string
  button: number
  clicks: number
  modifiers: string[]
  offsetX: number
  offsetY: number
}

/** Parse a content-script page-pointer message. Returns undefined when it is not one. */
export function parsePagePointerRequest(message: unknown): PagePointerRequest | undefined {
  if (typeof message !== 'object' || message === null) return undefined
  const body = message as Record<string, unknown>
  if (body.type !== 'DSH_PAGE_POINTER') return undefined
  if (typeof body.token !== 'string' || body.token.replace(/[^a-zA-Z0-9]/g, '') === '') return undefined
  if (body.button !== 0 && body.button !== 1 && body.button !== 2) return undefined
  if (body.clicks !== 1 && body.clicks !== 2) return undefined
  const modifiers = Array.isArray(body.modifiers)
    ? body.modifiers.filter((value): value is string => typeof value === 'string')
    : []
  return {
    token: body.token,
    button: body.button,
    clicks: body.clicks,
    modifiers,
    offsetX: finiteOffset(body.offsetX),
    offsetY: finiteOffset(body.offsetY),
  }
}

/**
 * Dispatch the requested pointer sequence in the tab's page world.
 * @returns whether the marked target received the sequence.
 */
export async function dispatchPagePointer(
  tabId: number,
  frameId: number,
  request: PagePointerRequest,
): Promise<boolean> {
  const modifiers = request.modifiers
  const injected = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    world: 'MAIN',
    func: dispatchPageWorldPointer,
    args: [
      request.token,
      request.button,
      request.clicks,
      modifiers.includes('Alt'),
      modifiers.includes('Control'),
      modifiers.includes('Meta'),
      modifiers.includes('Shift'),
      request.offsetX,
      request.offsetY,
    ],
  })
  return injected[0]?.result === true
}

function finiteOffset(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN
}
