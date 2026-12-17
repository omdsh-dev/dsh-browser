/**
 * Stable snapshot refs used by the BrowserUse-aligned tool surface.
 *
 * Main-frame elements are `e{id}`. Iframe elements keep the same local id and
 * prefix the Chrome frame id: `f{frame}e{id}`.
 *
 * @module
 */

const REF = /^(?:f(\d+))?e(\d+)$/

/** Format one local element id as a model-facing ref. */
export function formatElementRef(id: number, frameId = 0): string {
  return frameId === 0 ? `e${id}` : `f${frameId}e${id}`
}

/** Parse `e12` or `f3e12`. Returns undefined when the value is not a ref. */
export function parseElementRef(value: unknown): { frameId: number; id: number } | undefined {
  if (typeof value !== 'string') return undefined
  const match = REF.exec(value.trim())
  if (match === null) return undefined
  const frameId = match[1] === undefined ? 0 : Number(match[1])
  const id = Number(match[2])
  if (!Number.isSafeInteger(frameId) || frameId < 0) return undefined
  if (!Number.isSafeInteger(id) || id < 1) return undefined
  return { frameId, id }
}
