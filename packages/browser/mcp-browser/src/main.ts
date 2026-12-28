#!/usr/bin/env node
/**
 * Process entry. One process per IDE. `DSH_MCP_LABEL` is `cursor`, `codex`, or `mcp`.
 *
 * @module
 */

import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { readTokenFile } from '@yuxianglin/dsh-bridge-browser/src/token.ts'
import { discoverHost } from './discover.ts'
import { HttpGateClient } from './gate-client.ts'
import { serve, type McpHost } from './stdio.ts'
import { brandClientId } from './types.ts'
import type { ToolReply } from './dispatch.ts'

const DEFAULT_TIMEOUT_MS = 30_000

interface RegisteredTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  handler: (args: Record<string, unknown>, signal: AbortSignal) => Promise<ToolReply>
}

export interface SdkHostOptions {
  /** Defaults to stdio. Tests pass a linked in-memory transport. */
  transport?: Transport
}

/**
 * Read the label, discover the host, and serve until the IDE closes stdin.
 * @param env - process environment.
 * @param hostFactory - MCP SDK host. Defaults to {@link createSdkHost}.
 */
export async function main(
  env: NodeJS.ProcessEnv = process.env,
  hostFactory: () => McpHost = createSdkHost,
): Promise<void> {
  const rawLabel = env.DSH_MCP_LABEL
  const label = rawLabel !== undefined && rawLabel.length > 0 ? rawLabel : 'mcp'
  const baseUrl = env.DSH_MCP_BASE_URL
  const found = await discoverHost({
    ...(baseUrl !== undefined && baseUrl.length > 0 ? { baseUrl } : {}),
    readToken: readBridgeToken,
  })
  const client = new HttpGateClient(found.baseUrl, found.token)
  await serve({
    client,
    session: {
      clientId: brandClientId(randomUUID()),
      label,
    },
    host: hostFactory(),
    timeoutMs: DEFAULT_TIMEOUT_MS,
  })
}

/** Read `ext-bridge-token` through the bridge package. */
export async function readBridgeToken(): Promise<string | undefined> {
  return readTokenFile()
}

/**
 * MCP SDK boundary. Registers tools and maps {@link ToolReply} onto a text result.
 * Does not acquire a lease. `connect` resolves when the transport closes.
 * @param options - optional transport. Omit it to use stdio.
 */
export function createSdkHost(options: SdkHostOptions = {}): McpHost {
  const tools = new Map<string, RegisteredTool>()
  const server = new Server(
    { name: 'dsh-browser-mcp', version: '0.0.1' },
    { capabilities: { tools: {} } },
  )
  let wired = false

  const wire = (): void => {
    if (wired) return
    wired = true
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [...tools.values()].map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: objectSchema(tool.inputSchema),
      })),
    }))
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const found = tools.get(request.params.name)
      if (found === undefined) {
        return { isError: true, content: [{ type: 'text' as const, text: 'unknown tool' }] }
      }
      const args = request.params.arguments ?? {}
      const signal = extra.signal
      const reply = await found.handler(args, signal)
      return {
        isError: reply.isError,
        content: [{ type: 'text' as const, text: reply.text }],
      }
    })
  }

  return {
    register(name, description, inputSchema, handler) {
      tools.set(name, { name, description, inputSchema, handler })
    },
    async connect() {
      wire()
      const transport = options.transport ?? new StdioServerTransport()
      const closed = transportClosed(transport, options.transport === undefined)
      await server.connect(transport)
      await closed
      await server.close()
    },
  }
}

function objectSchema(schema: Record<string, unknown>): {
  type: 'object'
  properties?: Record<string, object>
  required?: string[]
  additionalProperties?: boolean
} {
  const properties = schema.properties
  const required = schema.required
  const additional = schema.additionalProperties
  return {
    type: 'object',
    ...(isPropertyMap(properties) ? { properties } : {}),
    ...(isStringList(required) ? { required } : {}),
    ...(typeof additional === 'boolean' ? { additionalProperties: additional } : {}),
  }
}

function isPropertyMap(value: unknown): value is Record<string, object> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return Object.values(value).every((item) => typeof item === 'object' && item !== null)
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function transportClosed(transport: Transport, stdio: boolean): Promise<void> {
  if (stdio) return stdinClosed()
  return new Promise((resolve) => {
    const previous = transport.onclose
    transport.onclose = () => {
      if (previous !== undefined) previous()
      resolve()
    }
  })
}

function stdinClosed(): Promise<void> {
  const input = process.stdin
  if (input.readableEnded) return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => { resolve() }
    input.once('end', done)
    input.once('close', done)
  })
}

/**
 * Whether this module was launched directly. Compares real paths because
 * package managers launch the bin through a symlink.
 * @param argv1 - script path from `process.argv`.
 */
export function isEntryPoint(argv1: string | undefined = process.argv[1]): boolean {
  if (argv1 === undefined || argv1 === '') return false
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntryPoint()) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`${message}\n`)
    process.exitCode = 1
  })
}
