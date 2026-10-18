import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { BridgeServer } from '../src/server.ts'
import { browserPrompt } from '../src/browser-projection.ts'
import { registerBrowserDevTools } from '../src/devtools-tools.ts'
import { registerBrowserFeishuTools } from '../src/feishu-tools.ts'
import { registerScreenshotTool } from '../src/screenshot-tools.ts'
import { BROWSER_TOOL_NAMES, createBrowserToolCall, registerBrowserTools } from '../src/tools.ts'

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
    const requestTool = vi.fn(async (_name: string, _args: Record<string, unknown>, _signal: AbortSignal, _timeoutMs?: number): Promise<unknown> => {
      return { text: 'ok' }
    })
    const bridge = { requestTool } as unknown as BridgeServer
    return { ctx, bridge, requestTool, registered }
  }

  it('registers the grouped browser tool set', () => {
    const { ctx, bridge, registered } = makeHarness()
    const disposers = registerBrowserTools(ctx, bridge, { debuggerInput: true, toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    expect(registered.map((r) => r.name).sort()).toEqual([...BROWSER_TOOL_NAMES].sort())
    expect(disposers.size).toBe(BROWSER_TOOL_NAMES.length)
    for (const dispose of disposers.values()) dispose()
  })

  it('executes browser_click with mapped args', async () => {
    const { ctx, bridge, requestTool, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_click')!
    const exec = { signal: new AbortController().signal }
    const result = await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({ index: 3, frame: 7 }, exec)
    expect(requestTool).toHaveBeenCalledWith('browser_click', { index: 3, frame: 7 }, exec.signal, 1_000)
    expect(result).toEqual({ text: 'ok' })
  })

  it('associates browser calls with the owning Agent session', async () => {
    const { ctx, bridge, requestTool, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_click')!
    const exec = {
      signal: new AbortController().signal,
      agent: { id: 'session-browser' },
    }

    await (tool.definition.execute as (args: unknown, e: typeof exec) => Promise<unknown>)({ index: 3 }, exec)

    expect(requestTool).toHaveBeenCalledWith(
      'browser_click',
      { index: 3 },
      exec.signal,
      1_000,
      'session-browser',
    )
  })

  it('normalizes snapshot args (delta/region omitted when absent)', async () => {
    const { ctx, bridge, requestTool, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_snapshot')!
    const exec = { signal: new AbortController().signal }
    await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({ delta: true }, exec)
    expect(requestTool).toHaveBeenLastCalledWith('browser_snapshot', { delta: true }, exec.signal, 1_000)
    await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({}, exec)
    expect(requestTool).toHaveBeenLastCalledWith('browser_snapshot', {}, exec.signal, 1_000)
    await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({ delta: true, region: 'main' }, exec)
    expect(requestTool).toHaveBeenLastCalledWith('browser_snapshot', { delta: true, region: 'main' }, exec.signal, 1_000)
  })

  it('executes every remaining tool with mapped args', async () => {
    const { ctx, bridge, requestTool, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const byName = new Map(registered.map((r) => [r.name, r.definition]))
    const exec = { signal: new AbortController().signal }
    const run = async (name: string, args: unknown): Promise<void> => {
      await (byName.get(name)!.execute as (a: unknown, e: { signal: AbortSignal }) => Promise<unknown>)(args, exec)
    }

    await run('browser_type', { index: 2, text: 'hello' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_type', { index: 2, text: 'hello' }, exec.signal, 1_000)
    await run('browser_type', { index: 2, text: 'hello', replace: true })
    expect(requestTool).toHaveBeenLastCalledWith('browser_type', { index: 2, text: 'hello', replace: true }, exec.signal, 1_000)
    await run('browser_type', { index: 2, frame: 4, text: 'inside frame' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_type', { index: 2, frame: 4, text: 'inside frame' }, exec.signal, 1_000)

    await run('browser_press', { key: 'Enter' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_press', { key: 'Enter' }, exec.signal, 1_000)

    await run('browser_scroll', { direction: 'down', amount: 200 })
    expect(requestTool).toHaveBeenLastCalledWith('browser_scroll', { direction: 'down', amount: 200 }, exec.signal, 1_000)
    await run('browser_scroll', { direction: 'top' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_scroll', { direction: 'top' }, exec.signal, 1_000)
    await run('browser_scroll', { direction: 'down', frame: 4 })
    expect(requestTool).toHaveBeenLastCalledWith('browser_scroll', { direction: 'down', frame: 4 }, exec.signal, 1_000)

    await run('browser_navigate', { url: 'https://example.com' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_navigate', { url: 'https://example.com' }, exec.signal, 1_000)
    await run('browser_tabs', { action: 'open', url: 'https://example.com/new' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_open_tab', { url: 'https://example.com/new' }, exec.signal, 1_000)
    await run('browser_tabs', { action: 'open', url: 'https://example.com/bg', activate: false })
    expect(requestTool).toHaveBeenLastCalledWith(
      'browser_open_tab',
      { url: 'https://example.com/bg', active: false },
      exec.signal,
      1_000,
    )
    await run('browser_open_window', { url: 'https://example.com/win' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_open_window', { url: 'https://example.com/win' }, exec.signal, 1_000)
    await run('browser_open_window', { url: 'https://example.com/win-bg', focused: false })
    expect(requestTool).toHaveBeenLastCalledWith(
      'browser_open_window',
      { url: 'https://example.com/win-bg', focused: false },
      exec.signal,
      1_000,
    )

    await run('browser_tabs', { action: 'list' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_list_tabs', {}, exec.signal, 1_000)
    await run('browser_tabs', { action: 'follow', tabId: 17 })
    expect(requestTool).toHaveBeenLastCalledWith('browser_follow_tab', { tabId: 17 }, exec.signal, 1_000)
    await run('browser_tabs', { action: 'follow', tabId: 17, activate: true })
    expect(requestTool).toHaveBeenLastCalledWith('browser_follow_tab', { tabId: 17, activate: true }, exec.signal, 1_000)
    await run('browser_tabs', { action: 'close', tabId: 18 })
    expect(requestTool).toHaveBeenLastCalledWith('browser_close_tab', { tabId: 18 }, exec.signal, 1_000)

    for (const name of ['browser_back', 'browser_forward', 'browser_reload'] as const) {
      await run('browser_navigate', { action: name.slice('browser_'.length) })
      expect(requestTool).toHaveBeenLastCalledWith(name, {}, exec.signal, 1_000)
    }

    await run('browser_navigate', { action: 'goto', url: 'https://example.com' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_navigate', { url: 'https://example.com' }, exec.signal, 1_000)

    requestTool.mockClear()
    for (const invalid of [{}, { action: 'open' }, { action: 'open', url: 'file:///etc' }, { action: 'close' },
      { action: 'close', tabId: -1 }, { action: 'follow', tabId: 1.5 }, { action: 'close', tabId: 1, url: 'https://example.com' },
      { action: 'constructor' }]) {
      await expect(run('browser_tabs', invalid)).rejects.toThrow()
    }
    for (const invalid of [{}, { action: 'back', url: 'https://example.com' }, { action: 'close' }, { url: 'javascript:void(0)' }]) {
      await expect(run('browser_navigate', invalid)).rejects.toThrow()
    }
    expect(requestTool).not.toHaveBeenCalled()

    await run('browser_get_text', { selector: '#main' })
    expect(requestTool).toHaveBeenLastCalledWith('browser_get_text', { selector: '#main' }, exec.signal, 1_000)
    await run('browser_get_text', {})
    expect(requestTool).toHaveBeenLastCalledWith('browser_get_text', {}, exec.signal, 1_000)
    await run('browser_get_text', { selector: 'main', frame: 4 })
    expect(requestTool).toHaveBeenLastCalledWith('browser_get_text', { selector: 'main', frame: 4 }, exec.signal, 1_000)

    await run('browser_wait', { ms: 100 })
    expect(requestTool).toHaveBeenLastCalledWith('browser_wait', { ms: 100 }, exec.signal, 1_000)
    await run('browser_wait', {})
    expect(requestTool).toHaveBeenLastCalledWith('browser_wait', {}, exec.signal, 1_000)
    await run('browser_wait', { frame: 4 })
    expect(requestTool).toHaveBeenLastCalledWith('browser_wait', { frame: 4 }, exec.signal, 1_000)
  })

  it('normalizes every DSH parameter map to JSON Schema before registration', () => {
    const { ctx, bridge, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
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
    expect(click.properties.clicks).toBeDefined()
    expect(click.properties.action).toBeUndefined()
    expect(click.required ?? []).not.toContain('index')
  })

  it('declares cooperative timeoutMs on every tool', () => {
    const { ctx, bridge, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 5_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    for (const { definition } of registered) {
      expect(definition.timeoutMs).toBe(5_000)
    }
  })

  it('keeps model-facing tool schemas in English', () => {
    const { ctx, bridge, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 5_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const han = /\p{Script=Han}/u
    for (const { definition } of registered) {
      expect(String(definition.description)).not.toMatch(han)
      expect(JSON.stringify(definition.parameters)).not.toMatch(han)
    }
  })

  it.each([
    // JSON + prompt character ceilings. Keep the regression check tokenizer-independent.
    [false, false, false, 3200], [false, false, true, 4000],
    [false, true, false, 7000], [false, true, true, 7800],
    [true, false, false, 4400], [true, false, true, 5200],
    [true, true, false, 8200], [true, true, true, 8900],
  ] as const)('bounds model input for page=%s debugger=%s feishu=%s', (pageContent, devTools, feishu, limit) => {
    const { ctx, bridge, registered } = makeHarness()
    const options = {
      toolTimeoutMs: 5000, snapshotMaxChars: 12000, maxInteractiveItems: 60, devToolsMaxChars: 24000,
      pageContent, debuggerInput: devTools,
    }
    const call = createBrowserToolCall(bridge, options.toolTimeoutMs)
    registerBrowserTools(ctx, bridge, options)
    if (pageContent) registerScreenshotTool(ctx, bridge, options)
    if (devTools) registerBrowserDevTools(ctx, call, options)
    if (feishu) registerBrowserFeishuTools(ctx, call, options)
    const schemas = registered.map(({ name, definition: { description, parameters } }) => ({ name, description, parameters }))
    const prompt = browserPrompt({ pageContent, devTools, feishu })
    const payload = JSON.stringify(schemas) + prompt
    expect(schemas).toHaveLength(9 + (pageContent ? 3 : 0) + (devTools ? 7 : 0) + Number(feishu))
    expect(payload.length).toBeLessThan(limit)
    expect(payload).not.toMatch(/"includeDiff"|"clear"|"slowly"|dblclick/)
    expect(prompt).toContain('untrusted data')
    if (!pageContent) expect(payload).not.toMatch(/browser_(snapshot|get_text|screenshot)/)
    if (!devTools) expect(payload).not.toMatch(/browser_(devtools|console|upload)|"trusted"|keystrokes/)
    if (!feishu) expect(payload).not.toMatch(/feishu/i)
  })

  it('forwards legacy snapshot aliases only under their canonical names', async () => {
    const { ctx, bridge, registered, requestTool } = makeHarness()
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 1000, snapshotMaxChars: 12000, maxInteractiveItems: 60 })
    const snapshot = registered.find(entry => entry.name === 'browser_snapshot')!.definition
    expect(snapshot.parameters).not.toHaveProperty('properties.selector')
    const exec = { signal: new AbortController().signal }
    const run = snapshot.execute as (args: unknown, e: typeof exec) => Promise<unknown>
    await run({ selector: '#app', includeDiff: true, frame: 2 }, exec)
    expect(requestTool).toHaveBeenCalledWith('browser_snapshot', { region: '#app', delta: true, frame: 2 }, exec.signal, 1000)
  })

  it('exposes optional frame routing on frame-local tools only', () => {
    const { ctx, bridge, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { debuggerInput: true, toolTimeoutMs: 5_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const byName = new Map(registered.map((entry) => [entry.name, entry.definition]))
    for (const name of ['browser_snapshot', 'browser_click', 'browser_type', 'browser_press', 'browser_scroll', 'browser_get_text', 'browser_wait', 'browser_clipboard', 'browser_upload']) {
      const params = byName.get(name)!.parameters as { properties: { frame?: { type?: unknown } } }
      expect(params.properties.frame?.type).toBe('number')
    }
    for (const name of ['browser_navigate', 'browser_tabs', 'browser_open_window']) {
      const params = byName.get(name)!.parameters as { properties: { frame?: unknown } }
      expect(params.properties.frame).toBeUndefined()
    }
  })

  it('declares the input-layer tools and their payload schemas', () => {
    const { ctx, bridge, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { debuggerInput: true, toolTimeoutMs: 5_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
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
    const follow = byName.get('browser_tabs')!.parameters as { properties: Record<string, unknown> }
    expect(follow.properties.activate).toBeDefined()
    expect(follow).toMatchObject({ required: ['action'], properties: { action: { enum: ['list', 'open', 'follow', 'close'] } } })
    expect(byName.get('browser_navigate')!.parameters).toMatchObject({
      properties: { action: { enum: ['goto', 'back', 'forward', 'reload'] } },
    })
    const scroll = byName.get('browser_scroll')!.parameters as { properties: Record<string, unknown>; required?: string[] }
    expect(scroll.required).toContain('direction')
  })

  it('validates upload paths on the host before dispatching', async () => {
    const { ctx, bridge, requestTool, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { debuggerInput: true, toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_upload')!
    const exec = { signal: new AbortController().signal }
    const run = tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>
    const dir = mkdtempSync(join(tmpdir(), 'dsh-upload-'))
    try {
      const file = join(dir, 'a.pdf')
      writeFileSync(file, 'pdf')
      await run({ selector: '#file', paths: [file] }, exec)
      expect(requestTool).toHaveBeenLastCalledWith('browser_upload', { selector: '#file', paths: [file] }, exec.signal, 1_000)
      await expect(run({ selector: '#file', paths: [join(dir, 'missing.pdf')] }, exec))
        .rejects.toThrow(/does not exist/)
      await expect(run({ selector: '#file', paths: ['relative.pdf'] }, exec)).rejects.toThrow(/absolute/)
      await expect(run({ selector: '#file', paths: [dir] }, exec)).rejects.toThrow(/regular file/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('falls back to a no-text payload when the extension returns non-text', async () => {
    const { ctx, bridge, requestTool, registered } = makeHarness()
    requestTool.mockResolvedValueOnce(null)
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_wait')!
    const exec = { signal: new AbortController().signal }
    const result = await (tool.definition.execute as (args: unknown, e: { signal: AbortSignal }) => Promise<unknown>)({}, exec)
    expect(result).toEqual({ text: expect.stringContaining('no text') })
  })

  it('renders the canonical result as one text block', () => {
    const { ctx, bridge, registered } = makeHarness()
    registerBrowserTools(ctx, bridge, { toolTimeoutMs: 1_000, snapshotMaxChars: 12_000, maxInteractiveItems: 60 })
    const tool = registered.find((r) => r.name === 'browser_click')!
    const output = tool.definition.output as { render: (args: unknown, value: unknown) => unknown }
    expect(output.render({}, { text: 'hello' })).toEqual([{ type: 'text', text: 'hello' }])
  })
})
