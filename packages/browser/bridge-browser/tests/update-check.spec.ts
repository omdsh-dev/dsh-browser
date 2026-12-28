import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BRIDGE_UPDATE_CHECK_PATH, checkForUpdate, parseUpdateSource } from '../src/update-check.ts'

const COMMIT = 'a'.repeat(40)
const SOURCE = { repository: 'Lum1104/dsh-browser', ref: 'main', commit: COMMIT }

let dir: string
let installInfoFile: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-update-check-'))
  installInfoFile = join(dir, 'install-info.json')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function record(info: unknown): Promise<void> {
  await writeFile(installInfoFile, JSON.stringify(info))
}

function github(body: unknown, status = 200) {
  return vi.fn(async (_input: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status }))
}

describe('checkForUpdate', () => {
  it('reports a newer upstream commit with a comparison link', async () => {
    await record({ mode: 'managed', source: SOURCE })
    const fetchImpl = github({ status: 'ahead' })
    await expect(checkForUpdate({ installInfoFile, fetchImpl })).resolves.toEqual({
      status: 'update-available',
      commit: COMMIT,
      compareUrl: `https://github.com/Lum1104/dsh-browser/compare/${COMMIT}...main`,
    })
    expect(fetchImpl.mock.calls[0]?.[0])
      .toBe(`https://api.github.com/repos/Lum1104/dsh-browser/compare/${COMMIT}...main?per_page=1`)
  })

  it.each([
    ['identical', 'up-to-date'],
    ['behind', 'up-to-date'],
    ['diverged', 'update-available'],
    ['unknown', 'unavailable'],
  ])('maps the GitHub comparison status %s to %s', async (status, expected) => {
    await record({ mode: 'managed', source: SOURCE })
    const result = await checkForUpdate({ installInfoFile, fetchImpl: github({ status }) })
    expect(result.status).toBe(expected)
  })

  it('reports GitHub and network failures', async () => {
    await record({ mode: 'managed', source: SOURCE })
    await expect(checkForUpdate({ installInfoFile, fetchImpl: github({}, 403) }))
      .resolves.toEqual({ status: 'unavailable', reason: 'http' })
    await expect(checkForUpdate({ installInfoFile, fetchImpl: async () => { throw new Error('offline') } }))
      .resolves.toEqual({ status: 'unavailable', reason: 'network' })
    await expect(checkForUpdate({ installInfoFile, fetchImpl: async () => new Response('nope') }))
      .resolves.toEqual({ status: 'unavailable', reason: 'invalid-response' })
  })

  it('does not contact GitHub without a managed commit', async () => {
    const fetchImpl = github({ status: 'ahead' })
    await expect(checkForUpdate({ installInfoFile, fetchImpl }))
      .resolves.toEqual({ status: 'unavailable', reason: 'no-install-info' })
    await record({ mode: 'checkout', sourceRoot: dir })
    await expect(checkForUpdate({ installInfoFile, fetchImpl }))
      .resolves.toEqual({ status: 'unavailable', reason: 'checkout' })
    await record({ mode: 'managed' })
    await expect(checkForUpdate({ installInfoFile, fetchImpl }))
      .resolves.toEqual({ status: 'unavailable', reason: 'no-commit' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('parseUpdateSource', () => {
  it('accepts a recorded repository, ref, and commit', () => {
    expect(parseUpdateSource({ mode: 'managed', source: SOURCE })).toEqual(SOURCE)
    expect(parseUpdateSource({ mode: 'managed', source: { ...SOURCE, ref: 'release/1.x' } }))
      .toEqual({ ...SOURCE, ref: 'release/1.x' })
  })

  it.each(['owner', 'owner/..', 'owner/.', 'owner/repo/extra', '../repo', 'owner/repo?x=1', '-owner/repo'])(
    'rejects the repository %s', (repository) => {
      expect(parseUpdateSource({ mode: 'managed', source: { ...SOURCE, repository } })).toBe('invalid-source')
    })

  it.each(['', '../main', 'a..b', 'a//b', 'main/', 'main?x', 'main#x', '/main'])(
    'rejects the ref %j', (ref) => {
      expect(parseUpdateSource({ mode: 'managed', source: { ...SOURCE, ref } })).toBe('invalid-source')
    })

  it('rejects a malformed commit', () => {
    expect(parseUpdateSource({ mode: 'managed', source: { ...SOURCE, commit: 'main' } })).toBe('no-commit')
  })
})

interface Element {
  type: unknown
  props: Record<string, unknown>
  children: unknown[]
}

function elements(node: unknown): Element[] {
  if (typeof node !== 'object' || node === null) return []
  const element = node as Element
  return [element, ...element.children.flatMap(elements)]
}

/** Load the browser half with a minimal hook runtime. */
async function loadClient(fetchImpl: unknown) {
  const state: unknown[] = []
  let cursor = 0
  const writeText = vi.fn(async (_value: string) => {})
  const React = {
    useRef: () => ({ current: null }),
    useEffect: (effect: () => void) => {
      const index = cursor++
      if (index in state) return
      state[index] = true
      effect()
    },
    createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) =>
      ({ type, props: props ?? {}, children }),
    useState: (initial: unknown) => {
      const index = cursor++
      if (!(index in state)) state[index] = initial
      return [state[index], (value: unknown) => { state[index] = value }]
    },
    useCallback: (callback: unknown) => callback,
  }
  let factory: ((require: (id: string) => unknown) => { apply: (ctx: unknown) => void }) | undefined
  const window = {
    location: { origin: 'http://127.0.0.1:3080' },
    __ModuleLoader__: { load: (entry: { factory: typeof factory }) => { factory = entry.factory } },
  }
  const source = await readFile(new URL('../src/client.js', import.meta.url), 'utf8')
  runInNewContext(source, { window, fetch: fetchImpl, AbortSignal, navigator: { language: 'en', clipboard: { writeText } } })

  const slots = new Map<string, { options: Record<string, unknown>; component: (props: unknown) => Element | null }>()
  let dictionaries: Record<string, Record<string, string>> = {}
  factory!(() => React).apply({
    effect: (fn: () => unknown) => fn(),
    locale: { register: (_ns: string, value: typeof dictionaries) => { dictionaries = value } },
    inputTriggers: { registerSource: () => () => {} },
    slots: {
      inject: (_name: string, fn: () => unknown) => fn(),
      register: (options: { name: string }, component: (props: unknown) => Element | null) => {
        slots.set(options.name, { options, component })
      },
    },
  })
  const t = (key: string) => {
    const text = dictionaries.en?.[key]
    if (text === undefined) throw new Error(`missing ${key}`)
    return text
  }
  const render = (element: Element) => {
    cursor = 0
    return elements((element.type as (props: unknown) => Element)(element.props))
  }
  return { slots, dictionaries, t, render, writeText }
}

describe('plugin connection settings', () => {
  it.each([false, true])('copies the correct field (token: %s) and keeps the token masked', async secret => {
    const wsUrl = 'ws://127.0.0.1:43189/ext/bridge'
    const token = 'test-only-token'
    const fetchImpl = github(secret ? { token } : { wsUrl })
    const client = await loadClient(fetchImpl)
    const bundle = client.slots.get('plugins.bundle.config')!
    const row = client.slots.get('plugins.row.config')!
    expect(bundle.options.key).toBe('@yuxianglin/dsh-bridge-browser')
    expect(row.options.key).toBe(bundle.options.key + '#bridge-browser')
    expect(row.component).toBe(bundle.component)
    const settings = bundle.component({ t: client.t })!
    const field = settings.children[secret ? 1 : 0] as Element
    await vi.waitFor(() => {
      const tree = client.render(field)
      expect(tree.find(el => el.type === 'code')?.children).toEqual([secret ? '••••••••••••' : wsUrl])
    })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://127.0.0.1:3080/ext/bridge-' + (secret ? 'token' : 'config'))
    const copy = client.render(field).find(el => el.type === 'button' && el.children[0] === 'Copy')!
    ;(copy.props.onClick as () => void)()
    expect(client.writeText).toHaveBeenCalledWith(secret ? token : wsUrl)
  })
})

describe('plugin page update check', () => {
  it('renders only on this plugin and shows the result of a check', async () => {
    const compareUrl = `https://github.com/Lum1104/dsh-browser/compare/${COMMIT}...main`
    const fetchImpl = github({ status: 'update-available', commit: COMMIT, compareUrl })
    const client = await loadClient(fetchImpl)
    const slot = client.slots.get('plugins.detail.section')!
    expect(slot.options.locale).toBe('bridge-browser')
    expect(slot.component({ t: client.t, subject: { kind: 'bundle', pkg: { name: 'other' } } })).toBeNull()
    expect(slot.component({ t: client.t, subject: { kind: 'item', id: 'x' } })).toBeNull()

    const section = slot.component({
      t: client.t,
      subject: { kind: 'bundle', pkg: { name: '@yuxianglin/dsh-bridge-browser' } },
    })!
    const button = client.render(section).find(element => element.type === 'button')!
    expect(fetchImpl).not.toHaveBeenCalled()
    ;(button.props.onClick as () => void)()
    await vi.waitFor(() => {
      const tree = client.render(section)
      expect(tree.find(element => element.type === 'a')?.props.href).toBe(compareUrl)
      expect(tree.find(element => element.props.role === 'status')?.children)
        .toEqual([client.t('updateCheck.available')])
    })
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(`http://127.0.0.1:3080${BRIDGE_UPDATE_CHECK_PATH}`)
    expect(Object.keys(client.dictionaries.zh!)).toEqual(Object.keys(client.dictionaries.en!))
  })

  it('shows an unavailable status when the request fails', async () => {
    const client = await loadClient(github({}, 403))
    const section = client.slots.get('plugins.detail.section')!.component({
      t: client.t,
      subject: { kind: 'bundle', pkg: { name: '@yuxianglin/dsh-bridge-browser' } },
    })!
    ;(client.render(section).find(element => element.type === 'button')!.props.onClick as () => void)()
    await vi.waitFor(() => {
      expect(client.render(section).find(element => element.props.role === 'status')?.children)
        .toEqual([client.t('updateCheck.unavailable')])
    })
  })
})
