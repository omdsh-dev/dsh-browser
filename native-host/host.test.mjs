import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { encodeFrame, handleCommand, readFrame } from './host.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('native framing accepts fragmented UTF-8 and rejects incomplete or oversized frames', async () => {
  const value = { type: 'status', text: '启动服务' }
  const frame = encodeFrame(value)
  assert.deepEqual(await readFrame(Readable.from([frame.subarray(0, 2), frame.subarray(2, 7), frame.subarray(7)])), value)
  await assert.rejects(readFrame(Readable.from([frame.subarray(0, 7)])), /Incomplete/)
  const oversized = Buffer.alloc(4)
  oversized.writeUInt32LE(1024 * 1024 + 1)
  await assert.rejects(readFrame(Readable.from([oversized])), /length/)
  await assert.rejects(handleCommand({ type: 'unknown' }), /Unknown/)
})

test('real DSH instances retain ownership across starts and reject stopping another instance', { timeout: 180_000 }, async () => {
  await mkdir(path.join(root, '.artifacts'), { recursive: true })
  const directory = await mkdtemp(path.join(root, '.artifacts/native-'))
  const instances = []
  const command = async (args, home) => {
    const child = spawn(process.execPath, [path.join(root, 'node_modules/@deepseek-ai/dsh/lib/bin.js'), ...args], {
      cwd: root, env: { ...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const [code] = await once(child, 'exit')
    assert.equal(code, 0, output)
  }
  try {
    for (const name of ['first', 'second']) {
      const options = { root, home: path.join(directory, name, 'home'), stateDir: path.join(directory, name, 'state') }
      await command(['plugin', '--profile', 'web', 'add', '-w', `@yuxianglin/dsh-bridge-browser@link:${path.join(root, 'packages/browser/bridge-browser')}`], options.home)
      const result = await handleCommand({ type: 'ensure-host' }, options)
      assert.equal(result.spawned, true)
      instances.push({ options, result })
    }
    const [first, second] = instances
    assert.notEqual(first.result.beacon.pid, second.result.beacon.pid)
    assert.notEqual(first.result.beacon.wsUrl, second.result.beacon.wsUrl)
    const again = await handleCommand({ type: 'ensure-host' }, second.options)
    assert.deepEqual(again.beacon, second.result.beacon)
    assert.notEqual(again.spawned, true)
    await assert.rejects(handleCommand({ type: 'stop-host', bridgeUrl: first.result.beacon.wsUrl }, second.options), /does not match/)
    await assert.rejects(handleCommand({ type: 'stop-host', bridgeUrl: 'ws://example.com/ext/bridge' }, second.options), /local bridge/)
    const statePath = path.join(second.options.stateDir, 'host-state.json')
    const state = await readFile(statePath, 'utf8')
    const changed = JSON.parse(state)
    changed.beacon.startedAt = '1970-01-01T00:00:00Z'
    await writeFile(statePath, JSON.stringify(changed))
    await assert.rejects(handleCommand({ type: 'stop-host', bridgeUrl: second.result.beacon.wsUrl }, second.options), /does not match/)
    await writeFile(statePath, state)
    assert.equal((await handleCommand({ type: 'stop-host', bridgeUrl: second.result.beacon.wsUrl }, second.options)).stopped, true)
    second.result = undefined
    assert.equal((await handleCommand({ type: 'status' }, first.options)).running, true)
    assert.equal((await handleCommand({ type: 'status' }, second.options)).running, false)
    second.result = await handleCommand({ type: 'ensure-host' }, second.options)
    assert.equal(second.result.spawned, true)
  } finally {
    for (const instance of instances) {
      if (instance.result) await handleCommand({ type: 'stop-host', bridgeUrl: instance.result.beacon.wsUrl }, instance.options)
    }
    await rm(directory, { recursive: true })
  }
})
