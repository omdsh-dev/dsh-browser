// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatchOpenTab, dispatchOpenWindow, dispatchToolCall } from '../src/background/tools.ts'
import { setUiLocalePreference } from '../src/i18n.ts'
import type { ApprovalPrompt } from '../src/security/approval.ts'

const URL_ = 'https://docs.example/'
const BUDGET = { maxItems: 60, maxChars: 12_000 }

function stubChrome(options: { active?: boolean; focused?: boolean } = {}) {
  const listeners = new Set<(message: unknown, sender: chrome.runtime.MessageSender) => void>()
  const tab = { id: 42, windowId: 9, index: 0, active: options.active ?? false, url: URL_, title: 'Docs' }
  const tabs = {
    query: vi.fn(async () => [tab]),
    get: vi.fn(async () => ({ ...tab })),
    create: vi.fn(async () => ({ id: 42, windowId: 9, url: '' })),
    update: vi.fn(async () => ({ ...tab })),
    remove: vi.fn(async () => undefined),
    sendMessage: vi.fn(async () => ({ ok: true, result: { text: 'page' } })),
    captureVisibleTab: vi.fn(async () => 'data:image/png;base64,AA=='),
  }
  const windows = {
    create: vi.fn(async () => ({ id: 9, tabs: [{ id: 42, windowId: 9, url: '' }] })),
    get: vi.fn(async () => ({ id: 9, focused: options.focused ?? true })),
    update: vi.fn(async () => ({ id: 9 })),
    remove: vi.fn(async () => undefined),
  }
  vi.stubGlobal('chrome', {
    tabs,
    windows,
    scripting: { executeScript: vi.fn(async () => [{ frameId: 0, result: undefined }]) },
    webNavigation: { getAllFrames: vi.fn(async () => [{ frameId: 0, parentFrameId: -1, documentId: 'doc-42', url: URL_ }]) },
    runtime: {
      onMessage: {
        addListener: (listener: (message: unknown, sender: chrome.runtime.MessageSender) => void) => { listeners.add(listener) },
        removeListener: (listener: (message: unknown, sender: chrome.runtime.MessageSender) => void) => { listeners.delete(listener) },
      },
    },
  })
  const ready = async (): Promise<void> => {
    await vi.waitFor(() => { expect(listeners.size).toBe(1) })
    for (const listener of listeners) {
      listener({ type: 'DSH_CONTENT_READY' }, { tab: { id: 42 }, frameId: 0, documentId: 'doc-42', url: URL_ } as chrome.runtime.MessageSender)
    }
  }
  return { tabs, windows, ready }
}

function approver() {
  return vi.fn(async (_prompt: ApprovalPrompt) => 'approved' as const)
}

describe('keep browser in background', () => {
  beforeEach(() => { setUiLocalePreference('en') })
  afterEach(() => {
    setUiLocalePreference('auto')
    vi.unstubAllGlobals()
  })

  it('opens a new tab in the background and says so in the approval', async () => {
    const chrome = stubChrome()
    const approve = approver()
    const pending = dispatchOpenTab(
      { id: '1', name: 'browser_open_tab', args: { url: URL_, active: true } },
      9, 'off', BUDGET, approve, undefined, () => true, () => true, undefined, true,
    )
    await chrome.ready()
    const answer = await pending
    expect(chrome.tabs.create).toHaveBeenCalledWith({ active: false, windowId: 9 })
    expect(approve.mock.calls[0]![0].summary).toContain('Open a background tab')
    expect(JSON.stringify(answer.result)).toContain('Keep browser in background is on')
  })

  it('opens a new window in the background and says so in the approval', async () => {
    const chrome = stubChrome()
    const approve = approver()
    const pending = dispatchOpenWindow(
      { id: '1', name: 'browser_open_window', args: { url: URL_ } },
      'off', BUDGET, approve, undefined, () => true, () => true, undefined, true,
    )
    await chrome.ready()
    const answer = await pending
    expect(chrome.windows.create).toHaveBeenCalledWith({ focused: false, type: 'normal' })
    expect(approve.mock.calls[0]![0].summary).toContain('Open a background window')
    expect(JSON.stringify(answer.result)).toContain('Keep browser in background is on')
  })

  it('keeps the default foreground behavior when the setting is off', async () => {
    const chrome = stubChrome()
    const pending = dispatchOpenTab(
      { id: '1', name: 'browser_open_tab', args: { url: URL_ } },
      9, 'off', BUDGET, approver(), undefined, () => true, () => true,
    )
    await chrome.ready()
    const answer = await pending
    expect(chrome.tabs.create).toHaveBeenCalledWith({ active: true, windowId: 9 })
    expect(JSON.stringify(answer.result)).not.toContain('Keep browser in background')
  })

  it('follows a tab without activating it', async () => {
    const chrome = stubChrome()
    const approve = approver()
    const followTab = vi.fn()
    const answer = await dispatchToolCall(
      { id: '1', name: 'browser_tabs', args: { action: 'follow', tabId: 42, activate: true } },
      'auto', BUDGET, approve, undefined, undefined, undefined,
      { unrestrictedAccess: false, followTab, keepBrowserInBackground: true },
    )
    expect(followTab).toHaveBeenCalledTimes(1)
    expect(chrome.tabs.update).not.toHaveBeenCalled()
    expect(chrome.windows.update).not.toHaveBeenCalled()
    expect(approve.mock.calls[0]![0].summary).toMatch(/^Follow tab 42/)
    expect(JSON.stringify(answer.result)).toContain('Keep browser in background is on')
  })

  it.each([
    ['an inactive tab', { active: false }],
    ['an unfocused window', { active: true, focused: false }],
  ])('explains a refused screenshot of %s', async (_name, state) => {
    const chrome = stubChrome(state)
    const answer = await dispatchToolCall(
      { id: '1', name: 'browser_screenshot', args: {} },
      'auto', BUDGET, approver(), undefined, undefined, undefined,
      { unrestrictedAccess: true, keepBrowserInBackground: true },
    )
    expect(answer.ok).toBe(false)
    expect(answer.error?.message).toContain('Keep browser in background is on')
    expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled()
  })
})
