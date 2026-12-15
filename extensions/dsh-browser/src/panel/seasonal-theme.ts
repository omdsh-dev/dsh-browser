/**
 * Panel seasonal-theme preference.
 *
 * Mirrors `ui-scale.ts` and `i18n.ts`: the preference is purely visual and
 * owned by the side panel (`chrome.storage.local`, with `localStorage` as a
 * fallback in standalone previews). `auto` activates the winter theme from
 * December 1 through January 5 in the user's local calendar and stays dormant
 * the rest of the year.
 *
 * @module
 */

/** User-selectable seasonal theme modes; `auto` follows the calendar. */
export type SeasonalThemePreference = 'auto' | 'on' | 'off'

/** Active seasonal theme identifier written onto `[data-seasonal]`. */
export type ActiveSeasonalTheme = 'winter' | null

/** `chrome.storage.local` key holding the persisted preference. */
export const SEASONAL_THEME_STORAGE_KEY = 'dshPanelSeasonalTheme'

/** Root attribute consumed by seasonal rules in `styles.css`. */
export const SEASONAL_THEME_ATTRIBUTE = 'data-seasonal'

/** Snap any stored or user-supplied value onto a legal preference. */
export function normalizeSeasonalThemePreference(value: unknown): SeasonalThemePreference {
  return value === 'on' || value === 'off' ? value : 'auto'
}

/** True during the winter holiday window (Dec 1 – Jan 5, local calendar). */
export function isWinterSeason(now: Date = new Date()): boolean {
  const month = now.getMonth()
  const day = now.getDate()
  return month === 11 || (month === 0 && day <= 5)
}

/** Milliseconds from `now` until just past the next local midnight. */
export function msUntilNextLocalMidnight(now: Date = new Date()): number {
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    50,
  )
  return Math.max(250, nextMidnight.getTime() - now.getTime())
}

/** Resolve the preference into the active theme right now. */
export function resolveSeasonalTheme(
  preference: unknown,
  now: Date = new Date(),
): ActiveSeasonalTheme {
  const normalized = normalizeSeasonalThemePreference(preference)
  if (normalized === 'on') return 'winter'
  if (normalized === 'off') return null
  return isWinterSeason(now) ? 'winter' : null
}

/** Write or clear `[data-seasonal]` on the root element. */
export function applySeasonalTheme(
  theme: ActiveSeasonalTheme,
  root: HTMLElement = document.documentElement,
): void {
  if (theme === null) {
    root.removeAttribute(SEASONAL_THEME_ATTRIBUTE)
  } else {
    root.setAttribute(SEASONAL_THEME_ATTRIBUTE, theme)
  }
}

let cachedPreference: SeasonalThemePreference = 'auto'

/** Update the in-memory cache without touching storage. */
export function setSeasonalThemePreference(value: unknown): SeasonalThemePreference {
  cachedPreference = normalizeSeasonalThemePreference(value)
  return cachedPreference
}

/** Latest preference loaded by this context. */
export function getSeasonalThemePreference(): SeasonalThemePreference {
  return cachedPreference
}

/** Read the persisted preference; falls back gracefully when storage is absent. */
export async function loadSeasonalThemePreference(): Promise<SeasonalThemePreference> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local !== undefined) {
      const stored = await chrome.storage.local.get(SEASONAL_THEME_STORAGE_KEY)
      return setSeasonalThemePreference(stored[SEASONAL_THEME_STORAGE_KEY])
    }
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SEASONAL_THEME_STORAGE_KEY)
      if (raw !== null) return setSeasonalThemePreference(raw)
    }
  } catch {
    // Fall back to the in-memory cache when storage is unavailable.
  }
  return cachedPreference
}

/** Persist the preference and update the in-memory cache immediately. */
export function saveSeasonalThemePreference(value: unknown): SeasonalThemePreference {
  const preference = setSeasonalThemePreference(value)
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local !== undefined) {
      void chrome.storage.local.set({ [SEASONAL_THEME_STORAGE_KEY]: preference }).catch(() => {})
    } else if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SEASONAL_THEME_STORAGE_KEY, preference)
    }
  } catch {
    // Storage failures must never block live UI updates.
  }
  return preference
}

/** Follow preference changes made in another side-panel window. */
export function watchSeasonalThemePreference(
  onChange?: (preference: SeasonalThemePreference) => void,
): () => void {
  if (typeof chrome === 'undefined' || chrome.storage?.onChanged === undefined) return () => {}
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== 'local') return
    const change = changes[SEASONAL_THEME_STORAGE_KEY]
    if (change === undefined) return
    const preference = setSeasonalThemePreference(change.newValue)
    onChange?.(preference)
  }
  try {
    chrome.storage.onChanged.addListener(listener)
  } catch {
    return () => {}
  }
  return () => {
    try {
      chrome.storage.onChanged.removeListener(listener)
    } catch {
      // Context already torn down.
    }
  }
}
