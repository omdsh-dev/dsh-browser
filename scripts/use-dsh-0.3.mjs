// Retarget a disposable checkout to the oldest supported DSH release so CI can
// verify that the plugin still builds and runs there. Rewrites tracked files.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const read = file => readFileSync(new URL(file, root), 'utf8')
const write = (file, text) => writeFileSync(new URL(file, root), text)

const from = JSON.parse(read('package.json')).dependencies['@deepseek-ai/dsh']
const to = '0.3.0-rc.1'
assert.match(from, /^0\.4\./u, `expected a DSH 0.4 workspace, found ${from}`)

const framework = {
  '@deepseek-ai/cordis': '~4.2.0',
  '@deepseek-ai/cordis-plugin-group': '~1.2.0',
  '@deepseek-ai/cordis-plugin-include': '~1.2.0',
  '@deepseek-ai/cordis-plugin-loader': '~1.2.0',
  '@deepseek-ai/schemastery': '~3.20.0',
}

function retarget(dependencies) {
  return Object.fromEntries(Object.entries(dependencies)
    .filter(([name]) => name !== '@deepseek-ai/dsh-session-search')
    .map(([name, version]) => [name, framework[name] ?? (version === from ? to : version)]))
}

const workspace = JSON.parse(read('package.json'))
workspace.dependencies = retarget(workspace.dependencies)
workspace.dependencies['@deepseek-ai/dsh-workflow'] = to
write('package.json', `${JSON.stringify(workspace, null, 2)}\n`)

const bridgeFile = 'packages/browser/bridge-browser/package.json'
const bridge = JSON.parse(read(bridgeFile))
bridge.devDependencies = retarget(bridge.devDependencies)
write(bridgeFile, `${JSON.stringify(bridge, null, 2)}\n`)

const mcpFile = 'packages/browser/mcp-browser/package.json'
const mcp = JSON.parse(read(mcpFile))
mcp.dependencies = retarget(mcp.dependencies)
write(mcpFile, `${JSON.stringify(mcp, null, 2)}\n`)

// The security patch is scoped to the workspace release; this check skips it.
const settings = read('pnpm-workspace.yaml')
  .replace(/^ {2}'@deepseek-ai\/dsh-upstream-skills@[^\n]*\n/gmu, '')
  .replace(/^patchedDependencies:\n/mu, '')
write('pnpm-workspace.yaml', settings)
console.log(`Retargeted the workspace from DSH ${from} to ${to}`)
