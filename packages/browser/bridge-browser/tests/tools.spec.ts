import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { BROWSER_TOOL_NAMES, registerBrowserTools } from '../src/tools.ts'

describe('registerBrowserTools', () => {
  function makeHarness() {
    const registered: { name: string; definition: Record<string, unknown> }[] = []
    const ctx = {
      tools: {
        register: vi.fn((definition: { name: string }) => {
          registered.push({ name: definition.name, definition: definition as Record<string, unknown> })
          return () => {}
        }),
      },
    } as unknown as Context
    const callDsh = vi.fn(async (
      _sessionId: string | undefined,
      _name: string,
      _args: Record<string, unknown>,
      _signal: AbortSignal,
      _timeoutMs?: number,
    ): Promise<unknown> => {
      return { text: 'ok' }
    })
    return { ctx, callDsh, registered }
  }

  it('registers the full v1 tool set', () => {
    const { ctx, callDsh, registered } = makeHarness()
    const disposers = registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    expect(registered.map((r) => r.name).sort()).toEqual([...BROWSER_TOOL_NAMES].sort())
    expect(disposers.size).toBe(BROWSER_TOOL_NAMES.length)
    for (const dispose of disposers.values()) dispose()
  })

  it('executes browser_click with mapped args', async () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_click')!
    const exec = { signal: new AbortController().signal }
    const result = await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({ index: 3, frame: 7 }, exec)
    expect(callDsh).toHaveBeenCalledWith(undefined, 'browser_click', { index: 3, frame: 7 }, exec.signal, 1_000)
    expect(result).toEqual({ text: 'ok' })

    await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({ text: '添加', exact: true }, exec)
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_click', { text: '添加', exact: true }, exec.signal, 1_000)

    await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({ selector: '.add-btn', nth: 0 }, exec)
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_click', { selector: '.add-btn', nth: 0 }, exec.signal, 1_000)

    await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({ index: 1, tabId: 42 }, exec)
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_click', { index: 1, tabId: 42 }, exec.signal, 1_000)
  })

  it('associates browser calls with the owning Agent session', async () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_click')!
    const exec = {
      signal: new AbortController().signal,
      agent: { id: 'session-browser' },
    }

    await (tool.definition.execute as (args: unknown, e: typeof exec) => Promise<unknown>)({ index: 3 }, exec)

    expect(callDsh).toHaveBeenCalledWith(
      'session-browser',
      'browser_click',
      { index: 3 },
      exec.signal,
      1_000,
    )
  })

  it('normalizes snapshot args (delta/region omitted when absent)', async () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_snapshot')!
    const exec = { signal: new AbortController().signal }
    await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({ delta: true }, exec)
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_snapshot', { delta: true }, exec.signal, 1_000)
    await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({}, exec)
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_snapshot', {}, exec.signal, 1_000)
    await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({ delta: true, region: 'main' }, exec)
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_snapshot', { delta: true, region: 'main' }, exec.signal, 1_000)
  })

  it('executes every remaining tool with mapped args', async () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const byName = new Map(registered.map((r) => [r.name, r.definition]))
    const exec = { signal: new AbortController().signal }
    const run = async (name: string, args: unknown): Promise<void> => {
      await (byName.get(name)!.execute as (a: unknown, e: { signal: AbortSignal }) => Promise<unknown>)(args, exec)
    }

    await run('browser_type', { index: 2, text: 'hello' })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_type', { index: 2, text: 'hello' }, exec.signal, 1_000)
    await run('browser_type', { index: 2, text: 'hello', replace: true })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_type', { index: 2, text: 'hello', replace: true }, exec.signal, 1_000)
    await run('browser_type', { index: 2, frame: 4, text: 'inside frame' })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_type', { index: 2, frame: 4, text: 'inside frame' }, exec.signal, 1_000)
    await run('browser_type', { selector: '#company', text: 'Acme', replace: true })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_type', { selector: '#company', text: 'Acme', replace: true }, exec.signal, 1_000)

    await run('browser_press', { key: 'Enter' })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_press', { key: 'Enter' }, exec.signal, 1_000)

    await run('browser_scroll', { direction: 'down', amount: 200 })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_scroll', { direction: 'down', amount: 200 }, exec.signal, 1_000)
    await run('browser_scroll', { direction: 'top' })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_scroll', { direction: 'top' }, exec.signal, 1_000)
    await run('browser_scroll', { direction: 'down', frame: 4 })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_scroll', { direction: 'down', frame: 4 }, exec.signal, 1_000)
    await run('browser_scroll', { direction: 'up', index: 7 })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_scroll', { direction: 'up', index: 7 }, exec.signal, 1_000)
    await run('browser_scroll', { direction: 'bottom', selector: '#pane' })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_scroll', { direction: 'bottom', selector: '#pane' }, exec.signal, 1_000)

    await run('browser_navigate', { url: 'https://example.com' })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_navigate', { url: 'https://example.com' }, exec.signal, 1_000)
    await run('browser_open_tab', { url: 'https://example.com/new' })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_open_tab', { url: 'https://example.com/new' }, exec.signal, 1_000)
    await run('browser_open_tab', { url: 'https://example.com/bg', active: false })
    expect(callDsh).toHaveBeenLastCalledWith(
      undefined,
      'browser_open_tab',
      { url: 'https://example.com/bg', active: false },
      exec.signal,
      1_000,
    )

    await run('browser_list_tabs', {})
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_list_tabs', {}, exec.signal, 1_000)
    await run('browser_follow_tab', { tabId: 17 })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_follow_tab', { tabId: 17 }, exec.signal, 1_000)
    await run('browser_follow_tab', { tabId: 17, activate: false })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_follow_tab', { tabId: 17, activate: false }, exec.signal, 1_000)
    await run('browser_close_tab', { tabId: 18 })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_close_tab', { tabId: 18 }, exec.signal, 1_000)

    for (const name of ['browser_back', 'browser_forward', 'browser_reload'] as const) {
      await run(name, {})
      expect(callDsh).toHaveBeenLastCalledWith(undefined, name, {}, exec.signal, 1_000)
    }

    await run('browser_get_text', { selector: '#main' })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_get_text', { selector: '#main' }, exec.signal, 1_000)
    await run('browser_get_text', {})
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_get_text', {}, exec.signal, 1_000)
    await run('browser_get_text', { selector: 'main', frame: 4 })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_get_text', { selector: 'main', frame: 4 }, exec.signal, 1_000)

    await run('browser_wait', { ms: 100 })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_wait', { ms: 100 }, exec.signal, 1_000)
    await run('browser_wait', {})
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_wait', {}, exec.signal, 1_000)
    await run('browser_wait', { frame: 4 })
    expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_wait', { frame: 4 }, exec.signal, 1_000)
  })

  it('normalizes every DSH parameter map to JSON Schema before registration', () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    for (const { definition } of registered) {
      const params = definition.parameters as { type?: unknown; properties?: unknown }
      expect(params.type).toBe('object')
      expect(params.properties).toBeDefined()
    }
    const click = registered.find(({ name }) => name === 'browser_click')!.definition.parameters as {
      properties: Record<string, unknown>
      required?: string[]
    }
    // 元素编号和 selector 互斥，由扩展验证实际目标。
    expect(click.properties.index).toBeDefined()
    expect(click.properties.selector).toBeDefined()
    expect(click.properties.action).toBeDefined()
    expect(click.required ?? []).not.toContain('index')
  })

  it('declares cooperative timeoutMs on every tool', () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 5_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    for (const { definition } of registered) {
      expect(definition.timeoutMs).toBe(5_000)
    }
  })

  it('keeps model-facing tool schemas in English', () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 5_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const han = /\p{Script=Han}/u
    for (const { definition } of registered) {
      expect(String(definition.description)).not.toMatch(han)
      expect(JSON.stringify(definition.parameters)).not.toMatch(han)
    }
  })

  it('keeps model-facing tool descriptions concise', () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 5_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const descriptionChars = registered.reduce((sum, { definition }) => sum + String(definition.description).length, 0)
    expect(descriptionChars / registered.length).toBeLessThan(170)
    expect(descriptionChars).toBeLessThan(3_100)
  })

  it('exposes optional frame routing on frame-local tools only', () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 5_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const byName = new Map(registered.map((entry) => [entry.name, entry.definition]))
    for (const name of ['browser_snapshot', 'browser_click', 'browser_type', 'browser_press', 'browser_scroll', 'browser_get_text', 'browser_wait', 'browser_clipboard', 'browser_upload']) {
      const params = byName.get(name)!.parameters as { properties: { frame?: { type?: unknown } } }
      expect(params.properties.frame?.type).toBe('number')
    }
    for (const name of ['browser_navigate', 'browser_open_tab', 'browser_list_tabs', 'browser_follow_tab', 'browser_close_tab', 'browser_back', 'browser_forward', 'browser_reload']) {
      const params = byName.get(name)!.parameters as { properties: { frame?: unknown } }
      expect(params.properties.frame).toBeUndefined()
    }
  })

  it('declares the input-layer tools and their payload schemas', () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 5_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const byName = new Map(registered.map((entry) => [entry.name, entry.definition]))
    const clipboard = byName.get('browser_clipboard')!.parameters as {
      properties: Record<string, { type?: unknown; enum?: unknown[] }>
      required?: string[]
    }
    expect(clipboard.required).toContain('action')
    expect(clipboard.properties.action?.enum).toEqual(['write', 'paste'])
    const upload = byName.get('browser_upload')!.parameters as {
      properties: Record<string, { type?: unknown; items?: unknown }>
      required?: string[]
    }
    expect(upload.required).toContain('paths')
    expect(upload.properties.paths).toMatchObject({ type: 'array' })
    const snapshot = byName.get('browser_snapshot')!.parameters as { properties: Record<string, { type?: unknown }> }
    expect(snapshot.properties.query).toMatchObject({ type: 'object' })
    expect(snapshot.properties.frame).toMatchObject({ type: 'number' })
    const follow = byName.get('browser_follow_tab')!.parameters as { properties: Record<string, unknown> }
    expect(follow.properties.activate).toBeDefined()
    const scroll = byName.get('browser_scroll')!.parameters as { properties: Record<string, unknown>; required?: string[] }
    expect(scroll.required).toContain('direction')
  })

  it('validates upload paths on the host before dispatching', async () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_upload')!
    const exec = { signal: new AbortController().signal }
    const run = tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>
    const dir = mkdtempSync(join(tmpdir(), 'dsh-upload-'))
    try {
      const file = join(dir, 'a.pdf')
      writeFileSync(file, 'pdf')
      await run({ selector: '#file', paths: [file] }, exec)
      expect(callDsh).toHaveBeenLastCalledWith(undefined, 'browser_upload', { selector: '#file', paths: [file] }, exec.signal, 1_000)
      await expect(run({ selector: '#file', paths: [join(dir, 'missing.pdf')] }, exec))
        .rejects.toThrow(/does not exist/)
      await expect(run({ selector: '#file', paths: ['relative.pdf'] }, exec)).rejects.toThrow(/absolute/)
      await expect(run({ selector: '#file', paths: [dir] }, exec)).rejects.toThrow(/regular file/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('falls back to a no-text payload when the extension returns non-text', async () => {
    const { ctx, callDsh, registered } = makeHarness()
    callDsh.mockResolvedValueOnce(null)
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_wait')!
    const exec = { signal: new AbortController().signal }
    const result = await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({}, exec)
    expect(result).toEqual({ text: expect.stringContaining('no text') })
  })

  it('renders the canonical result as one text block', () => {
    const { ctx, callDsh, registered } = makeHarness()
    registerBrowserTools(ctx, { callDsh }, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_click')!
    const output = tool.definition.output as { render: (args: unknown, value: unknown) => unknown }
    expect(output.render({}, { text: 'hello' })).toEqual([{ type: 'text', text: 'hello' }])
  })
})
