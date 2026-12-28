// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../src/panel/api.ts'
import { PANEL_COPY } from '../src/panel/strings.ts'

let panelApi: PanelApi

vi.mock('../src/panel/api.ts', () => ({
  connectPanel: (): PanelApi => panelApi,
}))

import { App } from '../src/panel/App.tsx'
import { setUiLocalePreference } from '../src/i18n.ts'

const copy = PANEL_COPY.zh

describe('settings groups', () => {
  let root: Root

  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>'
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    HTMLElement.prototype.scrollTo = vi.fn()
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => {}),
        },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      windows: { getCurrent: vi.fn(async () => ({ id: 1 })) },
      runtime: {
        getManifest: () => ({ version: '0.1.9' }),
        getURL: (path: string) => `chrome-extension://test/${path}`,
      },
    })
    const unsubscribe = (): void => {}
    panelApi = {
      rpc: async <T = unknown>(): Promise<T> => ({ events: [] }) as T,
      respond: vi.fn(async () => undefined),
      onStatus: vi.fn(() => unsubscribe),
      onEvent: vi.fn(() => unsubscribe),
      onApprovalRequest: vi.fn(() => unsubscribe),
      onApprovalResolved: vi.fn(() => unsubscribe),
      onTabAffinity: vi.fn(() => unsubscribe),
      onSelection: vi.fn(() => unsubscribe),
      onSessionResumeHint: vi.fn(() => unsubscribe),
      respondToApproval: vi.fn(async () => {}),
      resolveTabAffinity: vi.fn(async () => {}),
      rebindTabAffinity: vi.fn(async () => {}),
      returnToControlledTab: vi.fn(async () => {}),
      clearSelection: vi.fn(async () => {}),
      registerWindow: vi.fn(async () => {}),
      setActiveSession: vi.fn(async () => {}),
      updateSettings: vi.fn(async () => {}),
      onDevToolsStatus: vi.fn(() => unsubscribe),
      detachDevTools: vi.fn(async () => undefined),
      requestStatus: vi.fn(async () => {}),
      startDiscovery: vi.fn(async () => []),
      cancelDiscovery: vi.fn(async () => {}),
      onDiscoveryProgress: vi.fn(() => unsubscribe),
    }
    setUiLocalePreference('zh')
    root = createRoot(document.querySelector('#root')!)
  })

  afterEach(async () => {
    await act(async () => { root.unmount() })
    setUiLocalePreference('auto')
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('gives crowded settings cells a large title and lets each one collapse', async () => {
    await act(async () => { root.render(createElement(App)) })
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.settings-trigger')!.click()
    })

    const groups = [...document.querySelectorAll<HTMLDetailsElement>('details.settings-group')]
    expect(groups.map((group) => group.querySelector('.settings-group-title')?.textContent)).toEqual([
      copy.settings.connectionSection,
      copy.settings.browserSection,
      copy.settings.relaySection,
      copy.settings.trustedOrigins,
    ])

    for (const group of groups) {
      expect(group.open).toBe(true)
      expect(group.querySelector('.settings-group-title')).not.toBeNull()
    }

    const styles = readFileSync(`${process.cwd()}/src/panel/styles.css`, 'utf8')
    const titleRule = styles.match(/\.settings-group-title\s*\{([^}]*)\}/)?.[1]
    const detectionRule = styles.match(/\.bridge-detection\s*\{([^}]*)\}/)?.[1]
    const reconnectButton = styles.match(/\.settings-reconnect button\s*\{([^}]*)\}/)?.[1]
    const textSize = styles.match(/\.text-size-panel\s*\{([^}]*)\}/)?.[1]
    const seasonal = styles.match(/\.seasonal-theme-panel\s*\{([^}]*)\}/)?.[1]

    const labelRule = styles.match(/(?:^|\n)\.settings label\s*\{([^}]*)\}/)?.[1]
    const labelTitle = styles.match(/(?:^|\n)\.settings label > span\s*\{([^}]*)\}/)?.[1]
    const labelHelp = styles.match(/(?:^|\n)\.settings label > small\s*\{([^}]*)\}/)?.[1]
    expect(labelRule).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\);/)
    for (const rule of [labelTitle, labelHelp]) {
      expect(rule).toMatch(/overflow-wrap:\s*anywhere;/)
      expect(rule).not.toMatch(/nowrap|text-align:\s*right/)
    }

    expect(titleRule).toMatch(/(?:^|\n)\s*font-size:\s*calc\(16px \* var\(--ui-scale\)\);/)
    expect(detectionRule).toMatch(/(?:^|\n)\s*padding:\s*13px;/)
    expect(reconnectButton).toMatch(/(?:^|\n)\s*width:\s*100%;/)
    for (const rule of [textSize, seasonal]) {
      expect(rule).toMatch(/(?:^|\n)\s*margin:\s*[^;]*\b0\b[^;]*;/)
      expect(rule).not.toMatch(/(?:^|\n)\s*margin:[^;]*\b12px\b/)
    }

    const connection = groups[0]!
    await act(async () => { connection.querySelector('summary')!.click() })
    expect(connection.open).toBe(false)
    await act(async () => { connection.querySelector('summary')!.click() })
    expect(connection.open).toBe(true)
    expect(connection.querySelector('input')).not.toBeNull()
  })

  it('leaves keep browser in background off until the user enables and saves it', async () => {
    await act(async () => { root.render(createElement(App)) })
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.settings-trigger')!.click()
    })
    const toggle = [...document.querySelectorAll<HTMLLabelElement>('label.setting-toggle')]
      .find((label) => label.querySelector('strong')?.textContent === copy.settings.keepBrowserInBackground)!
      .querySelector<HTMLInputElement>('input')!
    expect(toggle.checked).toBe(false)
    await act(async () => { toggle.click() })
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.settings-actions .primary')!.click()
    })
    expect(panelApi.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ keepBrowserInBackground: true }))
  })
})
