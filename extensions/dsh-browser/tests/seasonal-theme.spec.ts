// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PanelApi } from '../src/panel/api.ts'

let panelApi: PanelApi

vi.mock('../src/panel/api.ts', () => ({
  connectPanel: (): PanelApi => panelApi,
}))

import { App } from '../src/panel/App.tsx'
import { setUiLocalePreference } from '../src/i18n.ts'
import {
  applySeasonalTheme,
  isWinterSeason,
  loadSeasonalThemePreference,
  normalizeSeasonalThemePreference,
  resolveSeasonalTheme,
  SEASONAL_THEME_STORAGE_KEY,
} from '../src/panel/seasonal-theme.ts'

describe('seasonal winter theme', () => {
  it('activates auto mode between December 1 and January 5 inclusive', () => {
    expect(isWinterSeason(new Date(2025, 10, 30))).toBe(false)
    expect(isWinterSeason(new Date(2025, 11, 1))).toBe(true)
    expect(isWinterSeason(new Date(2025, 11, 25))).toBe(true)
    expect(isWinterSeason(new Date(2026, 0, 5))).toBe(true)
    expect(isWinterSeason(new Date(2026, 0, 6))).toBe(false)

    expect(resolveSeasonalTheme('auto', new Date(2025, 11, 24))).toBe('winter')
    expect(resolveSeasonalTheme('auto', new Date(2026, 3, 15))).toBeNull()
    expect(resolveSeasonalTheme('on', new Date(2026, 6, 1))).toBe('winter')
    expect(resolveSeasonalTheme('off', new Date(2025, 11, 24))).toBeNull()
  })

  it('normalizes unknown storage values safely to auto', () => {
    expect(normalizeSeasonalThemePreference('on')).toBe('on')
    expect(normalizeSeasonalThemePreference('off')).toBe('off')
    expect(normalizeSeasonalThemePreference('auto')).toBe('auto')
    expect(normalizeSeasonalThemePreference('summer')).toBe('auto')
    expect(normalizeSeasonalThemePreference(null)).toBe('auto')
  })

  describe('panel integration', () => {
    let root: Root
    let storageState: Record<string, unknown>
    let set: ReturnType<typeof vi.fn>

    beforeEach(() => {
      document.body.innerHTML = '<div id="root"></div>'
      document.documentElement.removeAttribute('data-seasonal')
      localStorage.clear()
      Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
      HTMLElement.prototype.scrollTo = vi.fn()
      storageState = {
        dshSettings: { autoResumeSession: false },
        [SEASONAL_THEME_STORAGE_KEY]: 'off',
      }
      set = vi.fn(async (items: Record<string, unknown>) => {
        Object.assign(storageState, items)
      })
      vi.stubGlobal('chrome', {
        storage: {
          local: {
            get: vi.fn(async (key?: string) => (key ? { [key]: storageState[key] } : { ...storageState })),
            set,
          },
          onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
        },
        windows: { getCurrent: vi.fn(async () => ({ id: 1 })) },
        runtime: {
          getManifest: () => ({ version: '0.1.8' }),
          getURL: (path: string) => `chrome-extension://test/${path}`,
        },
      })
      const unsubscribe = (): void => {}
      panelApi = {
        rpc: async <T = unknown>(): Promise<T> => ({ events: [] }) as T,
        respond: vi.fn(async () => undefined),
        onStatus: vi.fn((cb) => {
        cb('connected', null, 'found')
        return unsubscribe
      }),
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
      setUiLocalePreference('en')
      applySeasonalTheme(null)
      root = createRoot(document.querySelector('#root')!)
    })

    afterEach(async () => {
      await act(async () => { root.unmount() })
      document.documentElement.removeAttribute('data-seasonal')
      localStorage.clear()
      setUiLocalePreference('auto')
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })

    it('toggles winter decorations and persists seasonal preference from settings', async () => {
      await loadSeasonalThemePreference()
      await act(async () => { root.render(createElement(App)) })

      expect(document.documentElement.dataset.seasonal).toBeUndefined()
      expect(document.querySelector('.composer-snow-ridge')).toBeNull()
      expect(document.querySelector('.whale-santa-cap')).toBeNull()

      const settingsTrigger = document.querySelector<HTMLButtonElement>('.settings-trigger')
      expect(settingsTrigger).not.toBeNull()
      await act(async () => { settingsTrigger!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

      const radios = Array.from(document.querySelectorAll<HTMLButtonElement>('.seasonal-theme-panel [role="radio"]'))
      expect(radios.map((btn) => btn.textContent?.trim())).toEqual(['Auto', 'On', 'Off'])

      const onButton = radios[1]!
      await act(async () => { onButton.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

      expect(set).toHaveBeenCalledWith({ [SEASONAL_THEME_STORAGE_KEY]: 'on' })
      expect(document.documentElement.dataset.seasonal).toBe('winter')

      // Return to chat view and verify composer snow/frost + empty-state whale cap render
      const backButton = document.querySelector<HTMLButtonElement>('button[aria-label="Back to chat"]')
      expect(backButton).not.toBeNull()
      await act(async () => { backButton!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
      expect(document.querySelector('.composer-snow-ridge')).not.toBeNull()
      expect(document.querySelector('.composer-frost-layer')).not.toBeNull()
      expect(document.querySelector('.winter-whale-cap.is-hero')).not.toBeNull()
      expect(document.querySelector('.winter-greeting')?.textContent).toContain('First snow, first tab.')
    })
  })
})
