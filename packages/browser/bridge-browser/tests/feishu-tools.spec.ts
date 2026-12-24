import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { FEISHU_TOOL_NAMES } from '../src/protocol.ts'
import { defineFeishuTools, registerBrowserFeishuTools } from '../src/feishu-tools.ts'
import { BROWSER_TOOL_NAMES, registerBrowserTools } from '../src/tools.ts'
import type { BridgeServer } from '../src/server.ts'

describe('registerBrowserFeishuTools', () => {
  it('registers exactly the Feishu names, and the baseline set does not include them', () => {
    const registered: string[] = []
    const ctx = {
      tools: {
        register: vi.fn((definition: { name: string }) => {
          registered.push(definition.name)
          return () => {}
        }),
      },
    } as unknown as Context
    const call = async (): Promise<{ text: string }> => ({ text: 'ok' })
    const disposers = registerBrowserFeishuTools(ctx, call, { toolTimeoutMs: 1_000 })
    expect(registered).toEqual([...FEISHU_TOOL_NAMES])
    expect(disposers.size).toBe(FEISHU_TOOL_NAMES.length)
    expect(BROWSER_TOOL_NAMES).not.toContain('browser_feishu')

    const baseline: string[] = []
    const baselineCtx = {
      tools: {
        register: vi.fn((definition: { name: string }) => {
          baseline.push(definition.name)
          return () => {}
        }),
      },
    } as unknown as Context
    registerBrowserTools(baselineCtx, { requestTool: vi.fn() } as unknown as BridgeServer, {
      toolTimeoutMs: 1_000,
      snapshotMaxChars: 12_000,
      maxInteractiveItems: 60,
    })
    expect(baseline).not.toContain('browser_feishu')
    expect(baseline).not.toContain('browser_feishu_markdown')
    expect(baseline).not.toContain('browser_feishu_table')
  })

  it('keeps the Feishu contracts descriptive', () => {
    const tools = defineFeishuTools(async () => ({ text: '' }), { toolTimeoutMs: 1_000 })
    for (const tool of tools) {
      expect(tool.description).toContain('Allow Feishu tools')
      expect(tool.description).toContain('untrusted data')
    }
  })
})
