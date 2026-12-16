/**
 * Browser pages the DSH composer may offer when the user types `@`.
 *
 * Only HTTP(S) tabs are listed. The model-facing read still goes through the
 * normal snapshot authorization path; this module only decides which pages
 * the user can name.
 *
 * @module
 */

import type { AffinityTab } from './tab-affinity.ts'

/** True when a tab URL can be snapshotted by the extension. */
export function isReadablePageUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** Keep HTTP(S) tabs and put the controlled and active pages first. */
export function readableBrowserTabs(
  tabs: readonly AffinityTab[],
  preferred: { controlledTabId?: number; activeTabId?: number } = {},
): AffinityTab[] {
  const readable = tabs.filter((tab) => isReadablePageUrl(tab.url))
  const rank = (tab: AffinityTab): number => {
    if (tab.tabId === preferred.controlledTabId) return 0
    if (tab.tabId === preferred.activeTabId) return 1
    return 2
  }
  return readable
    .map((tab, index) => ({ tab, index }))
    .sort((left, right) => rank(left.tab) - rank(right.tab) || left.index - right.index)
    .map((entry) => entry.tab)
}

/** Model-facing reason attached to a snapshot the user requested with `@`. */
export function browserReadPreamble(tab: AffinityTab): string {
  const title = tab.title.trim() === '' ? tab.url : tab.title.trim()
  return [
    `The user asked to read this browser page: ${title} (${tab.url}).`,
    'The following is an already completed browser_snapshot of that page.',
    'Use its stable indices for this request.',
    'Do not take an immediate duplicate snapshot of this page unless required context is missing.',
  ].join(' ')
}
