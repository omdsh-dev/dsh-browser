import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const bridge = join(root, 'packages/browser/bridge-browser')
const extension = join(root, 'extensions/dsh-browser/dist')
const require = createRequire(join(root, 'package.json'))
const bridgeRequire = createRequire(join(bridge, 'package.json'))
const { chromium } = bridgeRequire('playwright-core')
const { WebSocket } = bridgeRequire('ws')
const { BEACON_PORTS, LEGACY_BRIDGE_PORTS, BRIDGE_IDLE_PATH } = await import(pathToFileURL(join(bridge, 'lib/protocol.js')).href)
const cli = join(dirname(require.resolve('@deepseek-ai/dsh/package.json')), 'lib/bin.js')
const artifacts = join(root, '.artifacts/persistent-connection')
await mkdir(artifacts, { recursive: true })
const directory = await mkdtemp(join(artifacts, 'run-'))
// Chromium 的 Unix socket 路径有长度限制，临时目录直接放在工作区的 .artifacts 下。
const runtimeTmp = await mkdtemp(join(root, '.artifacts', 'c-'))
const token = randomUUID()
const env = { ...process.env, DSH_HOME: join(directory, 'home'), TMPDIR: runtimeTmp, DSH_TELEMETRY_DISABLED: '1' }
delete env.DSH_EXT_TOKEN
delete env.DSH_BROWSER_SESSION_WORKSPACE
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
const results = []
const profiles = new Set()
const sockets = new Set()
let host
let hostLog = ''
let hostGeneration = 0
let probe
let bridgeUrl
let hostUrl

async function waitFor(check, label, timeout = 70_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (host && (host.exitCode !== null || host.signalCode !== null)) throw new Error(`Host exited: ${hostLog}`)
    const value = await check()
    if (value) return value
    await delay(500)
  }
  throw new Error(`Timed out waiting for ${label}; evidence: ${directory}`)
}

function passed(message) {
  results.push(message)
  console.log(`PASS ${message}`)
}

