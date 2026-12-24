// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { AffinityTab } from '../src/background/tab-affinity.ts'
import { browserReadPreamble, isReadablePageUrl, readableBrowserTabs } from '../src/background/browser-pages.ts'

const tabs: AffinityTab[] = [
  { tabId: 1, windowId: 1, title: 'Docs', url: 'https://example.com/docs' },
  { tabId: 2, windowId: 1, title: 'Shop', url: 'https://shop.example/cart' },
  { tabId: 3, windowId: 1, title: 'Settings', url: 'chrome://settings' },
]

describe('readable browser pages', () => {
  it('keeps HTTP(S) tabs and ranks the controlled page first', () => {
    expect(isReadablePageUrl('https://example.com')).toBe(true)
    expect(isReadablePageUrl('chrome://settings')).toBe(false)
    expect(readableBrowserTabs(tabs, { controlledTabId: 2, activeTabId: 1 }).map((tab) => tab.tabId))
      .toEqual([2, 1])
  })

  it('names the page the user asked to read', () => {
    expect(browserReadPreamble(tabs[0]!)).toContain('The user asked to read this browser page: Docs')
    expect(browserReadPreamble(tabs[0]!)).toContain('https://example.com/docs')
  })
})
