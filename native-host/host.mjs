import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import lockfile from 'proper-lockfile'
import psList from 'ps-list'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const configPath = path.join(here, 'dsh-home.txt')
const execute = promisify(execFile)

async function processExists(pid) {
  if (process.platform !== 'win32') return (await psList()).some(entry => entry.pid === pid)
  // Windows 使用系统 API 枚举进程，兼容 ARM64 和未将 PowerShell 加入 PATH 的安装。
  const shell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const { stdout } = await execute(shell, ['-NoProfile', '-NonInteractive', '-Command',
    'ConvertTo-Json -InputObject @((Get-Process).Id) -Compress'], { windowsHide: true })
  return JSON.parse(stdout).includes(pid)
}

function configUrl(address) {
  const url = new URL(address)
  if (!['ws:', 'http:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username || url.password) throw new Error('A local bridge address is required')
  url.protocol = 'http:'
  url.hostname = '127.0.0.1'
  url.pathname = '/ext/bridge-config'
  url.search = ''
  url.hash = ''
  return url.href
}

async function beacon(address) {
  const response = await fetch(configUrl(address), { signal: AbortSignal.timeout(1500), redirect: 'error' })
  if (!response.ok) throw new Error(`Bridge discovery failed: HTTP ${response.status}`)
  const result = await response.json()
  if (!Number.isSafeInteger(result.pid) || result.pid <= 0 || typeof result.startedAt !== 'string'
    || !result.startedAt || typeof result.wsUrl !== 'string') throw new Error('Invalid bridge identity')
  configUrl(result.wsUrl)
  return { pid: result.pid, startedAt: result.startedAt, wsUrl: result.wsUrl }
}

function sameInstance(left, right) {
  return left.pid === right.pid && left.startedAt === right.startedAt && left.wsUrl === right.wsUrl
}

async function saveState(file, value) {
  const temporary = `${file}.${process.pid}`
  await writeFile(temporary, JSON.stringify(value), { mode: 0o600 })
  await rename(temporary, file)
}

/** 只操作此安装启动并记录身份的服务；请求之间由文件锁串行执行。 */
export async function handleCommand(message, options = {}) {
  if (!message || !['ensure-host', 'stop-host', 'status'].includes(message.type)) throw new Error('Unknown native command')
  const directory = options.stateDir ?? here
  const sourceRoot = options.root ?? root
  const home = options.home ?? (existsSync(configPath) ? readFileSync(configPath, 'utf8').trim() : process.env.DSH_HOME ?? path.join(homedir(), '.dsh'))
  if (message.bridgeUrl !== undefined) configUrl(message.bridgeUrl)
  await mkdir(directory, { recursive: true })
  const release = await lockfile.lock(directory, { lockfilePath: path.join(directory, 'host-operation.lock'), retries: 0 })
  const statePath = path.join(directory, 'host-state.json')
  try {
    let state = existsSync(statePath) ? JSON.parse(await readFile(statePath, 'utf8')) : undefined
    if (state && !await processExists(state.pid)) {
      await rm(statePath)
      state = undefined
    }
    if (message.type === 'stop-host') {
      if (!message.bridgeUrl) throw new Error('Select the connected local service before stopping it')
      if (!state?.beacon) throw new Error('This service was not started by the native host')
      const selected = await beacon(message.bridgeUrl)
      if (!sameInstance(selected, state.beacon)) throw new Error('The selected service does not match the managed instance')
      process.kill(selected.pid)
      const deadline = Date.now() + 5000
      while (await processExists(selected.pid)) {
        if (Date.now() >= deadline) throw new Error('The service has not exited after the stop request')
        await delay(100)
      }
      await rm(statePath)
      return { ok: true, stopped: true, pid: selected.pid }
    }
    if (state) {
      // 信标验证失败时报告错误，不根据可能复用的 PID 停止进程或启动第二个实例。
      if (!state.beacon) throw new Error('The previous launch did not record a ready instance; inspect host-launch.log')
      const current = await beacon(state.beacon.wsUrl)
      if (!sameInstance(current, state.beacon)) throw new Error('Managed instance identity changed')
      if (message.bridgeUrl && !sameInstance(await beacon(message.bridgeUrl), current)) throw new Error('Another service is selected')
      return { ok: true, running: true, beacon: current }
    }
    if (message.type === 'status') return { ok: true, running: false }
    if (message.bridgeUrl) return { ok: true, running: true, beacon: await beacon(message.bridgeUrl) }

    const logPath = path.join(directory, 'host-launch.log')
    const log = await open(logPath, 'w', 0o600)
    const child = spawn(process.execPath, [path.join(sourceRoot, 'node_modules/@deepseek-ai/dsh/lib/bin.js'), 'web', '--port', '0', '--no-open'], {
      cwd: sourceRoot, detached: true, stdio: ['ignore', log.fd, log.fd], windowsHide: true,
      env: { ...process.env, DSH_HOME: home },
    })
    await once(child, 'spawn')
    await log.close()
    await saveState(statePath, { pid: child.pid })
    let ready
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) {
        await rm(statePath)
        throw new Error(`DSH exited during startup; inspect ${logPath}`)
      }
      const address = (await readFile(logPath, 'utf8')).match(/dsh web: (http:\/\/127\.0\.0\.1:\d+)/)?.[1]
      if (address) { ready = await beacon(address); break }
      await delay(100)
    }
    if (!ready || ready.pid !== child.pid) {
      child.kill()
      await once(child, 'exit')
      await rm(statePath)
      throw new Error(`DSH did not advertise its own bridge; inspect ${logPath}`)
    }
    await saveState(statePath, { pid: child.pid, beacon: ready })
    child.unref()
    return { ok: true, running: true, spawned: true, beacon: ready }
  } finally {
    await release()
  }
}

export async function readFrame(input) {
  let buffer = Buffer.alloc(0)
  for await (const chunk of input) {
    buffer = Buffer.concat([buffer, chunk])
    if (buffer.length < 4) continue
    const length = buffer.readUInt32LE(0)
    if (length === 0 || length > 1024 * 1024) throw new Error('Invalid native message length')
    if (buffer.length >= length + 4) return JSON.parse(buffer.subarray(4, length + 4).toString('utf8'))
  }
  throw new Error('Incomplete native message')
}

export function encodeFrame(message) {
  const body = Buffer.from(JSON.stringify(message))
  const header = Buffer.alloc(4)
  header.writeUInt32LE(body.length)
  return Buffer.concat([header, body])
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const result = await readFrame(process.stdin).then(message => handleCommand(message)).then(
    value => value,
    error => ({ ok: false, error: error.message }),
  )
  process.stdout.write(encodeFrame(result), () => process.exit(result.ok ? 0 : 1))
}
