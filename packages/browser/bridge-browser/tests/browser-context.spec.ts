import { describe, expect, it, vi } from 'vitest'
import type { Agent, AgentRegistry } from '@deepseek-ai/dsh-agent'
import {
  BROWSER_CONTEXT_KIND,
  BrowserContextInjector,
  createBrowserSnapshotMessage,
} from '../src/browser-context.ts'

function fakeAgent(id: string): Agent & { inject: ReturnType<typeof vi.fn> } {
  return { id, inbox: { nextStep: [] }, inject: vi.fn() } as unknown as Agent & { inject: ReturnType<typeof vi.fn> }
}

describe('browser page context', () => {
  it('builds plugin-owned snapshot context for the model', () => {
    const message = createBrowserSnapshotMessage('Page: Example')

    expect(message.role).toBe('user')
    expect(message.source).toEqual({
      kind: BROWSER_CONTEXT_KIND,
      form: 'snapshot',
      sections: [{
        name: 'browser-page',
        text: expect.stringContaining('Page: Example'),
      }],
    })
    expect(message.content).toEqual([{
      type: 'text',
      text: expect.stringContaining('User followed this tab'),
    }])
    expect(message.content[0].text).toContain('Reuse this browser_snapshot and its indices')
    expect(message.content[0].text).toContain('unless context is missing')
  })

  it('uses the caller preamble when the user named a page to read', () => {
    const message = createBrowserSnapshotMessage(
      'Page: Named',
      'The user asked to read this browser page: Docs (https://example.com/docs).',
    )
    expect(message.content[0].text).toContain('The user asked to read this browser page: Docs')
    expect(message.content[0].text).toContain('Page: Named')
    expect(message.content[0].text).not.toContain('chose to follow')
  })

  it('injects immediately when the Agent is live', () => {
    const agent = fakeAgent('session-live')
    const agents = { get: vi.fn(() => agent) } as unknown as Pick<AgentRegistry, 'get'>
    const injector = new BrowserContextInjector(agents)

    expect(injector.inject('session-live', 'Live page')).toBe('injected')
    expect(agent.inject).toHaveBeenCalledOnce()
    expect(agent.inject.mock.calls[0]![0].content[0].text).toContain('Live page')
  })

  it('retains only the latest snapshot until a deferred Agent starts', () => {
    const agent = fakeAgent('session-later')
    const agents = { get: vi.fn(() => undefined) } as unknown as Pick<AgentRegistry, 'get'>
    const injector = new BrowserContextInjector(agents)

    expect(injector.inject('session-later', 'Old page')).toBe('queued')
    expect(injector.inject('session-later', 'New page')).toBe('queued')
    expect(injector.activate(agent)).toBe(true)
    expect(injector.activate(agent)).toBe(false)
    expect(agent.inject).toHaveBeenCalledOnce()
    expect(agent.inject.mock.calls[0]![0].content[0].text).toContain('New page')
    expect(agent.inject.mock.calls[0]![0].content[0].text).not.toContain('Old page')
  })

  it('drops provisional context when the Agent becomes live before another injection', () => {
    const agent = fakeAgent('session-race')
    const get = vi.fn()
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(agent)
    const injector = new BrowserContextInjector({ get } as unknown as Pick<AgentRegistry, 'get'>)

    injector.inject('session-race', 'Queued page')
    injector.inject('session-race', 'Live page')

    expect(injector.activate(agent)).toBe(false)
    expect(agent.inject).toHaveBeenCalledOnce()
    expect(agent.inject.mock.calls[0]![0].content[0].text).toContain('Live page')
  })

  it('bounds snapshots for provisional sessions that never materialize', () => {
    const agents = { get: vi.fn(() => undefined) } as unknown as Pick<AgentRegistry, 'get'>
    const injector = new BrowserContextInjector(agents, 2)
    const first = fakeAgent('first')
    const second = fakeAgent('second')
    const third = fakeAgent('third')

    injector.inject('first', 'First page')
    injector.inject('second', 'Second page')
    injector.inject('third', 'Third page')

    expect(injector.activate(first)).toBe(false)
    expect(injector.activate(second)).toBe(true)
    expect(injector.activate(third)).toBe(true)
  })

  it('preserves multiple named page snapshots without superseding them', () => {
    const inboxNextStep: Array<{ id: string; source: { kind: string; form?: string; sections?: Array<{ name: string }> } }> = []
    const remove = vi.fn()
    const agent = {
      id: 'session-multi',
      inbox: { nextStep: inboxNextStep, remove },
      inject: vi.fn((msg: { id: string; source: { kind: string; form?: string; sections?: Array<{ name: string }> } }) => {
        inboxNextStep.push(msg)
      }),
    } as unknown as Agent & { inject: ReturnType<typeof vi.fn> }
    const injector = new BrowserContextInjector({ get: () => agent })

    injector.inject('session-multi', 'Page A', 'The user asked to read: Page A')
    injector.inject('session-multi', 'Page B', 'The user asked to read: Page B')

    expect(remove).not.toHaveBeenCalled()
    expect(agent.inject).toHaveBeenCalledTimes(2)
    expect(agent.inject.mock.calls[0]![0].source.sections?.[0]?.name).toBe('browser-named-page')
    expect(agent.inject.mock.calls[1]![0].source.sections?.[0]?.name).toBe('browser-named-page')
  })

  it('queues multiple named page snapshots for a deferred Agent', () => {
    const agent = fakeAgent('session-deferred-multi')
    const injector = new BrowserContextInjector({ get: () => undefined })

    injector.inject('session-deferred-multi', 'Page A', 'The user asked to read: Page A')
    injector.inject('session-deferred-multi', 'Page B', 'The user asked to read: Page B')

    expect(injector.activate(agent)).toBe(true)
    expect(agent.inject).toHaveBeenCalledTimes(2)
    expect(agent.inject.mock.calls[0]![0].content[0].text).toContain('Page A')
    expect(agent.inject.mock.calls[1]![0].content[0].text).toContain('Page B')
  })
})
