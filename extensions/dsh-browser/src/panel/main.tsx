import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import 'katex/dist/katex.min.css'
import './styles.css'
import { getUiLocale, loadUiLocalePreference } from '../i18n.ts'
import {
  applySeasonalTheme,
  loadSeasonalThemePreference,
  resolveSeasonalTheme,
} from './seasonal-theme.ts'
import { PANEL_COPY } from './strings.ts'

// Read the stored UI language and seasonal preference before the first paint:
// rendering in defaults and then swapping would flash on mount. `load...`
// never rejects, so the panel always mounts.
void Promise.all([
  loadUiLocalePreference(),
  loadSeasonalThemePreference(),
]).then(([, seasonalPreference]) => {
  const locale = getUiLocale()
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
  document.title = PANEL_COPY[locale].documentTitle
  applySeasonalTheme(resolveSeasonalTheme(seasonalPreference))

  const root = document.getElementById('root')
  if (root === null) throw new Error('panel root missing')
  createRoot(root).render(<App />)
})
