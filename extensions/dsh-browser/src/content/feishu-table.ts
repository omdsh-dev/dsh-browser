/**
 * Feishu cloud-doc table helpers.
 *
 * Cell text and row/column changes have to go through the editor's own paste
 * path. A direct DOM write can show up in the page and then disappear on reload.
 *
 * @module
 */

import { findFeishuDocRoot } from './feishu-doc.ts'

export type FeishuTableAction =
  | 'read'
  | 'set_cell'
  | 'insert_row'
  | 'insert_column'
  | 'delete_row'
  | 'delete_column'

export interface FeishuTableRequest {
  action: FeishuTableAction
  table: number
  row: number
  column: number
  text: string
  position: 'before' | 'after'
}

const ZERO_WIDTH = /[\u200b\u00a0]/g

/** Outermost tables inside the document body, in document order. */
export function findFeishuTables(root: ParentNode = findFeishuDocRoot() ?? document): HTMLTableElement[] {
  const scope = root.querySelectorAll('table').length > 0 ? root : document
  return [...scope.querySelectorAll('table')].filter((table): table is HTMLTableElement =>
    table instanceof HTMLTableElement && table.parentElement?.closest('table') === null,
  )
}

/** Visible control whose label matches a Feishu table command. */
export function findFeishuTableCommand(pattern: RegExp, root: ParentNode = document): HTMLElement | null {
  const nodes = root.querySelectorAll('button, [role="button"], [role="menuitem"], [role="menuitemradio"], [aria-label], [title]')
  for (const node of nodes) {
    if (!(node instanceof HTMLElement) || node.hidden) continue
    // A labeled wrapper around the table can contain the command words without being the control.
    if (node.querySelector('table') !== null) continue
    const label = feishuTableCommandLabel(node)
    if (label !== '' && pattern.test(label)) return node
  }
  return null
}

/** Short accessible name for a table command. Large page text is ignored. */
function feishuTableCommandLabel(node: HTMLElement): string {
  const named = `${node.getAttribute('aria-label') ?? ''} ${node.getAttribute('title') ?? ''}`.replace(/\s+/g, ' ').trim()
  if (named !== '') return named
  const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
  return text.length <= 40 ? text : ''
}

/** Label pattern for one structural table command. */
export function feishuTableCommandPattern(request: FeishuTableRequest): RegExp | null {
  if (request.action === 'insert_row') {
    return request.position === 'before'
      ? /在上方插入|上方插入行|insert row above|insert above/i
      : /^(?!.*(?:上方|above)).*(?:在下方插入|下方插入行|insert row below|insert below|插入行|insert row|add row)/i
  }
  if (request.action === 'insert_column') {
    return request.position === 'before'
      ? /在左侧插入|左侧插入列|insert column left|insert left/i
      : /^(?!.*(?:左侧|left)).*(?:在右侧插入|右侧插入列|insert column right|insert right|插入列|insert column|add column)/i
  }
  if (request.action === 'delete_row') return /删除行|delete row/i
  if (request.action === 'delete_column') return /删除列|delete column/i
  return null
}

/** Visible cell text, with Feishu's zero-width placeholders removed. */
export function feishuCellText(cell: Element): string {
  return (cell.textContent ?? '').replace(ZERO_WIDTH, '').replace(/\s+/g, ' ').trim()
}

/** Cell grid for one table. */
export function feishuTableGrid(table: HTMLTableElement): string[][] {
  return [...table.rows].map((row) => [...row.cells].map((cell) => feishuCellText(cell)))
}

/** Markdown table Feishu can paste back into a document. */
export function feishuGridMarkdown(grid: string[][]): string {
  if (grid.length === 0) return ''
  const width = Math.max(...grid.map((row) => row.length), 1)
  const normalized = grid.map((row) => {
    const copy = row.map((cell) => cell.replace(/\|/g, '\\|'))
    while (copy.length < width) copy.push('')
    return copy
  })
  const header = normalized[0] ?? []
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...normalized.slice(1).map((row) => `| ${row.join(' | ')} |`),
  ].join('\n')
}

