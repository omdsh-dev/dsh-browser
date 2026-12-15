import { realpathSync, writeFileSync } from 'node:fs'
import { browsers, validateBrowserPath } from './browser-selection.mjs'

const [filename, mode, sourceRoot, dshHome, browserId, browserPath] = process.argv.slice(2)
if (!filename || !['managed', 'checkout'].includes(mode) || !sourceRoot || !dshHome) {
  throw new Error('Usage: write-install-info.mjs <filename> <managed|checkout> <sourceRoot> <dshHome>')
}
if (browserId !== undefined || browserPath !== undefined) {
  if (!Object.hasOwn(browsers, browserId)) throw new Error('Invalid install browser.')
  await validateBrowserPath({ ...browsers[browserId], path: browserPath })
}
const info = {
  schemaVersion: 1,
  application: 'dsh-browser',
  mode,
  dshHome: realpathSync(dshHome),
  ...(mode === 'checkout' ? { sourceRoot: realpathSync(sourceRoot) } : {}),
  ...(browserId ? { browser: { id: browserId, path: browserPath } } : {}),
}
writeFileSync(filename, `${JSON.stringify(info, null, 2)}\n`)
