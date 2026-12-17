/**
 * Page-world paste dispatch for content-script actions.
 *
 * The content script marks the target, then this module runs the self-contained
 * dispatcher in the page world so the editor can read `clipboardData`.
 *
 * @module
 */

import { dispatchPageWorldPaste } from '../content/paste.ts'

/** Largest Markdown paste the page-world hop will carry. */
export const MAX_PAGE_PASTE_CHARS = 48_000

/** One content-script request to paste where the page can read the clipboard. */
export interface PagePasteRequest {
  token: string
  text: string
}

/** Parse a content-script page-paste message. Returns undefined when it is not one. */
export function parsePagePasteRequest(message: unknown): PagePasteRequest | undefined {
  if (typeof message !== 'object' || message === null) return undefined
  const body = message as Record<string, unknown>
  if (body.type !== 'DSH_PAGE_PASTE') return undefined
  if (typeof body.token !== 'string' || body.token.replace(/[^a-zA-Z0-9]/g, '') === '') return undefined
  if (typeof body.text !== 'string' || body.text === '' || body.text.length > MAX_PAGE_PASTE_CHARS) return undefined
  return { token: body.token, text: body.text }
}

/**
 * Dispatch the requested paste in the tab's page world.
 * @returns whether the page called `preventDefault`. Missing targets return false.
 */
export async function dispatchPagePaste(
  tabId: number,
  frameId: number,
  request: PagePasteRequest,
): Promise<boolean> {
  const injected = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    world: 'MAIN',
    func: dispatchPageWorldPaste,
    args: [request.token, request.text],
  })
  return injected[0]?.result === true
}
