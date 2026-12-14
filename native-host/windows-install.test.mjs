import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { encodeFrame } from './host.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('Windows installer records Node, relays native frames, and unregisters only owned manifests', {
  skip: process.platform !== 'win32', timeout: 60_000,
}, async () => {
  await mkdir(path.join(root, '.artifacts'), { recursive: true })
  const directory = await mkdtemp(path.join(root, '.artifacts/windows-native-'))
  const run = action => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(root, 'native-host/windows-install-test.ps1'), '-SourceRoot', root, '-Directory', directory, '-Action', action], { stdio: 'inherit' })
  run('install')
  try {
    assert.equal((await readFile(path.join(directory, 'native-host/node-path.txt'), 'utf8')).trim(), process.execPath)
    const child = spawn(path.join(directory, 'native-host/DshNativeHost.exe'), [], {
      env: { ...process.env, PATH: path.join(process.env.SystemRoot, 'System32') }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    })
    const chunks = []
    let diagnostics = ''
    child.stdout.on('data', chunk => chunks.push(chunk))
    child.stderr.on('data', chunk => { diagnostics += chunk })
    child.stdin.end(encodeFrame({ type: 'status' }))
    const [code] = await once(child, 'exit')
    const frame = Buffer.concat(chunks)
    const logPath = path.join(directory, 'native-host/host.log')
    const hostLog = existsSync(logPath) ? await readFile(logPath, 'utf8') : ''
    assert.equal(code, 0, diagnostics + hostLog + frame.subarray(4).toString())
    assert.equal(frame.readUInt32LE(0), frame.length - 4)
    assert.deepEqual(JSON.parse(frame.subarray(4).toString()), { ok: true, running: false })
    run('uninstall')
  } finally {
    run('cleanup')
    await rm(directory, { recursive: true })
  }
})
