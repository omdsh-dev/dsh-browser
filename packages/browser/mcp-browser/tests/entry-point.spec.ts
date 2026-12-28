import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { isEntryPoint } from '../src/main.ts'

const ENTRY = fileURLToPath(new URL('../src/main.ts', import.meta.url))

describe('isEntryPoint', () => {
  it('recognizes the entry when launched through a symlink', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-mcp-entry-'))
    try {
      const link = join(dir, 'dsh-browser-mcp')
      symlinkSync(ENTRY, link)
      expect(isEntryPoint(ENTRY)).toBe(true)
      expect(isEntryPoint(link)).toBe(true)
      expect(isEntryPoint(fileURLToPath(import.meta.url))).toBe(false)
      expect(isEntryPoint(join(dir, 'missing'))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('starts with a node shebang', () => {
    expect(readFileSync(ENTRY, 'utf8').split('\n')[0]).toBe('#!/usr/bin/env node')
  })
})
