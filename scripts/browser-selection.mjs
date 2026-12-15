import { execFileSync } from 'node:child_process'
import { constants, createReadStream, existsSync, openSync, readFileSync, statSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, posix, resolve, win32 } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

export const browsers = {
  chrome: { id: 'chrome', name: 'Google Chrome', extensionsUrl: 'chrome://extensions' },
  edge: { id: 'edge', name: 'Microsoft Edge', extensionsUrl: 'edge://extensions' },
  chromium: { id: 'chromium', name: 'Chromium', extensionsUrl: 'chrome://extensions' },
}

function browserId(value) {
  if (!Object.hasOwn(browsers, value)) throw new Error('DSH_BROWSER must be edge, chrome, chromium, or auto.')
  return value
}

function browserPath(value) {
  if (typeof value !== 'string' || !isAbsolute(value) || /[\u0000-\u001f]/u.test(value)) {
    throw new Error('The browser path must be an absolute path without control characters.')
  }
  return value
}

export function readBrowserPreference(filename, env = process.env) {
  if (env.DSH_BROWSER_PATH && (!env.DSH_BROWSER || env.DSH_BROWSER === 'auto')) {
    throw new Error('DSH_BROWSER_PATH requires DSH_BROWSER=edge, chrome, or chromium.')
  }
  if (env.DSH_BROWSER) {
    if (env.DSH_BROWSER === 'auto') return null
    return { id: browserId(env.DSH_BROWSER), ...(env.DSH_BROWSER_PATH ? { path: browserPath(env.DSH_BROWSER_PATH) } : {}) }
  }
  if (!existsSync(filename)) return null
  const info = JSON.parse(readFileSync(filename, 'utf8'))
  if (info.browser === undefined) return null
  if (info.schemaVersion !== 1 || info.application !== 'dsh-browser' || !info.browser) {
    throw new Error('Invalid browser selection in install-info.json.')
  }
  return { id: browserId(info.browser.id), path: browserPath(info.browser.path) }
}

export function browserCandidates(platform, env = process.env, home = homedir()) {
  if (platform === 'darwin') {
    return ['/Applications', posix.join(home, 'Applications')].flatMap(base => [
      ['chrome', 'Google Chrome'], ['chrome', 'Google Chrome Canary'], ['edge', 'Microsoft Edge'], ['chromium', 'Chromium'],
    ].map(([id, name]) => ({ ...browsers[id], path: posix.join(base, `${name}.app`) })))
  }
  if (platform === 'win32') {
    return [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean).flatMap(base => [
      ['chrome', 'Google', 'Chrome', 'Application', 'chrome.exe'],
      ['chrome', 'Google', 'Chrome SxS', 'Application', 'chrome.exe'],
      ['edge', 'Microsoft', 'Edge', 'Application', 'msedge.exe'],
      ['chromium', 'Chromium', 'Application', 'chrome.exe'],
    ].map(([id, ...parts]) => ({ ...browsers[id], path: win32.join(base, ...parts) })))
  }
  if (platform === 'linux') {
    return (env.PATH ?? '').split(':').filter(path => path.startsWith('/')).flatMap(base => [
      ['chrome', 'google-chrome'], ['chrome', 'google-chrome-stable'],
      ['edge', 'microsoft-edge'], ['edge', 'microsoft-edge-stable'],
      ['chromium', 'chromium'], ['chromium', 'chromium-browser'],
    ].map(([id, name]) => ({ ...browsers[id], path: posix.join(base, name) })))
  }
  throw new Error(`Unsupported browser platform: ${platform}`)
}

export async function validateBrowserPath(browser, platform = process.platform) {
  browserPath(browser.path)
  let executable = browser.path
  if (platform === 'darwin' && browser.path.endsWith('.app')) {
    const name = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', join(browser.path, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim()
    executable = join(browser.path, 'Contents', 'MacOS', name)
  }
  if (!statSync(executable).isFile()) throw new Error(`Not a browser executable: ${executable}`)
  await access(executable, platform === 'win32' ? constants.F_OK : constants.X_OK)
  return browser
}

