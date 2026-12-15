import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const artifacts = join(root, '.artifacts/security-tests')
await mkdir(artifacts, { recursive: true })
const directory = await mkdtemp(join(artifacts, 'run-'))
process.env.DSH_HOME = join(directory, 'home')

const require = createRequire(join(root, 'package.json'))
const anchor = require.resolve('@deepseek-ai/dsh/package.json')
const hostRequire = createRequire(anchor)
const { createRuntimeResolution } = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-app-boot')).href)
const resolution = await createRuntimeResolution({ installAnchor: anchor, home: directory })
const providers = new Map(resolution.entries.map(entry => [entry.name, entry.packageDir]))
const upstreamRequire = createRequire(join(providers.get('@deepseek-ai/dsh-upstream-skills'), 'package.json'))
const { default: UpstreamSkills } = await import(pathToFileURL(upstreamRequire.resolve('@deepseek-ai/dsh-upstream-skills')).href)
const { SkillRegistry } = await import(pathToFileURL(upstreamRequire.resolve('@deepseek-ai/dsh-skill')).href)
const { Context } = await import(pathToFileURL(upstreamRequire.resolve('@deepseek-ai/cordis')).href)
const tar = upstreamRequire('tar')
const extensionRequire = createRequire(join(root, 'extensions/dsh-browser/package.json'))
const bridgeRequire = createRequire(join(root, 'packages/browser/bridge-browser/package.json'))

const file = (path, content) => new tar.WriteEntry({ path, mode: 0o644 }, content)
const license = file('repo/LICENSE', 'License\n')
const skill = file('repo/skills/example.md', 'Skill contents\n')
const selected = new Map([['LICENSE', Buffer.from('License\n')], ['skills/example.md', Buffer.from('Skill contents\n')]])
const digest = createHash('sha256')
for (const [path, content] of selected) digest.update(`${path}\0${content.length}\0`).update(content)
const selection = {
  repository: 'security/fixture', commit: 'pinned-commit', directory: 'skills',
  license: 'LICENSE', exclude: ['skills/excluded.md'], bytes: 23, sha256: digest.digest('hex'),
}
const entry = join(directory, 'SKILL.md')
await writeFile(entry, '---\nname: security-fixture\ndescription: Security regression fixture\n---\nRead example.md.\n')

async function archive(entries) {
  return Buffer.from(await new Response(tar.create({ gzip: true }, entries)).arrayBuffer())
}

// 通过真实 HTTP 下载、Cordis 服务和发布后的模块验证归档安装。
async function installation(t, entries, overrides = {}) {
  const bytes = await archive(entries)
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/gzip' })
    response.end(bytes)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  new SkillRegistry(ctx)
  const upstream = new UpstreamSkills(ctx, {
    skillsUrls: [`http://127.0.0.1:${server.address().port}`], skillsTimeoutMs: 5000,
  })
  const handle = upstream.register({ name: `security-${randomUUID()}`, entry, set: { ...selection, ...overrides } })
  return handle
}

function includesCause(error, pattern) {
  for (let cause = error; cause; cause = cause.cause) {
    if (pattern.test(String(cause.message))) return true
  }
  return false
}

test('upstream skills install from a streamed gzip archive and retain only selected files', async t => {
  const handle = await installation(t, [license, skill, file('repo/skills/excluded.md', 'excluded'), file('repo/unrelated.txt', 'ignored')])
  await handle.install(AbortSignal.timeout(5000))
  assert.equal(handle.installed(), true)
  for (const [path, content] of selected) assert.deepEqual(await readFile(join(handle.directory, path)), content)
  await assert.rejects(readFile(join(handle.directory, 'skills/excluded.md')), { code: 'ENOENT' })
  await assert.rejects(readFile(join(handle.directory, 'unrelated.txt')), { code: 'ENOENT' })
})

for (const [name, entries, overrides, expected] of [
  ['duplicate files', [license, skill, skill], {}, /twice/],
  ['multiple archive roots', [license, file('other/skills/example.md', 'Skill contents\n')], {}, /top-level directory/],
  ['missing license', [skill], {}, /no LICENSE/],
  ['oversized selected files', [license, skill], { bytes: 10 }, /exceed 10 bytes/],
  ['incorrect content digest', [license, file('repo/skills/example.md', 'Changed text!\n')], {}, /pinned digest/],
  ['symbolic links', [license, new tar.WriteEntry({ path: 'repo/skills/link', type: 'SymbolicLink', linkpath: '../LICENSE' })], {}, /not a regular file/],
]) {
  test(`upstream skills reject ${name} before publishing`, async t => {
    const handle = await installation(t, entries, overrides)
    await assert.rejects(handle.install(AbortSignal.timeout(5000)), error => includesCause(error, expected))
    assert.equal(handle.installed(), false)
  })
}