/** Apply one structural or cell edit to a grid. Rows and columns are 1-based. */
export function mutateFeishuGrid(grid: string[][], request: FeishuTableRequest): string[][] {
  const next = grid.map((row) => [...row])
  const width = Math.max(...next.map((row) => row.length), 0)
  if (request.action === 'set_cell') {
    const row = requireIndex(request.row, next.length, 'row')
    const column = requireIndex(request.column, width, 'column')
    const line = next[row] ?? []
    while (line.length < width) line.push('')
    line[column] = request.text
    next[row] = line
    return next
  }
  if (request.action === 'insert_row') {
    const anchor = request.row > 0 ? requireIndex(request.row, next.length, 'row') : next.length - 1
    const at = request.position === 'before' ? anchor : anchor + 1
    next.splice(at, 0, Array.from({ length: Math.max(width, 1) }, () => ''))
    return next
  }
  if (request.action === 'insert_column') {
    const anchor = request.column > 0 ? requireIndex(request.column, width, 'column') : width - 1
    const at = request.position === 'before' ? anchor : anchor + 1
    for (const row of next) row.splice(at, 0, '')
    return next
  }
  if (request.action === 'delete_row') {
    if (next.length <= 1) throw new Error('The table must keep at least one row.')
    next.splice(requireIndex(request.row, next.length, 'row'), 1)
    return next
  }
  if (request.action === 'delete_column') {
    if (width <= 1) throw new Error('The table must keep at least one column.')
    const column = requireIndex(request.column, width, 'column')
    for (const row of next) row.splice(column, 1)
    return next
  }
  return next
}

/** Innermost editable host inside a table cell, or null when the target is not in a cell. */
export function feishuCellEditor(target: Element): HTMLElement | null {
  const cell = target.closest('td, th')
  if (!(cell instanceof HTMLElement) || cell.closest('table') === null) return null
  const nested = [...cell.querySelectorAll<HTMLElement>('[contenteditable="true"], [contenteditable=""]')]
  return nested.at(-1) ?? (cell.isContentEditable ? cell : null)
}

/** Editor for a 1-based cell. */
export function feishuCellEditorAt(table: HTMLTableElement, row: number, column: number): HTMLElement | null {
  const cell = table.rows[row - 1]?.cells[column - 1]
  return cell === undefined ? null : feishuCellEditor(cell)
}

/** Block host that owns the table, used when a whole-table paste should replace it. */
export function feishuTableBlock(table: HTMLTableElement): HTMLElement {
  return table.closest<HTMLElement>('[data-block-type]') ?? table
}

/** Select the editable contents so the following paste replaces them. */
export function selectFeishuEditable(editor: HTMLElement): void {
  editor.focus()
  const selection = editor.ownerDocument.getSelection()
  if (selection === null) return
  const range = editor.ownerDocument.createRange()
  range.selectNodeContents(editor)
  selection.removeAllRanges()
  selection.addRange(range)
}

/** Select a table block so a pasted Markdown table can replace it. */
export function selectFeishuTable(table: HTMLTableElement): void {
  const block = feishuTableBlock(table)
  const selection = table.ownerDocument.getSelection()
  if (selection === null) return
  const range = table.ownerDocument.createRange()
  range.selectNodeContents(block)
  selection.removeAllRanges()
  selection.addRange(range)
  block.focus()
}

export function parseFeishuTableRequest(args: Record<string, unknown>): FeishuTableRequest {
  const action = args.action
  if (
    action !== 'read'
    && action !== 'set_cell'
    && action !== 'insert_row'
    && action !== 'insert_column'
    && action !== 'delete_row'
    && action !== 'delete_column'
  ) {
    throw new Error('action must be read, set_cell, insert_row, insert_column, delete_row, or delete_column.')
  }
  return {
    action,
    table: positiveInt(args.table, 1),
    row: positiveInt(args.row, 0),
    column: positiveInt(args.column, 0),
    text: typeof args.text === 'string' ? args.text : '',
    position: args.position === 'before' ? 'before' : 'after',
  }
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback
}

function requireIndex(value: number, length: number, label: string): number {
  if (value < 1 || value > length) throw new Error(`${label} must be between 1 and ${length}.`)
  return value - 1
}
