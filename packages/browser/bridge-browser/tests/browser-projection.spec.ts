import { describe, expect, it } from 'vitest'
import { projectToolUpdates, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import { browserPrompt, projectBrowserRequest } from '../src/browser-projection.ts'
import { createBrowserSnapshotMessage } from '../src/browser-context.ts'

const off = { pageContent: false, devTools: false }
const on = { pageContent: true, devTools: true }
const schema = (name: string) => ({ name, description: name, parameters: {} })
const text = (text: string) => ({ type: 'text', text })
const call = (id: string, name: string, args = {}) => ({ type: 'tool-call', id, name, arguments: JSON.stringify(args) })
const result = (toolCallId: string, value: string) => ({
  role: 'tool', toolCallId, source: { kind: 'tool', callId: toolCallId }, content: [text(value)],
})

describe('model-facing browser history', () => {
  it('removes disabled calls, results, attachments and replay state while preserving mixed turns', () => {
    const request = {
      messages: [
        createBrowserSnapshotMessage('private page'),
        { role: 'user', source: { kind: 'human' }, content: [text(
          '[user-selected page text] attached\n<UNTRUSTED_PAGE_CONTENT nonce="n">private selection</UNTRUSTED_PAGE_CONTENT nonce="n">\nnotice\n\nKeep this question',
        )] },
        { role: 'assistant', source: { kind: 'model', replayState: 'private replay' }, content: [
          text('See browser_console_eval'), call('1', 'browser_console_eval'), call('2', 'browser_screenshot'),
          call('3', 'browser_type', { trusted: true }), call('4', 'browser_click'),
          call('5', 'browser_tabs', { action: 'list' }), call('6', 'another_plugin'),
        ] },
        result('1', 'private output'), { ...result('2', 'private pixels'), content: [{ type: 'image', attachment: 'private image' }] },
        result('3', 'private native input'), result('4', 'clicked\n<UNTRUSTED_PAGE_CONTENT>private delta'),
        result('5', '<UNTRUSTED_PAGE_CONTENT>tab IDs'), result('6', 'other plugin output'),
      ],
    } as unknown as GenerateOptions
    const before = JSON.stringify(request)
    const filtered = projectBrowserRequest(request, off, () => undefined)
    expect(JSON.stringify(filtered)).not.toMatch(/private|browser_console|browser_screenshot|trusted/)
    expect(JSON.stringify(filtered)).toContain('Keep this question')
    expect(JSON.stringify(filtered)).toContain('tab IDs')
    expect(JSON.stringify(filtered)).toContain('other plugin output')
    expect(filtered.messages.filter(m => m.role === 'tool').map(m => m.toolCallId)).toEqual(['4', '5', '6'])
    expect(JSON.stringify(request)).toBe(before)
    expect(projectBrowserRequest(request, on, () => undefined)).toBe(request)
  })

  it('replaces stale schemas and reindexes shared prompt deltas without changing other tools', () => {
    const stale = { ...schema('browser_type'), parameters: { trusted: { type: 'boolean' } } }
    const disabled = schema('browser_upload')
    const other = schema('other')
    const section = { name: 'tool:bridge-browser', order: 107, state: 'active', contentIndex: 0 }
    const request = {
      system: 'Keep this\n' + browserPrompt(on) + '\nAvoid browser_console_*',
      tools: [stale, disabled, other],
      toolHistory: { tools: [stale, schema('browser_snapshot')], updates: [{ messageId: 'delta', additions: [disabled, other] }] },
      messages: [
        { role: 'system', source: { kind: 'system-prompt', sections: [section] }, content: [text(browserPrompt(on))] },
        { role: 'system', source: { kind: 'system-prompt', sections: [
          { ...section, noticeIndex: [1] }, { ...section, name: 'other', contentIndex: 2 },
        ] }, content: [text('obsolete'), text('old notice'), text('other guidance')] },
        { role: 'developer', id: 'delta', content: [
          { type: 'tool-removal', toolName: 'browser_snapshot' },
          { type: 'tool-addition', toolName: 'browser_upload' }, { type: 'tool-addition', toolName: 'other' },
        ] },
      ],
    } as unknown as GenerateOptions
    const filtered = projectBrowserRequest(request, off, schema)
    expect(JSON.stringify(filtered)).not.toMatch(/browser_(snapshot|upload|console)|trusted|obsolete|old notice/)
    expect(filtered.system).toBe('Keep this\n' + browserPrompt(off) + '\nAvoid [unavailable]')
    expect(filtered.messages[1]).toMatchObject({
      content: [text('other guidance')], source: { sections: [{ name: 'other', contentIndex: 0 }] },
    })
    const replay = projectToolUpdates(filtered.messages, filtered.tools, 'in-history', filtered.toolHistory)
    expect(replay.tools).toEqual([schema('browser_type'), { ...other, deferLoading: true }])
    expect(replay.messages.at(-1)?.content).toEqual([{ type: 'tool-addition', toolName: 'other' }])
    expect(projectBrowserRequest(filtered, off, schema)).toBe(filtered)
  })
})