test('tar keeps a newline inside its PAX path instead of accepting a forged path field', async () => {
  const path = `repo/${'a'.repeat(100)}\n21 path=package.json\n`
  const bytes = await archive([file(path, 'untrusted')])
  const paths = []
  await tar.list({ input: bytes, strict: true, onEntry: item => { paths.push(item.path) } })
  assert.deepEqual(paths, [path])
})

test('tar rejects chained symlinks that escape the extraction directory', { skip: process.platform === 'win32' }, async () => {
  const cwd = await mkdtemp(join(directory, 'links-'))
  const bytes = await archive([
    new tar.WriteEntry({ path: 'sub', type: 'Directory', mode: 0o755 }),
    new tar.WriteEntry({ path: 'sub/up', type: 'SymbolicLink', linkpath: '..' }),
    new tar.WriteEntry({ path: 'escape', type: 'SymbolicLink', linkpath: 'sub/up/..' }),
  ])
  await assert.rejects(tar.extract({ input: bytes, cwd, strict: true }), /linkpath|symbolic|symlink/i)
})

test('tar bounds the depth of symbolic-link targets', async () => {
  const cwd = await mkdtemp(join(directory, 'depth-'))
  const bytes = await archive([new tar.WriteEntry({ path: 'link', type: 'SymbolicLink', linkpath: 'a/'.repeat(1200) + 'a' })])
  await assert.rejects(tar.extract({ input: bytes, cwd, strict: true }), /deep|depth|linkpath/i)
})

test('DOMPurify template protection survives reparsing nested forms', () => {
  const { JSDOM } = extensionRequire('jsdom')
  const window = new JSDOM('').window
  const purify = extensionRequire('dompurify')(window)
  try {
    const clean = purify.sanitize('<form><div>{</form><form>{constructor.constructor("alert(1)")()}</form>}', { SAFE_FOR_TEMPLATES: true })
    const target = window.document.createElement('div')
    target.innerHTML = clean
    assert.doesNotMatch(target.textContent, /\{\{|\}\}/)
  } finally {
    window.close()
  }
})

test('ws closes a connection once automatic pong responses exceed the configured bound', async t => {
  const { WebSocket, WebSocketServer } = bridgeRequire('ws')
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, maxPendingAutoPongs: 1 })
  await once(server, 'listening')
  const connected = once(server, 'connection')
  const client = new WebSocket(`ws://127.0.0.1:${server.address().port}`)
  const opened = once(client, 'open')
  t.after(() => {
    client.terminate()
    for (const socket of server.clients) socket.terminate()
    return new Promise(resolve => server.close(resolve))
  })
  const [peer] = await connected
  await opened
  const closed = once(peer, 'close')
  client.pause()
  for (let index = 0; index < 100; index++) client.ping(Buffer.alloc(125))
  const [code] = await closed
  assert.equal(code, 1006)
})

test('cross-spawn preserves arguments through real Windows batch files', { skip: process.platform !== 'win32' }, async () => {
  const clientRequire = createRequire(join(providers.get('@deepseek-ai/dsh-mcp-client'), 'package.json'))
  const sdkRequire = createRequire(clientRequire.resolve('@modelcontextprotocol/client'))
  const spawn = sdkRequire('cross-spawn')
  const echo = join(directory, 'echo.mjs')
  const command = join(directory, 'argument relay.cmd')
  await writeFile(echo, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))\n')
  await writeFile(command, `@"${process.execPath}" "${echo}" %*\r\n`)
  const args = ['alpha', '" & echo injected & "', 'x\\\\\\" --extra', '%DSH_SECURITY_TEST_VALUE%', '!DSH_SECURITY_TEST_VALUE!', 'C:\\folder\\\\']
  for (const program of [command, `"${command}"`]) {
    const result = spawn.sync(program, args, {
      encoding: 'utf8', timeout: 5000, env: { ...process.env, DSH_SECURITY_TEST_VALUE: 'expanded' },
    })
    assert.equal(result.error, undefined)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), args)
  }
})
