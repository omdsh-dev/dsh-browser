import { readFile, stat } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

/**
 * The dsh 0.2.1 plugin-manifest contract this package publishes: the runtime
 * refuses to load a plugin whose declared DSH range does not match, and the
 * Plugins page reads display text and the icon without activating the plugin.
 * These checks keep the manifest, the locale resources, and the icon in sync.
 */
const root = new URL('../', import.meta.url)
const readJson = async (relative: string): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(new URL(relative, root), 'utf8')) as Record<string, unknown>

const manifest = await readJson('package.json')
const dsh = manifest.dsh as {
  manifestVersion?: number
  bundle?: { patch?: unknown }
  client?: { platform?: string; inject?: string[] }
}
const engines = manifest.engines as { dsh?: string; node?: string }

describe('plugin manifest', () => {
  it('declares the dsh manifest format and runtime range', () => {
    expect(dsh.manifestVersion).toBe(1)
    expect(dsh.bundle?.patch).toBe('./cordis.patch.yml')
    expect(dsh.client?.platform).toBe('web')
    expect(dsh.client?.inject).toEqual(expect.arrayContaining(['@deepseek-ai/dsh-client-ui-slots']))
    expect(engines.dsh).toBe('^0.3.0-rc.1 || ^0.4.0-rc.1')
    expect(engines.node).toBe('^24.22.3 || >=26.13.1')
  })

  it('declares the supported range for runtime peer dependencies', () => {
    const peers = manifest.peerDependencies as Record<string, string>
    const dshPeers = Object.keys(peers).filter(name => name.startsWith('@deepseek-ai/dsh'))
    expect(dshPeers.length).toBeGreaterThan(0)
    for (const name of dshPeers) expect(peers[name]).toBe(engines.dsh)
    expect(peers['@deepseek-ai/cordis']).toBe('~4.2.0 || ~4.3.0')
    expect(peers['@deepseek-ai/schemastery']).toBe('~3.20.0 || ~3.21.0')
  })

  it('publishes the resources the Plugins page reads', () => {
    const exports = manifest.exports as Record<string, unknown>
    const files = manifest.files as string[]
    expect(Object.keys(exports)).toEqual(expect.arrayContaining([
      './client', './package.json', './locale/*.json',
    ]))
    expect(files).toEqual(expect.arrayContaining(['icon.svg', 'locale/*.json']))
    expect(manifest.icon).toBe('./icon.svg')
  })

  it('ships a self-contained icon within the size limit', async () => {
    const icon = await readFile(new URL('icon.svg', root), 'utf8')
    const size = (await stat(new URL('icon.svg', root))).size
    expect(size).toBeLessThanOrEqual(256 * 1024)
    expect(icon.trimStart().startsWith('<svg')).toBe(true)
    // An icon is rendered as an image, never inline HTML.
    expect(icon).not.toMatch(/<script|on\w+\s*=/i)
  })

  it.each(['en', 'zh'])('carries a complete %s plugin title and description', async (locale) => {
    const file = await readJson(`locale/${locale}.json`)
    const meta = file.meta as { title?: unknown; description?: unknown }
    expect(typeof meta.title).toBe('string')
    expect((meta.title as string).trim()).not.toBe('')
    expect(typeof meta.description).toBe('string')
    expect((meta.description as string).trim()).not.toBe('')
  })
})
