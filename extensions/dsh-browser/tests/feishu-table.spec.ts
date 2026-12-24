// @vitest-environment jsdom
/**
 * Feishu table grid helpers and the paste-backed table actions.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAction } from '../src/content/actions.ts'
import {
  feishuGridMarkdown,
  feishuTableCommandPattern,
  feishuTableGrid,
  findFeishuTableCommand,
  mutateFeishuGrid,
  parseFeishuTableRequest,
} from '../src/content/feishu-table.ts'
import type { ElementIds } from '../src/content/ids.ts'

const BUDGET = { maxItems: 20, maxForms: 10, maxHiddenForms: 5, maxChars: 2_000 }

function emptyIds(): ElementIds {
  return {
    indexOf: () => undefined,
    elementByIndex: () => undefined,
    assign: () => ({ added: 0, removed: 0 }),
  } as unknown as ElementIds
}

function stubLocation(href: string): void {
  const url = new URL(href)
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      href: url.href,
      hostname: url.hostname,
      pathname: url.pathname,
      origin: url.origin,
      protocol: url.protocol,
      search: url.search,
      hash: url.hash,
      toString: () => url.href,
    },
  })
}

function cell(text: string): string {
  return `<td><div contenteditable="true">${text}</div></td>`
}

function tableHtml(rows: string[][]): string {
  return `<div data-block-type="table" id="table-block"><table>${
    rows.map((row) => `<tr>${row.map((text) => cell(text)).join('')}</tr>`).join('')
  }</table></div>`
}

function mountDoc(rows: string[][]): HTMLElement {
  stubLocation('https://my.feishu.cn/wiki/DocId')
  document.body.innerHTML = `<div id="docx">${tableHtml(rows)}</div>`
  return document.getElementById('table-block')!
}

function acceptCellPaste(editor: HTMLElement): void {
  editor.addEventListener('paste', (event) => {
    editor.textContent = event.clipboardData?.getData('text/plain') ?? ''
    event.preventDefault()
  })
}

function acceptTablePaste(block: HTMLElement): void {
  block.addEventListener('paste', (event) => {
    const markdown = event.clipboardData?.getData('text/plain') ?? ''
    const rows = markdown.split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('|') && !/^\|\s*---/.test(line))
      .map((line) => line.replace(/^\||\|$/g, '').split('|').map((part) => part.trim().replace(/\\\|/g, '|')))
    block.innerHTML = `<table>${rows.map((row) => `<tr>${row.map((text) => cell(text)).join('')}</tr>`).join('')}</table>`
    event.preventDefault()
  })
}

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  stubLocation('https://example.com/')
  if (typeof DataTransfer === 'undefined') {
    class FakeDataTransfer {
      #data = new Map<string, string>()
      setData(type: string, value: string): void { this.#data.set(type, value) }
      getData(type: string): string { return this.#data.get(type) ?? '' }
    }
    vi.stubGlobal('DataTransfer', FakeDataTransfer)
  }
  if (typeof ClipboardEvent === 'undefined') {
    class FakeClipboardEvent extends Event {
      clipboardData: DataTransfer | null
      constructor(type: string, init: ClipboardEventInit = {}) {
        super(type, init)
        this.clipboardData = (init.clipboardData as DataTransfer | null | undefined) ?? null
      }
    }
    vi.stubGlobal('ClipboardEvent', FakeClipboardEvent)
  }
})

afterEach(() => {
  document.body.innerHTML = ''
  delete (Element.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView
})

describe('Feishu table grid', () => {
  it('reads cell text and mutates rows and columns', () => {
    document.body.innerHTML = tableHtml([['A', 'B'], ['C', '']])
    const table = document.querySelector('table')!
    expect(feishuTableGrid(table)).toEqual([['A', 'B'], ['C', '']])
    const request = parseFeishuTableRequest({ action: 'insert_row', row: 1, position: 'after' })
    const next = mutateFeishuGrid(feishuTableGrid(table), request)
    expect(next).toEqual([['A', 'B'], ['', ''], ['C', '']])
    expect(feishuGridMarkdown(next)).toContain('| A | B |')
    expect(() => mutateFeishuGrid([['only']], parseFeishuTableRequest({ action: 'delete_row', row: 1 })))
      .toThrow(/at least one row/)
  })

  it('ignores a large labeled wrapper and keeps the short insert control', () => {
    document.body.innerHTML = `${tableHtml([['A', 'B']])}<div aria-label="文档里提到插入行的整块说明，这段文字故意写得很长，避免被当成表格命令"><button>插入行</button></div>`
    const pattern = feishuTableCommandPattern(parseFeishuTableRequest({ action: 'insert_row' }))
    expect(pattern).not.toBeNull()
    expect(findFeishuTableCommand(pattern!)?.textContent).toBe('插入行')
  })
})

describe('browser_feishu table action', () => {
  it('reads the first table as Markdown', async () => {
    mountDoc([['cell-r1cA', ''], ['', '']])
    const result = await runAction('browser_feishu', { action: 'read_table' }, { ids: emptyIds(), budget: BUDGET })
    const legacy = await runAction('browser_feishu_table', { action: 'read' }, { ids: emptyIds(), budget: BUDGET })
    expect(legacy.text).toContain('cell-r1cA')
    expect(result.text).toContain('cell-r1cA')
  })

  it('pastes replacement text into a cell', async () => {
    mountDoc([['old', ''], ['', '']])
    const editor = document.querySelector('td div') as HTMLElement
    let pastes = 0
    editor.addEventListener('paste', (event) => {
      pastes += 1
      const text = event.clipboardData?.getData('text/plain') ?? ''
      editor.textContent = pastes === 1 ? `${editor.textContent ?? ''}${text}` : text
      event.preventDefault()
    })
    const result = await runAction(
      'browser_feishu',
      { action: 'set_cell', row: 1, column: 1, text: 'cell-r1c1' },
      { ids: emptyIds(), budget: BUDGET },
    )
    expect(pastes).toBe(2)
    expect(editor.textContent).toBe('cell-r1c1')
    expect(result.text).toContain('cell-r1c1')
  })

  it('routes a Feishu cell fill through the paste path', async () => {
    mountDoc([['old', 'keep'], ['', '']])
    const editor = document.querySelector('td div') as HTMLElement
    editor.id = 'cell-editor'
    acceptCellPaste(editor)
    await runAction(
      'browser_type',
      { selector: '#cell-editor', text: 'filled-cell', replace: true },
      { ids: emptyIds(), budget: BUDGET },
    )
    expect(editor.textContent).toBe('filled-cell')
  })

  it('replaces the table when a native insert control is absent', async () => {
    const block = mountDoc([['A', 'B'], ['C', 'D']])
    acceptTablePaste(block)
    const result = await runAction(
      'browser_feishu',
      { action: 'insert_row', row: 2, position: 'after' },
      { ids: emptyIds(), budget: BUDGET },
    )
    expect(document.querySelectorAll('tr')).toHaveLength(3)
    expect(result.text).toContain('insert_row')
  })

  it('uses a native insert control when one is present', async () => {
    mountDoc([['A', 'B'], ['C', 'D']])
    const button = document.createElement('button')
    button.textContent = '插入行'
    button.addEventListener('click', () => {
      const row = document.createElement('tr')
      row.innerHTML = `${cell('')}${cell('')}`
      document.querySelector('table')!.append(row)
    })
    document.body.append(button)
    const result = await runAction(
      'browser_feishu',
      { action: 'insert_row' },
      { ids: emptyIds(), budget: BUDGET },
    )
    expect(document.querySelectorAll('tr')).toHaveLength(3)
    expect(result.text).toContain('Updated')
  })

  it('deletes a column through the pasted replacement table', async () => {
    const block = mountDoc([['A', 'B', 'C'], ['D', 'E', 'F']])
    acceptTablePaste(block)
    await runAction(
      'browser_feishu',
      { action: 'delete_column', column: 2 },
      { ids: emptyIds(), budget: BUDGET },
    )
    expect(document.querySelector('tr')?.cells).toHaveLength(2)
    expect(document.body.textContent).toContain('A')
    expect(document.body.textContent).not.toContain('B')
  })

  it('keeps the last row', async () => {
    mountDoc([['only', '']])
    await expect(runAction(
      'browser_feishu',
      { action: 'delete_row', row: 1 },
      { ids: emptyIds(), budget: BUDGET },
    )).rejects.toMatchObject({ code: 'bad-args' })
  })

  it('runs dispatchPageWorldPointer as a self-contained MAIN-world function', async () => {
    const { dispatchPageWorldPointer } = await import('../src/content/page-pointer.ts')
    const standalone = new Function(`return (${dispatchPageWorldPointer.toString()})`)() as typeof dispatchPageWorldPointer
    const btn = document.createElement('button')
    btn.setAttribute('data-dsh-pointer', 'abc123')
    let clicked = 0
    btn.addEventListener('click', () => { clicked += 1 })
    document.body.append(btn)
    expect(standalone('abc123', 0, 1, false, false, false, false, 5, 5)).toBe(true)
    expect(clicked).toBe(1)
  })

  it('does not match insert-above or insert-left controls for after insertions', async () => {
    const { feishuTableCommandPattern } = await import('../src/content/feishu-table.ts')
    const rowAfter = feishuTableCommandPattern({ action: 'insert_row', table: 1, row: 1, column: 1, position: 'after', text: '' })!
    const colAfter = feishuTableCommandPattern({ action: 'insert_column', table: 1, row: 1, column: 1, position: 'after', text: '' })!
    expect(rowAfter.test('在上方插入行')).toBe(false)
    expect(rowAfter.test('Insert row above')).toBe(false)
    expect(rowAfter.test('在下方插入行')).toBe(true)
    expect(colAfter.test('在左侧插入列')).toBe(false)
    expect(colAfter.test('Insert column left')).toBe(false)
    expect(colAfter.test('在右侧插入列')).toBe(true)
  })
})