export async function detectBrowsers(preference = null) {
  if (preference?.path) {
    return [await validateBrowserPath({ ...browsers[preference.id], path: preference.path })]
  }
  const candidates = browserCandidates(process.platform)
  if (process.platform === 'darwin') {
    for (const [id, bundle] of [['chrome', 'com.google.Chrome'], ['chrome', 'com.google.Chrome.canary'], ['edge', 'com.microsoft.edgemac'], ['chromium', 'org.chromium.Chromium']]) {
      const output = execFileSync('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == "${bundle}"`], { encoding: 'utf8' })
      candidates.push(...output.split('\n').filter(Boolean).map(path => ({ ...browsers[id], path })))
    }
  }
  if (process.platform === 'win32') {
    // 使用 PowerShell 输出 JSON，保留注册表中的 Unicode 和空格路径。
    const source = `$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; $items = @(foreach ($hive in @('HKCU', 'HKLM')) {
      foreach ($entry in @(@('chrome', 'chrome.exe'), @('edge', 'msedge.exe'), @('chromium', 'chromium.exe'))) {
        $key = $hive + ':\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\' + $entry[1]
        if (Test-Path -LiteralPath $key) {
          $value = (Get-Item -LiteralPath $key).GetValue('')
          if ($value) { @{ id = $entry[0]; path = $value.Trim('"') } }
        }
      }
    }); ConvertTo-Json -InputObject $items -Compress`
    const output = execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], { encoding: 'utf8' })
    candidates.push(...JSON.parse(output).map(entry => ({ ...browsers[entry.id], path: entry.path })))
  }
  const found = []
  for (const candidate of candidates) {
    if (preference && candidate.id !== preference.id) continue
    if (found.some(browser => browser.id === candidate.id) || !existsSync(candidate.path)) continue
    found.push(await validateBrowserPath(candidate))
  }
  return found
}

export async function chooseBrowser(available, choose) {
  if (available.length === 0) {
    throw new Error('No matching browser found. Install Edge, Chrome, or Chromium, then rerun the installer. Use DSH_BROWSER and DSH_BROWSER_PATH for a custom location.')
  }
  if (available.length === 1) return available[0]
  if (!choose) throw new Error('Multiple browsers found. Set DSH_BROWSER=edge, chrome, or chromium, then rerun the installer.')
  const answer = await choose(available)
  const selected = available.find(browser => browser.id === answer)
  if (!selected) throw new Error('Invalid browser selection. Enter edge, chrome, or chromium from the displayed list.')
  return selected
}

async function promptBrowser(available) {
  const input = process.stdin.isTTY ? process.stdin : createReadStream(null, { fd: openSync('/dev/tty', 'r') })
  const prompt = createInterface({ input, output: process.stderr })
  try {
    for (const browser of available) process.stderr.write(`  ${browser.id}: ${browser.name} (${browser.path})\n`)
    return (await prompt.question('选择浏览器 / Choose browser: ')).trim().toLowerCase()
  } finally {
    prompt.close()
    if (input !== process.stdin) input.destroy()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, filename, format] = process.argv.slice(2)
  if (!filename || !['preference', 'detect', 'select'].includes(command)) {
    throw new Error('Usage: browser-selection.mjs <preference|detect|select> <install-info.json> [lines]')
  }
  const preference = readBrowserPreference(filename)
  if (command === 'preference') {
    console.log(preference?.id ?? 'auto')
  } else {
    const available = await detectBrowsers(preference)
    if (command === 'detect') console.log(JSON.stringify(available))
    else {
      const interactive = process.stdin.isTTY || (process.platform !== 'win32' && process.stderr.isTTY)
      const selected = await chooseBrowser(available, interactive ? promptBrowser : undefined)
      console.log(format === 'lines'
        ? [selected.id, selected.name, selected.path, selected.extensionsUrl].join('\n')
        : JSON.stringify(selected))
    }
  }
}
