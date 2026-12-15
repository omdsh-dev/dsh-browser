import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { browserCandidates, browsers, chooseBrowser, detectBrowsers, readBrowserPreference, validateBrowserPath } from '../browser-selection.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const artifacts = join(root, '.artifacts', 'browser-selection')
mkdirSync(artifacts, { recursive: true })
const run = mkdtempSync(join(artifacts, 'run-'))
const metadata = join(run, 'install-info.json')
const saved = { id: 'edge', path: process.execPath }
writeFileSync(metadata, JSON.stringify({ schemaVersion: 1, application: 'dsh-browser', browser: saved }))

test('discovers Edge installation candidates on all installer platforms', () => {
  const windows = browserCandidates('win32', { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\Example\\AppData\\Local' })
  assert.ok(windows.some(browser => browser.id === 'edge' && browser.path === 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'))
  assert.ok(windows.some(browser => browser.id === 'edge' && browser.path.startsWith('C:\\Users\\Example')))
  const mac = browserCandidates('darwin', {}, '/Users/Example')
  assert.ok(mac.some(browser => browser.id === 'edge' && browser.path === '/Users/Example/Applications/Microsoft Edge.app'))
  const linux = browserCandidates('linux', { PATH: '/usr/bin:/opt/browser bin:relative' })
  assert.ok(linux.some(browser => browser.id === 'edge' && browser.path === '/opt/browser bin/microsoft-edge-stable'))
  assert.ok(linux.every(browser => browser.path.startsWith('/')))
})

test('reuses the saved browser and allows an explicit replacement or automatic selection', () => {
  assert.deepEqual(readBrowserPreference(metadata, {}), saved)
  assert.deepEqual(readBrowserPreference(metadata, { DSH_BROWSER: 'chrome' }), { id: 'chrome' })
  assert.equal(readBrowserPreference(metadata, { DSH_BROWSER: 'auto' }), null)
  assert.deepEqual(readBrowserPreference(metadata, { DSH_BROWSER: 'edge', DSH_BROWSER_PATH: process.execPath }), saved)
  assert.equal(readBrowserPreference(join(run, 'absent.json'), {}), null)
})

test('rejects malformed preferences before selecting or changing an installation', () => {
  assert.throws(() => readBrowserPreference(metadata, { DSH_BROWSER: 'unknown' }), /DSH_BROWSER/)
  assert.throws(() => readBrowserPreference(metadata, { DSH_BROWSER_PATH: process.execPath }), /requires DSH_BROWSER/)
  assert.throws(() => readBrowserPreference(metadata, { DSH_BROWSER: 'edge', DSH_BROWSER_PATH: 'relative' }), /absolute path/)
  const invalid = join(run, 'invalid.json')
  writeFileSync(invalid, '{')
  assert.throws(() => readBrowserPreference(invalid, {}), SyntaxError)
})

test('selects the only available browser and requires an explicit choice when several exist', async () => {
  await assert.rejects(chooseBrowser([]), /No matching browser/)
  assert.equal(await chooseBrowser([browsers.edge]), browsers.edge)
  await assert.rejects(chooseBrowser([browsers.chrome, browsers.edge]), /Multiple browsers/)
})

test('validates executable paths without launching them', async () => {
  assert.deepEqual(await validateBrowserPath({ ...browsers.edge, path: process.execPath }), { ...browsers.edge, path: process.execPath })
  await assert.rejects(validateBrowserPath({ ...browsers.edge, path: run }), /Not a browser executable/)
  await assert.rejects(validateBrowserPath({ ...browsers.edge, path: join(run, 'absent') }), /ENOENT/)
})

test('writes browser metadata that the next installation reads', () => {
  const filename = join(run, 'written.json')
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'write-install-info.mjs'), filename, 'checkout', root, run, 'edge', process.execPath], { encoding: 'utf8' })
  if (result.error) throw result.error
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(readBrowserPreference(filename, {}), saved)
  assert.equal(JSON.parse(readFileSync(filename, 'utf8')).mode, 'checkout')
})

test('discovers installed browsers with their actual launch paths', async () => {
  const available = await detectBrowsers()
  assert.equal(new Set(available.map(browser => browser.id)).size, available.length)
  for (const browser of available) {
    assert.deepEqual(await validateBrowserPath(browser), browser)
    assert.equal(browser.extensionsUrl, browsers[browser.id].extensionsUrl)
  }
  if (process.env.CI && process.platform === 'win32') assert.ok(available.some(browser => browser.id === 'edge'))
})

test('the installer CLI selects and remembers a detected browser', async () => {
  const available = await detectBrowsers()
  for (const browser of available) {
    const env = { ...process.env, DSH_BROWSER: browser.id }
    delete env.DSH_BROWSER_PATH
    const filename = join(run, `${browser.id}-install-info.json`)
    const select = spawnSync(process.execPath, [join(root, 'scripts', 'browser-selection.mjs'), 'select', filename], { env, encoding: 'utf8' })
    if (select.error) throw select.error
    assert.equal(select.status, 0, select.stderr)
    assert.deepEqual(JSON.parse(select.stdout), browser)
    const write = spawnSync(process.execPath, [join(root, 'scripts', 'write-install-info.mjs'), filename, 'managed', root, run, browser.id, browser.path], { encoding: 'utf8' })
    if (write.error) throw write.error
    assert.equal(write.status, 0, write.stderr)
    delete env.DSH_BROWSER
    const update = spawnSync(process.execPath, [join(root, 'scripts', 'browser-selection.mjs'), 'select', filename, 'lines'], { env, encoding: 'utf8' })
    if (update.error) throw update.error
    assert.equal(update.status, 0, update.stderr)
    assert.deepEqual(update.stdout.trimEnd().split('\n'), [browser.id, browser.name, browser.path, browser.extensionsUrl])
  }
})
