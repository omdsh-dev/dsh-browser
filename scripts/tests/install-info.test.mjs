import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const artifacts = join(root, '.artifacts', 'install-info')
mkdirSync(artifacts, { recursive: true })
const run = mkdtempSync(join(artifacts, 'run-'))

function exec(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30_000, ...options })
  if (result.error) throw result.error
  assert.equal(result.status, 0, result.stdout + result.stderr)
  return result.stdout.trim()
}

/** A committed workspace whose installer exits immediately after the bootstrap handoff. */
function workspaceRepository(name) {
  const repository = join(run, name)
  for (const file of [
    'package.json',
    'pnpm-lock.yaml',
    'extensions/dsh-browser/package.json',
    'packages/browser/bridge-browser/package.json',
    'scripts/install.sh',
    'scripts/install.ps1',
  ]) {
    mkdirSync(dirname(join(repository, file)), { recursive: true })
    writeFileSync(join(repository, file), '\n')
  }
  const git = (...args) => exec('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', ...args], { cwd: repository })
  git('init', '-q')
  git('add', '.')
  git('commit', '-q', '-m', 'fixture')
  return { repository, git, commit: git('rev-parse', 'HEAD') }
}

function writeInfo(source, mode) {
  const filename = join(source, `${mode}-install-info.json`)
  exec(process.execPath, [join(root, 'scripts', 'write-install-info.mjs'), filename, mode, source, run,
    'edge', process.execPath, 'Lum1104/dsh-browser', 'main'])
  return JSON.parse(readFileSync(filename, 'utf8'))
}

test('records the managed archive commit in install metadata', () => {
  const source = join(run, 'managed')
  mkdirSync(source)
  const commit = 'b'.repeat(40)
  writeFileSync(join(source, '.managed-by-install-sh'), `${commit}\r\n`)
  assert.deepEqual(writeInfo(source, 'managed').source, { repository: 'Lum1104/dsh-browser', ref: 'main', commit })
  assert.equal(writeInfo(source, 'checkout').source, undefined)
  writeFileSync(join(source, '.managed-by-install-sh'), '')
  assert.equal(writeInfo(source, 'managed').source, undefined)
})

test('both installers pass their repository and ref to the metadata writer', () => {
  assert.match(readFileSync(join(root, 'scripts', 'install.sh'), 'utf8'), /"\$BROWSER_PATH" "\$REPOSITORY" "\$REMOTE_REF"/)
  assert.match(readFileSync(join(root, 'scripts', 'install.ps1'), 'utf8'), /\$Browser\.path \$Repository \$RemoteRef/)
})

test('install.sh stores the commit of the downloaded tarball', { skip: process.platform === 'win32' }, () => {
  const { git, commit } = workspaceRepository('tarball')
  const archive = join(run, 'source.tar.gz')
  git('archive', '--format=tar.gz', '--prefix=dsh-browser-main/', '-o', archive, 'HEAD')
  const bin = join(run, 'bin')
  mkdirSync(bin)
  const curl = join(bin, 'curl')
  writeFileSync(curl, `#!/bin/sh\nfor last; do :; done\ncp "$TEST_ARCHIVE" "$last"\n`)
  chmodSync(curl, 0o755)
  const home = join(run, 'home')
  const install = () => exec('bash', ['-s'], {
    cwd: run,
    input: readFileSync(join(root, 'scripts', 'install.sh'), 'utf8'),
    env: { ...process.env, DSH_HOME: home, TEST_ARCHIVE: archive, PATH: `${bin}${delimiter}${process.env.PATH}` },
  })
  const marker = join(home, 'dsh-browser', '.managed-by-install-sh')
  install()
  assert.equal(readFileSync(marker, 'utf8').trim(), commit)

  git('archive', '--format=tar.gz', '--prefix=dsh-browser-main/', '-o', archive, 'HEAD^{tree}')
  install()
  assert.equal(readFileSync(marker, 'utf8').trim(), '')
})

const powershells = [
  ...(process.platform === 'win32' ? ['powershell.exe'] : []),
  ...(process.env.TEST_PWSH === '1' ? ['pwsh'] : []),
]

for (const shell of powershells) {
  test(`${shell} reads the commit of a downloaded zip`, () => {
    const { git, commit } = workspaceRepository(`zip-${shell}`)
    const archive = join(run, `${shell}.zip`)
    const plain = join(run, `${shell}-plain.zip`)
    git('archive', '--format=zip', '--prefix=dsh-browser-main/', '-o', archive, 'HEAD')
    git('archive', '--format=zip', '--prefix=dsh-browser-main/', '-o', plain, 'HEAD^{tree}')
    const quote = value => `'${value.replaceAll("'", "''")}'`
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$ast = [System.Management.Automation.Language.Parser]::ParseFile(${quote(join(root, 'scripts', 'install.ps1'))}, [ref]$null, [ref]$null)`,
      "$definition = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Get-ArchiveCommit' }, $true)",
      'Invoke-Expression $definition.Extent.Text',
      `Write-Output ('[' + (Get-ArchiveCommit ${quote(archive)}) + '][' + (Get-ArchiveCommit ${quote(plain)}) + ']')`,
    ].join('\n')
    const output = exec(shell, ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')])
    assert.equal(output, `[${commit}][]`)
  })
}