async function command(args) {
  const child = spawn(process.execPath, [cli, ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0, output)
}

const pageServer = createServer((request, response) => {
  response.setHeader('content-type', 'text/html')
  const title = request.url === '/alpha' ? 'Persistent Alpha' : 'Persistent Beta'
  response.end(`<!doctype html><title>${title}</title><p id="text">${title}</p>`)
})
pageServer.listen(0, '127.0.0.1')
await once(pageServer, 'listening')
const origin = `http://127.0.0.1:${pageServer.address().port}`
const patch = join(directory, 'host.patch.yml')

async function startHost() {
  hostLog = ''
  hostGeneration += 1
  host = spawn(process.execPath, [cli, 'web', '--patch', patch, '--no-open', '--port', '0'], {
    cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  host.stdout.on('data', data => { hostLog += data })
  host.stderr.on('data', data => { hostLog += data })
  const base = await waitFor(() => hostLog.match(/dsh web: (http:\/\/127\.0\.0\.1:\d+)/)?.[1], 'DSH startup')
  hostUrl = base
  probe = await waitFor(() => hostLog.match(/Browser smoke probe: (http:\/\/127\.0\.0\.1:\d+)/)?.[1], 'tool probe')
  const response = await fetch(`${base}/ext/bridge-config`)
  assert.equal(response.status, 200)
  const config = await response.json()
  assert.equal(config.idleClaim, true)
  bridgeUrl = config.wsUrl
}

async function stopHost() {
  const current = host
  host = undefined
  current.kill('SIGTERM')
  await once(current, 'exit')
  await writeFile(join(directory, `host-${hostGeneration}.log`), hostLog)
}

async function tool(name, args) {
  const response = await fetch(probe, {
    method: 'POST', headers, body: JSON.stringify({ name, args }), signal: AbortSignal.timeout(35_000),
  })
  assert.equal(response.status, 200)
  return response.json()
}

async function owner(title) {
  const result = await tool('browser_tabs', { action: 'list' })
  return result.isError === false && JSON.stringify(result).includes(title)
}

async function launch(name) {
  const context = await chromium.launchPersistentContext(join(directory, name), {
    executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(),
    channel: 'chromium', headless: true, env: { ...process.env, TMPDIR: runtimeTmp },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  })
  profiles.add(context)
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  const extensionId = new URL(worker.url()).host
  const page = await context.newPage()
  await page.goto(`${origin}/${name}`)
  return { context, page, extensionId }
}

async function closeProfile(profile) {
  await profile.context.close()
  profiles.delete(profile.context)
}

async function openControl(profile) {
  const url = `chrome-extension://${profile.extensionId}/offscreen/index.html`
  const worker = profile.context.serviceWorkers()[0] ?? await profile.context.waitForEvent('serviceworker')
  // 侧边栏打开时不会切换页面；控制页面也必须保持原来的活动标签页。
  const [page] = await Promise.all([
    profile.context.waitForEvent('page'),
    worker.evaluate(url => chrome.tabs.create({ url, active: false }), url),
  ])
  await page.waitForURL(url)
  await page.evaluate(async origin => {
    globalThis.messages = []
    globalThis.panelPort = chrome.runtime.connect({ name: 'dsh-panel' })
    panelPort.onMessage.addListener(message => messages.push(message))
    const [tab] = await chrome.tabs.query({ url: `${origin}/*` })
    if (tab === undefined) throw new Error('Browser test page is missing')
    panelPort.postMessage({ type: 'panel.window', windowId: tab.windowId })
    panelPort.postMessage({ type: 'request-status' })
  }, origin)
  return page
}

async function settings(control, values, reconnect = false) {
  const id = await control.evaluate(({ values, reconnect }) => {
    const id = crypto.randomUUID()
    panelPort.postMessage({ type: 'settings', id, settings: values, reconnect })
    return id
  }, { values, reconnect })
  const result = await waitFor(() => control.evaluate(id => messages.find(message => (
    message.type === 'settings.result' && message.id === id
  )), id), 'settings receipt')
  assert.equal(result.ok, true, JSON.stringify(result))
}

async function storage(profile, key) {
  const worker = profile.context.serviceWorkers()[0] ?? await profile.context.waitForEvent('serviceworker')
  return worker.evaluate(async key => (await chrome.storage.local.get(key))[key], key)
}

async function stopWorker(profile) {
  const session = await profile.context.newCDPSession(profile.page)
  let versions = []
  session.on('ServiceWorker.workerVersionUpdated', event => { versions = event.versions })
  await session.send('ServiceWorker.enable')
  const version = await waitFor(() => versions.find(item => (
    item.scriptURL === `chrome-extension://${profile.extensionId}/background.js` && item.runningStatus === 'running'
  )), 'running service worker')
  await session.send('ServiceWorker.stopWorker', { versionId: version.versionId })
  await session.detach()
}

async function connectSocket(ifIdle, authToken = token) {
  const target = new URL(bridgeUrl)
  if (ifIdle) target.pathname = BRIDGE_IDLE_PATH
  const socket = new WebSocket(target.href)
  sockets.add(socket)
  const frames = []
  let closeCode
  socket.on('message', data => { frames.push(JSON.parse(data.toString())) })
  socket.on('close', code => { closeCode = code })
  await once(socket, 'open')
  socket.send(JSON.stringify({ t: 'hello', token: authToken,
    caps: { textOnly: true, snapshotMaxChars: 12000, maxInteractiveItems: 60 } }))
  await waitFor(() => frames.some(frame => frame.t === 'hello.ok') || closeCode !== undefined, 'bridge handshake')
  return { socket, frames, closeCode: () => closeCode }
}

try {
  // 自动发现测试只在没有其他本机桥接服务时执行，避免影响用户连接。
  const existing = await Promise.allSettled([...LEGACY_BRIDGE_PORTS, ...BEACON_PORTS].map(async port => {
    const response = await fetch(`http://127.0.0.1:${port}/ext/bridge-config`, { signal: AbortSignal.timeout(1000) })
    return { port, status: response.status }
  }))
  assert.equal(existing.some(result => result.status === 'fulfilled'), false, 'Another local service occupies a discovery port')
  await command(['plugin', '--profile', 'web', 'add', '-w', `@yuxianglin/dsh-bridge-browser@link:${bridge}`])
  await writeFile(patch, JSON.stringify([
    { id: 'bridge-browser', config: { token, sessionWorkspacePath: '' } },
    { id: 'tool-registry-native', disabled: false },
    { id: 'tool-registry-ptc', disabled: true },
    { insert: [{ id: 'browser-smoke-probe', name: pathToFileURL(join(root, 'scripts/fixtures/browser-probe.mjs')).href, config: { token } }] },
  ], null, 2))
  await startHost()

  const contenders = await Promise.all([connectSocket(true), connectSocket(true)])
  assert.equal(contenders.filter(client => client.frames.some(frame => frame.t === 'hello.ok')).length, 1)
  assert.equal(contenders.filter(client => client.closeCode() === 4003).length, 1)
  const winner = contenders.find(client => client.frames.some(frame => frame.t === 'hello.ok'))
  const unauthorized = await connectSocket(true, 'invalid-token')
  assert.equal(unauthorized.closeCode(), 4002)
  assert.equal(winner.closeCode(), undefined)
  const takeover = await connectSocket(false)
  await waitFor(() => winner.closeCode() === 4000, 'explicit ownership handoff')
  assert.ok(takeover.frames.some(frame => frame.t === 'hello.ok'))
  for (const socket of sockets) if (socket.readyState !== WebSocket.CLOSED) socket.close()
  await waitFor(() => [...sockets].every(socket => socket.readyState === WebSocket.CLOSED), 'raw clients closed')
  passed('atomic idle admission, authenticated ownership, and explicit takeover use the real bridge')

  const abandoned = await connectSocket(true)
  await waitFor(() => abandoned.closeCode() !== undefined, 'unresponsive owner released', 95_000)
  assert.equal(abandoned.closeCode(), 1006)
  const recovered = await connectSocket(true)
  assert.ok(recovered.frames.some(frame => frame.t === 'hello.ok'))
  recovered.socket.close()
  await waitFor(() => recovered.closeCode() !== undefined, 'heartbeat client closed')
  passed('an owner that stops answering heartbeats is released and an idle applicant can connect')

  let alpha = await launch('alpha')
  assert.equal((await tool('browser_tabs', { action: 'list' })).isError, true)
  const initial = await openControl(alpha)
  await settings(initial, { persistentConnection: false, unrestrictedBrowserAccess: true, autoResumeSession: false })
  await waitFor(() => owner('Persistent Alpha'), 'on-demand connection')
  await initial.close()
  assert.equal(await owner('Persistent Alpha'), true)
  await closeProfile(alpha)
  alpha = await launch('alpha')
  assert.equal((await tool('browser_tabs', { action: 'list' })).isError, true)
  passed('default startup remains passive and closing a panel preserves an established connection')

  const enable = await openControl(alpha)
  const savedHostUrl = `${hostUrl.replace('http:', 'ws:')}/ext/bridge`
  for (const hostname of ['localhost', '[::1]']) {
    const manual = new URL(savedHostUrl)
    manual.hostname = hostname
    await settings(enable, { bridgeUrl: manual.href, persistentConnection: true })
    await waitFor(() => owner('Persistent Alpha'), `manual ${hostname} connection`)
    const saved = await alpha.context.serviceWorkers()[0].evaluate(async () => (
      await chrome.storage.local.get('dshSettings')
    ).dshSettings.bridgeUrl)
    assert.equal(saved, manual.href)
  }
  passed('manual localhost and IPv6 aliases resolve the host-advertised beacon through the extension CSP without rewriting saved settings')
  await settings(enable, { bridgeUrl: savedHostUrl, persistentConnection: true })
  await waitFor(() => owner('Persistent Alpha'), 'persistent mode enabled')
  await enable.close()
  await alpha.context.serviceWorkers()[0].evaluate(() => chrome.alarms.clear('bridge-keepalive'))
  await closeProfile(alpha)
  alpha = await launch('alpha')
  await waitFor(() => owner('Persistent Alpha'), 'browser restart without a panel')
  await stopWorker(alpha)
  await waitFor(() => owner('Persistent Alpha'), 'alarm recovery after worker termination')
  passed('persistent mode reconnects after browser restart with no saved alarm and after worker termination')

  const recoveredControl = await openControl(alpha)
  const resolvedAddress = await waitFor(() => recoveredControl.evaluate(() => (
    messages.findLast(message => message.type === 'status' && message.state === 'connected')?.address
  )), 'resolved bridge address after restart')
  assert.equal(resolvedAddress, bridgeUrl)
  assert.equal((await storage(alpha, 'dshSettings')).bridgeUrl, savedHostUrl)
  await settings(recoveredControl, { bridgeUrl: '' })
  await waitFor(() => owner('Persistent Alpha'), 'automatic discovery restored')
  passed('saved host URLs resolve to the advertised bridge endpoint across browser and worker restarts')

  const quotaWorker = alpha.context.serviceWorkers()[0]
  const memoryBeforeQuota = await storage(alpha, 'dshBridgeConnectionMemory')
  await quotaWorker.evaluate(async () => {
    globalThis.connectionWriteErrors = []
    self.addEventListener('unhandledrejection', event => {
      connectionWriteErrors.push(String(event.reason?.message ?? event.reason))
    })
    // 使用真实 storage 配额触发写入失败，保持浏览器 API 的原始行为。
    await chrome.storage.local.set({ connectionQuotaFill: '' })
    const available = chrome.storage.local.QUOTA_BYTES - await chrome.storage.local.getBytesInUse(null)
    await chrome.storage.local.set({ connectionQuotaFill: 'x'.repeat(available) })
  })
  const quotaOwner = await connectSocket(false)
  await waitFor(() => quotaWorker.evaluate(() => (
    connectionWriteErrors.some(message => /quota/i.test(message))
  )), 'connection memory write rejected by real storage quota', 15_000)
  assert.deepEqual(await storage(alpha, 'dshBridgeConnectionMemory'), memoryBeforeQuota)
  await quotaWorker.evaluate(() => chrome.storage.local.remove('connectionQuotaFill'))
  await settings(recoveredControl, {}, true)
  await waitFor(() => quotaOwner.closeCode() === 4000, 'explicit reconnect after storage recovery')
  await waitFor(() => owner('Persistent Alpha'), 'connection recovered after storage quota was freed')
  const persistedOwner = await connectSocket(false)
  await waitFor(async () => (await storage(alpha, 'dshBridgeConnectionMemory'))?.yielded.includes(bridgeUrl), 'subsequent connection memory write')
  await settings(recoveredControl, {}, true)
  await waitFor(() => persistedOwner.closeCode() === 4000, 'ownership restored after successful persistence')
  await waitFor(() => owner('Persistent Alpha'), 'owner restored after persistence regression')
  await recoveredControl.close()
  passed('storage quota failures are reported and later persistence and explicit reconnect recover')

  let beta = await launch('beta')
  let betaControl = await openControl(beta)
  await settings(betaControl, { persistentConnection: true, unrestrictedBrowserAccess: true, autoResumeSession: false })
  await betaControl.close()
  await closeProfile(beta)
  const alphaControl = await openControl(alpha)
  await settings(alphaControl, {}, true)
  await waitFor(() => owner('Persistent Alpha'), 'owner selected before the second browser starts')
  await alphaControl.close()
  beta = await launch('beta')
  await waitFor(async () => {
    const memory = await storage(beta, 'dshBridgeConnectionMemory')
    return memory?.yielded?.includes(bridgeUrl)
  }, 'second profile waits')
  assert.equal(await owner('Persistent Alpha'), true)
  betaControl = await openControl(beta)
  await settings(betaControl, {}, true)
  await waitFor(() => owner('Persistent Beta'), 'explicit profile takeover')
  await betaControl.close()
  await waitFor(async () => (await storage(alpha, 'dshBridgeConnectionMemory'))?.yielded?.includes(bridgeUrl), 'persisted yield')
  await closeProfile(alpha)
  alpha = await launch('alpha')
  await delay(65_000)
  assert.equal(await owner('Persistent Beta'), true)
  assert.ok((await storage(alpha, 'dshBridgeConnectionMemory')).yielded.includes(bridgeUrl))
  passed('two persistent profiles retain one owner across retry alarms and the yielded profile restart')

  await closeProfile(beta)
  await waitFor(() => owner('Persistent Alpha'), 'idle owner released')
  passed('a waiting profile reconnects automatically after the owner exits')

  const oldUrl = hostUrl
  await stopHost()
  await waitFor(async () => (await storage(alpha, 'dshBridgeConnectionMemory'))?.discoveryFailures > 0, 'service absence recorded')
  await closeProfile(alpha)
  alpha = await launch('alpha')
  await startHost()
  assert.notEqual(hostUrl, oldUrl)
  await waitFor(() => owner('Persistent Alpha'), 'service restart with a new port', 150_000)
  passed('background discovery recovers after DSH restarts on a different port')

  const approvalControl = await openControl(alpha)
  const controlledTabId = await approvalControl.evaluate(async origin => (await chrome.tabs.query({ url: `${origin}/alpha` }))[0].id, origin)
  assert.equal((await tool('browser_tabs', { action: 'follow', tabId: controlledTabId })).isError, false)
  await settings(approvalControl, { unrestrictedBrowserAccess: false, sharePageContent: 'ask' })
  await approvalControl.close()
  const worker = alpha.context.serviceWorkers()[0]
  let approve
  const [approved] = await Promise.all([
    tool('browser_snapshot', {}),
    (async () => {
      await waitFor(() => worker.evaluate(async () => Object.keys(await chrome.notifications.getAll()).length > 0), 'background approval notification', 15_000)
      approve = await openControl(alpha)
      const request = await waitFor(() => approve.evaluate(() => messages.find(message => message.type === 'approval.request')), 'pending approval', 15_000)
      await approve.evaluate(() => { globalThis.modeChangeMessages = messages.length })
      await settings(approve, { persistentConnection: false })
      await settings(approve, { persistentConnection: true })
      const states = await approve.evaluate(() => messages.slice(modeChangeMessages)
        .filter(message => message.type === 'status').map(message => message.state))
      assert.ok(states.length > 0)
      assert.ok(states.every(state => state === 'connected'), JSON.stringify(states))
      await approve.evaluate(id => panelPort.postMessage({ type: 'approval.response', id, decision: 'allow-once' }), request.request.id)
    })(),
  ])
  assert.equal(approved.isError, false, JSON.stringify(approved))
  await settings(approve, { unrestrictedBrowserAccess: true, sharePageContent: 'auto' })
  await approve.close()
  passed('background read approvals notify the user and wait for an actual approval response')
  passed('background-mode changes preserve the established connection and its pending tool approval')

  await worker.evaluate(() => chrome.storage.local.set({ dshPanelUiLocale: 'en' }))
  const ui = await alpha.context.newPage()
  await ui.goto(`chrome-extension://${alpha.extensionId}/panel/index.html`)
  await ui.getByRole('button', { name: 'Open settings', exact: true }).click()
  const toggle = ui.getByRole('checkbox', { name: /Keep connected in the background/ })
  assert.equal(await toggle.isChecked(), true)
  const uiOwner = await connectSocket(false)
  await waitFor(async () => (await storage(alpha, 'dshBridgeConnectionMemory'))?.yielded?.includes(bridgeUrl), 'UI takeover available')
  await ui.getByRole('button', { name: 'Reconnect', exact: true }).click()
  await waitFor(() => uiOwner.closeCode() === 4000, 'UI reconnect replaces the current owner')
  await waitFor(() => owner('Persistent Alpha'), 'UI reconnect')
  await ui.getByText('Keep connected in the background', { exact: true }).click()
  assert.equal(await toggle.isChecked(), false)
  await ui.getByRole('button', { name: 'Save & Connect', exact: true }).click()
  await waitFor(async () => (await storage(alpha, 'dshSettings')).persistentConnection === false, 'UI setting saved')
  await ui.close()
  await closeProfile(alpha)
  alpha = await launch('alpha')
  assert.equal((await tool('browser_tabs', { action: 'list' })).isError, true)
  passed('settings controls save the opt-in preference and disabling it restores passive startup')
  await writeFile(join(directory, 'results.json'), JSON.stringify(results, null, 2))
  console.log(`Evidence: ${directory}`)
} finally {
  for (const socket of sockets) socket.terminate()
  for (const context of profiles) await context.close()
  if (host && host.exitCode === null && host.signalCode === null) await stopHost()
  await new Promise(resolve => pageServer.close(resolve))
}
