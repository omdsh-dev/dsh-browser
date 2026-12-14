import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'
import { createSdkHost } from '../src/main.ts'

describe('createSdkHost', () => {
  it('lists a tool and returns its text on stdio-shaped SDK calls', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const host = createSdkHost({ transport: serverTransport })
    host.register('browser_lease_status', 'Who holds the browser.', { type: 'object', additionalProperties: false, properties: {} }, async () => ({
      isError: false,
      text: 'lease held by cursor',
    }))
    const connected = host.connect()
    const client = new Client({ name: 'sdk-host-spec', version: '0.0.0' })
    await client.connect(clientTransport)
    const listed = await client.listTools()
    expect(listed.tools.map((tool) => tool.name)).toEqual(['browser_lease_status'])
    const called = await client.callTool({ name: 'browser_lease_status', arguments: {} })
    expect(called.isError).toBe(false)
    expect(called.content).toEqual([{ type: 'text', text: 'lease held by cursor' }])
    await client.close()
    await connected
  })
})
