import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { browsers, validateBrowserPath } from './browser-selection.mjs'

const [filename, mode, sourceRoot, dshHome, browserId, browserPath, repository, ref] = process.argv.slice(2)
if (!filename || !['managed', 'checkout'].includes(mode) || !sourceRoot || !dshHome) {
  throw new Error('Usage: write-install-info.mjs <filename> <managed|checkout> <sourceRoot> <dshHome>')
}
if (browserId !== undefined || browserPath !== undefined) {
  if (!Object.hasOwn(browsers, browserId)) throw new Error('Invalid install browser.')
  await validateBrowserPath({ ...browsers[browserId], path: browserPath })
}
/** The remote installers store the commit of the downloaded archive in the managed marker. */
function managedSource() {
  if (mode !== 'managed' || !repository || !ref) return undefined
  let commit
  try {
    commit = readFileSync(join(sourceRoot, '.managed-by-install-sh'), 'utf8').trim()
  } catch {
    return undefined
  }
  return /^[0-9a-f]{40}$/u.test(commit) ? { repository, ref, commit } : undefined
}

const source = managedSource()
const info = {
  schemaVersion: 1,
  application: 'dsh-browser',
  mode,
  dshHome: realpathSync(dshHome),
  ...(mode === 'checkout' ? { sourceRoot: realpathSync(sourceRoot) } : {}),
  ...(source ? { source } : {}),
  ...(browserId ? { browser: { id: browserId, path: browserPath } } : {}),
}
writeFileSync(filename, `${JSON.stringify(info, null, 2)}\n`)
