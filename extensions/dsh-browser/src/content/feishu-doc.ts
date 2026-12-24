/**
 * Feishu / Lark cloud-doc helpers for path C (browser control).
 *
 * Detect the doc editor, convert visible block DOM into Markdown, and focus
 * the editable surface so a paste can land. This is intentionally DOM-based —
 * not the Open API — and only covers common block types that survive in the
 * rendered editor.
 *
 * @module
 */

const DOC_HOST_RE = /(^|\.)((feishu|larksuite|larkoffice)\.cn|(feishu|larksuite|larkoffice)\.com)$/i
const DOC_PATH_RE = /\/(docx|wiki|docs|doc)\b/i

const DOC_ROOT_SELECTORS = [
  '#docx',
  '[class*="docx-editor"]',
  '[class*="wiki-content"]',
  '[data-testid="doc-editor"]',
  '.suite-markdown-container',
  '.doc-content',
  '[role="main"]',
] as const

const EDITOR_SELECTORS = [
  '[data-testid="doc-editor"] [contenteditable="true"]',
  '#docx [contenteditable="true"]',
  '[class*="docx-editor"] [contenteditable="true"]',
  '[class*="wiki-content"] [contenteditable="true"]',
  '.lark-editor [contenteditable="true"]',
  '[contenteditable="true"]',
] as const

const MAX_MARKDOWN_CHARS = 48_000

const CHROME_LINE = /^(输入[“"]\/[”"]快速插入内容|添加图标|添加封面|跳转至首条评论|真诚点赞，手留余香|取消|发送|评论（\d+）|Comments?\s*\(\d+\)|NaN\s*字|\d+\s*字|今天修改|推荐内容由 AI 生成|本文暂未被其它文档引用|本文暂未引用其它文档)$/

const EDIT_MENU_ITEM = /可编辑文档|edit the document|editing mode|^editing$/i
const MODE_BUTTON = /^(编辑|edit|编辑模式)$/i

/** Whether the current page looks like a Feishu/Lark cloud document. */
export function isFeishuDocPage(href: string = location.href): boolean {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return false
  }
  if (!DOC_HOST_RE.test(url.hostname)) return false
  return DOC_PATH_RE.test(url.pathname)
}

/** First matching document content root, or null. */
export function findFeishuDocRoot(doc: ParentNode = document): HTMLElement | null {
  for (const selector of DOC_ROOT_SELECTORS) {
    const el = doc.querySelector(selector)
    const text = el instanceof HTMLElement ? (el.innerText ?? el.textContent ?? '').trim() : ''
    if (el instanceof HTMLElement && text !== '') return el
  }
  return null
}

/** Prefer an editable host inside the doc; fall back to the content root. */
export function findFeishuEditor(doc: Document = document): HTMLElement | null {
  const root = findFeishuDocRoot(doc) ?? doc.body
  for (const selector of EDITOR_SELECTORS) {
    const el = root.querySelector(selector)
    if (el instanceof HTMLElement && isEditableHost(el)) return el
  }
  if (root instanceof HTMLElement && isEditableHost(root)) return root
  return root instanceof HTMLElement ? root : null
}

function isEditableHost(el: HTMLElement): boolean {
  const attr = el.getAttribute('contenteditable')
  return attr === 'true' || attr === ''
}

/**
 * Convert the Feishu doc DOM into Markdown.
 * @param root - document content root; defaults to autodetection.
 * @returns markdown text (may be empty).
 */
export function feishuDomToMarkdown(root?: HTMLElement | null): string {
  const source = root ?? findFeishuDocRoot()
  if (source === null) return ''
  const blocks: string[] = []
  walkBlocks(source, blocks, 0)
  const joined = stripChrome(blocks.join('\n\n')).replace(/\u200b/g, '').replace(/\n{3,}/g, '\n\n').trim()
  if (joined.length <= MAX_MARKDOWN_CHARS) return joined
  return `${joined.slice(0, MAX_MARKDOWN_CHARS)}\n\n…(truncated)`
}

/** Drop editor chrome that is not part of the document body. */
function stripChrome(markdown: string): string {
  const kept: string[] = []
  for (const block of markdown.split(/\n{2,}/)) {
    const lines = block.split('\n').map((line) => line.trim()).filter((line) => line !== '' && line !== '​')
    if (lines.length === 0) continue
    if (lines.every((line) => CHROME_LINE.test(line) || line === '```' || line === '```')) continue
    if (lines.length === 1 && CHROME_LINE.test(lines[0] ?? '')) continue
    kept.push(block.trim())
  }
  return kept.join('\n\n')
}

/** Focus the editor and place the caret roughly at the end when possible. */
export function focusFeishuEditor(doc: Document = document): HTMLElement | null {
  return placeCaret(findFeishuEditor(doc), doc)
}

/**
 * Body block that should receive a Markdown paste.
 * Prefer a trailing empty paragraph after the last body block. Nested empties
 * inside a list are ignored so the next paste does not continue that list.
 */
export function findFeishuWriteTarget(doc: Document = document): HTMLElement | null {
  const root = findFeishuDocRoot(doc) ?? doc.body
  if (!(root instanceof HTMLElement)) return findFeishuEditor(doc)
  const blocks = editableBlocks(root)
  const body = blocks.filter((block) => !isTitleBlock(block, blocks) && !insideTable(block) && !insideComment(block))
  const top = topLevelBlocks(root).filter((block) => !isTitleBlock(innermostEditable(block) ?? block, blocks) && !insideTable(block) && !insideComment(block))
  const prose = top.filter((block) => !isTable(block) && block.querySelector('table, [role="table"]') === null)
  const lastContent = [...prose].reverse().find((block) => visibleText(block) !== '')
  if (lastContent !== undefined) {
    const following = prose.slice(prose.indexOf(lastContent) + 1).find((block) => visibleText(block) === '' && !blockIsList(block))
    const slot = following ?? lastContent
    return innermostEditable(slot) ?? slot
  }
  const empty = body.filter((block) => visibleText(block) === '' && !blockIsList(block))
  return empty.at(-1) ?? body.at(-1) ?? blocks.at(-1) ?? findFeishuEditor(doc)
}

/** Focus the body block and collapse the caret to its end. */
export function focusFeishuWriteTarget(doc: Document = document): HTMLElement | null {
  return placeCaret(findFeishuWriteTarget(doc), doc)
}

/** Whether this block sits inside a Feishu bullet, ordered, or todo item. */
export function feishuInsideList(block: HTMLElement | null): boolean {
  return block !== null && blockIsList(block)
}

/** Innermost editable that currently holds the caret, if it is in the doc. */
export function focusedFeishuBlock(doc: Document = document): HTMLElement | null {
  const node = doc.getSelection()?.anchorNode ?? null
  const host = node instanceof HTMLElement ? node : node?.parentElement ?? null
  const selected = host?.closest('[contenteditable="true"], [contenteditable=""]')
  if (selected instanceof HTMLElement && !isOuterEditor(selected)) {
    return innermostEditable(selected) ?? selected
  }
  const active = doc.activeElement
  if (active instanceof HTMLElement && isEditableHost(active) && !isOuterEditor(active)) {
    return innermostEditable(active) ?? active
  }
  return null
}

function isOuterEditor(el: HTMLElement): boolean {
  return el.querySelector('[contenteditable="true"], [contenteditable=""]') !== null
}

/** True when the caret is in an empty paragraph outside any list. */
export function feishuCaretReadyToAppend(doc: Document = document): boolean {
  const block = focusedFeishuBlock(doc) ?? findFeishuWriteTarget(doc)
  if (block === null || insideTable(block) || feishuInsideList(block)) return false
  return visibleText(block) === ''
}

/** Visible mode switcher. Feishu wiki docs open a menu from this button. */
export function findFeishuModeButton(doc: ParentNode = document): HTMLElement | null {
  const buttons = [...doc.querySelectorAll('button, [role="button"]')]
  for (const node of buttons) {
    if (!(node instanceof HTMLElement) || !usable(node)) continue
    const name = controlName(node)
    if (MODE_BUTTON.test(name)) return node
  }
  return null
}

/** Menu item that switches the doc into editing. */
export function findFeishuEditMenuItem(doc: ParentNode = document): HTMLElement | null {
  const items = [...doc.querySelectorAll('[role="menuitem"], [role="option"], li')]
  for (const node of items) {
    if (!(node instanceof HTMLElement) || !usable(node)) continue
    const name = controlName(node)
    if (EDIT_MENU_ITEM.test(name)) return node
  }
  return null
}

/** Plain phrases a Markdown paste should leave in the document. */
export function markdownEvidence(markdown: string): string[] {
  const phrases: string[] = []
  for (const raw of markdown.split(/\n+/)) {
    const line = raw
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s+/, '')
      .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .replace(/\|/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (line.length < 2 || /^[-: ]+$/.test(line) || line.startsWith('```')) continue
    if (!phrases.includes(line)) phrases.push(line)
  }
  return phrases.slice(0, 12)
}

/** Whether the document text now contains the Markdown that was pasted. */
export function feishuWriteLanded(before: string, after: string, markdown: string): boolean {
  const phrases = markdownEvidence(markdown)
  if (phrases.length === 0) return after !== before
  const missing = phrases.filter((phrase) => !before.includes(phrase))
  if (missing.length > 0) return missing.every((phrase) => after.includes(phrase))
  return after !== before || phrases.every((phrase) => after.includes(phrase))
}

/** Text currently shown in the document root. */
export function feishuEditorText(doc: Document = document): string {
  const root = findFeishuDocRoot(doc)
  return (root?.innerText ?? root?.textContent ?? '').replace(/\u00a0/g, ' ')
}

function placeCaret(editor: HTMLElement | null, doc: Document): HTMLElement | null {
  if (editor === null) return null
  editor.focus()
  try {
    const selection = doc.getSelection()
    if (selection !== null) {
      const range = doc.createRange()
      range.selectNodeContents(editor)
      range.collapse(false)
      selection.removeAllRanges()
      selection.addRange(range)
    }
  } catch {
    // Some Feishu hosts reject programmatic ranges; focus alone is still useful.
  }
  return editor
}

function topLevelBlocks(root: HTMLElement): HTMLElement[] {
  let host = root
  let best = 0
  const nodes = [root, ...root.querySelectorAll('div')]
  for (const node of nodes) {
    if (!(node instanceof HTMLElement)) continue
    const count = [...node.children].filter((child) => {
      if (!(child instanceof HTMLElement)) return false
      return child.hasAttribute('data-block-type')
        || child.querySelector('[contenteditable="true"], [contenteditable=""], [data-block-type]') !== null
    }).length
    if (count > best) {
      best = count
      host = node
    }
  }
  return [...host.children].filter((child): child is HTMLElement => child instanceof HTMLElement)
}

function innermostEditable(block: HTMLElement): HTMLElement | null {
  const nested = [...block.querySelectorAll('[contenteditable="true"], [contenteditable=""]')]
    .filter((node): node is HTMLElement => node instanceof HTMLElement && usable(node) && node.querySelector('[contenteditable="true"], [contenteditable=""]') === null)
  if (isEditableHost(block) && nested.length === 0) return block
  return nested.at(-1) ?? (isEditableHost(block) ? block : null)
}

function blockIsList(block: HTMLElement): boolean {
  return block.closest('[data-block-type*="bullet"], [data-block-type*="ordered"], [data-block-type*="todo"], [data-block-type*="list"], li, [role="listitem"]') !== null
}

function editableBlocks(root: HTMLElement): HTMLElement[] {
  const found: HTMLElement[] = []
  for (const node of root.querySelectorAll('[contenteditable="true"], [contenteditable=""]')) {
    if (!(node instanceof HTMLElement) || !usable(node)) continue
    // Nested hosts: keep the innermost block so the caret lands in the line.
    if (node.querySelector('[contenteditable="true"], [contenteditable=""]') !== null) continue
    found.push(node)
  }
  return found
}

function isTitleBlock(block: HTMLElement, blocks: readonly HTMLElement[]): boolean {
  if (block.closest('h1') !== null) return true
  if (blocks[0] !== block) return false
  const pageTitle = block.ownerDocument.title.split(/\s+-\s+/)[0]?.trim() ?? ''
  const text = visibleText(block)
  return pageTitle !== '' && text === pageTitle
}

function insideTable(block: HTMLElement): boolean {
  return block.closest('table, [role="table"], [data-block-type*="table"]') !== null
}

function insideComment(block: HTMLElement): boolean {
  return block.closest('[class*="comment"], [data-block-type*="comment"]') !== null
}

function usable(el: HTMLElement): boolean {
  if (!el.isConnected) return false
  for (let node: HTMLElement | null = el; node !== null; node = node.parentElement) {
    if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false
    const style = node.ownerDocument.defaultView?.getComputedStyle(node)
    if (style !== undefined && (style.display === 'none' || style.visibility === 'hidden')) return false
  }
  return true
}

function controlName(el: HTMLElement): string {
  const labelled = el.getAttribute('aria-label') ?? el.getAttribute('title') ?? ''
  const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()
  return (labelled !== '' ? labelled : text).replace(/\s+/g, ' ').trim()
}

function visibleText(el: HTMLElement): string {
  return (el.innerText || el.textContent || '').replace(/[\u00a0\u200b]/g, '').trim()
}

function walkBlocks(node: Node, out: string[], listDepth: number): void {
  if (node.nodeType === Node.TEXT_NODE) return
  if (!(node instanceof HTMLElement)) return

  if (shouldSkip(node)) return

  const blockType = node.getAttribute('data-block-type')?.toLowerCase() ?? ''
  const role = node.getAttribute('role') ?? ''

  if (isHeading(node, blockType)) {
    const level = headingLevel(node, blockType)
    const text = unwrapWholeMark(inlineMarkdown(node).trim(), '**')
    if (text !== '') out.push(`${'#'.repeat(level)} ${text}`)
    return
  }

  if (isCodeBlock(node, blockType)) {
    const lang = codeLanguage(node)
    const body = codeLines(node)
    out.push(`\`\`\`${lang}\n${body}\n\`\`\``)
    return
  }

  if (isQuote(node, blockType)) {
    const text = inlineMarkdown(node).trim()
    if (text !== '') out.push(text.split('\n').map((line) => `> ${line}`).join('\n'))
    return
  }

  if (isTodo(node, blockType)) {
    const checked = isTodoChecked(node)
    const text = inlineMarkdown(node).trim()
    if (text !== '') out.push(`- [${checked ? 'x' : ' '}] ${text}`)
    return
  }

  if (isListItem(node, blockType, role)) {
    const ordered = isOrderedListItem(node, blockType)
    const marker = ordered ? '1.' : '-'
    const indent = '  '.repeat(listDepth)
    const text = listItemText(node)
    if (text !== '') out.push(`${indent}${marker} ${text}`)
    for (const child of node.children) {
      if (child instanceof HTMLElement && containsNestedBlock(child)) walkBlocks(child, out, listDepth + 1)
    }
    return
  }

  if (isTable(node)) {
    const md = tableToMarkdown(node)
    if (md !== '') out.push(md)
    return
  }

  if (isDivider(node, blockType)) {
    out.push('---')
    return
  }

  if (isParagraphLike(node, blockType)) {
    const text = inlineMarkdown(node).trim()
    if (text !== '') out.push(text)
    return
  }

  // Descend into structural wrappers without emitting a paragraph for the wrapper itself.
  for (const child of node.children) walkBlocks(child, out, listDepth)
}

function shouldSkip(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase()
  if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'noscript') return true
  if (el.getAttribute('aria-hidden') === 'true') return true
  const cls = el.className?.toString?.() ?? ''
  if (/toolbar|sidebar|comment-panel|mention-panel|doc-header|navigation|toc-|doc-info|author-info/i.test(cls)) return true
  // Feishu puts "catalog" on a wrapper that also contains the document body.
  // Skip that chrome only when the node itself is the outline, not the body.
  if (/catalogue|catalog|outline|directory/i.test(cls) && el.querySelector('[data-block-type]') === null) return true
  return false
}

function containsNestedBlock(el: HTMLElement): boolean {
  if (el.hasAttribute('data-block-type') || /^H[1-6]$/.test(el.tagName) || el.tagName === 'UL' || el.tagName === 'OL' || el.tagName === 'TABLE' || el.tagName === 'PRE') return true
  return el.querySelector('[data-block-type], h1, h2, h3, h4, h5, h6, ul, ol, table, pre') !== null
}

function listItemText(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement
  for (const nested of [...clone.querySelectorAll('[data-block-type], h1, h2, h3, h4, h5, h6, ul, ol, table, pre')]) {
    nested.remove()
  }
  return unwrapWholeMark(inlineMarkdown(clone).trim(), '**').replace(/^[•◦▪‣·]\s*/, '').trim()
}

function unwrapWholeMark(text: string, mark: string): string {
  if (text.startsWith(mark) && text.endsWith(mark) && text.length > mark.length * 2) {
    const inner = text.slice(mark.length, text.length - mark.length)
    if (!inner.includes(mark)) return inner
  }
  return text
}

function isHeading(el: HTMLElement, blockType: string): boolean {
  if (/^H[1-6]$/.test(el.tagName)) return true
  return /heading|title/.test(blockType)
}

function headingLevel(el: HTMLElement, blockType: string): number {
  const fromTag = /^H([1-6])$/.exec(el.tagName)
  if (fromTag !== null) return Number(fromTag[1])
  const fromType = /heading\s*([1-9])|h([1-9])/i.exec(blockType)
  if (fromType !== null) return Math.min(6, Number(fromType[1] ?? fromType[2]))
  return 2
}

function isCodeBlock(el: HTMLElement, blockType: string): boolean {
  if (el.tagName === 'PRE') return true
  if (blockType === 'code' || blockType.includes('code_block') || blockType.includes('code-block')) return true
  return /(?:^|\s)(code-block|codeblock)(?:\s|$)/i.test(el.className?.toString?.() ?? '')
}

function codeLanguage(el: HTMLElement): string {
  const lang = el.getAttribute('data-language')
    ?? el.getAttribute('data-lang')
    ?? el.querySelector('[data-language]')?.getAttribute('data-language')
  return (lang ?? '').trim()
}

function codeLines(el: HTMLElement): string {
  const lines = el.querySelectorAll('.ace-line, .code-line, [class*="code-line"], [data-type="code-line"]')
  if (lines.length > 0) {
    const texts: string[] = []
    for (const line of lines) {
      const t = (line.textContent ?? '').replace(/\u00a0/g, ' ')
      if (texts.length > 0 && texts[texts.length - 1] === t) continue // Feishu often doubles display+buffer lines
      texts.push(t)
    }
    return texts.join('\n').replace(/\n+$/g, '')
  }
  return (el.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\n+$/g, '')
}

function isQuote(el: HTMLElement, blockType: string): boolean {
  return el.tagName === 'BLOCKQUOTE' || blockType.includes('quote') || /callout/i.test(blockType)
}

function isTodo(el: HTMLElement, blockType: string): boolean {
  if (blockType.includes('todo') || blockType.includes('task')) return true
  if (el.querySelector('input[type="checkbox"]') === null) return false
  return el.querySelector('[data-block-type], h1, h2, h3, h4, h5, h6, table, ul, ol, blockquote, pre') === null
    && el.querySelectorAll('input[type="checkbox"]').length === 1
}

function isTodoChecked(el: HTMLElement): boolean {
  const input = el.querySelector('input[type="checkbox"]')
  if (input instanceof HTMLInputElement) return input.checked
  return /checked|done|completed/i.test(el.className?.toString?.() ?? '')
    || el.getAttribute('aria-checked') === 'true'
}

function isListItem(el: HTMLElement, blockType: string, role: string): boolean {
  if (el.tagName === 'LI') return true
  if (role === 'listitem') return true
  return blockType.includes('bullet') || blockType.includes('ordered') || blockType.includes('list')
}

function isOrderedListItem(el: HTMLElement, blockType: string): boolean {
  if (blockType.includes('ordered') || blockType.includes('number')) return true
  return el.parentElement?.tagName === 'OL'
}

function isTable(el: HTMLElement): boolean {
  return el.tagName === 'TABLE' || el.getAttribute('role') === 'table' || el.getAttribute('data-block-type')?.includes('table') === true
}

function isDivider(el: HTMLElement, blockType: string): boolean {
  return el.tagName === 'HR' || blockType.includes('divider') || blockType.includes('separator')
}

function isParagraphLike(el: HTMLElement, blockType: string): boolean {
  if (el.tagName === 'P') return true
  if (blockType.includes('text') || blockType.includes('paragraph')) return true
  // Leaf-ish text containers that are not structural wrappers.
  if (el.children.length === 0 && (el.textContent ?? '').trim() !== '') return true
  return false
}

function tableToMarkdown(table: HTMLElement): string {
  const rows = [...table.querySelectorAll('tr, [role="row"]')]
  if (rows.length === 0) return ''
  const grid: string[][] = []
  for (const row of rows) {
    const cells = [...row.querySelectorAll('th, td, [role="columnheader"], [role="rowheader"], [role="gridcell"], [role="cell"]')]
    if (cells.length === 0) continue
    grid.push(cells.map((cell) => escapeCell(inlineMarkdown(cell).trim())))
  }
  if (grid.length === 0) return ''
  const width = Math.max(...grid.map((r) => r.length))
  const normalized = grid.map((r) => {
    const copy = [...r]
    while (copy.length < width) copy.push('')
    return copy
  })
  const header = normalized[0] ?? []
  const sep = header.map(() => '---')
  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...normalized.slice(1).map((r) => `| ${r.join(' | ')} |`),
  ]
  return lines.join('\n')
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n+/g, ' ')
}

function inlineMarkdown(root: Node): string {
  let out = ''
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? '').replace(/\u00a0/g, ' ')
      return
    }
    if (!(node instanceof HTMLElement)) return
    if (shouldSkip(node)) return
    const tag = node.tagName.toLowerCase()
    if (tag === 'br') {
      out += '\n'
      return
    }
    if (tag === 'a') {
      const href = node.getAttribute('href') ?? ''
      const label = (node.textContent ?? '').trim() || href
      out += href !== '' ? `[${label}](${href})` : label
      return
    }
    const marks = inlineMarks(node)
    if ((tag === 'code' && node.parentElement?.tagName !== 'PRE') || (marks.code && !parentHasMark(node, 'code'))) {
      out += `\`${(node.textContent ?? '').replace(/`/g, '\\`')}\``
      return
    }
    if (tag === 'strong' || tag === 'b' || (marks.bold && !parentHasMark(node, 'bold'))) {
      const inner = collectInline(node)
      if (inner !== '') out += `**${inner}**`
      return
    }
    if (tag === 'em' || tag === 'i' || (marks.italic && !parentHasMark(node, 'italic'))) {
      const inner = collectInline(node)
      if (inner !== '') out += `*${inner}*`
      return
    }
    if (tag === 's' || tag === 'del' || (marks.strike && !parentHasMark(node, 'strike'))) {
      const inner = collectInline(node)
      if (inner !== '') out += `~~${inner}~~`
      return
    }
    if (tag === 'img') {
      const alt = node.getAttribute('alt') ?? 'image'
      const src = node.getAttribute('src') ?? ''
      if (src.startsWith('data:')) return
      out += src !== '' ? `![${alt}](${src})` : `![${alt}]`
      return
    }
    for (const child of node.childNodes) walk(child)
  }
  walk(root)
  return out.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ')
}

function collectInline(el: HTMLElement): string {
  const parts: string[] = []
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) parts.push(child.textContent ?? '')
    else if (child instanceof HTMLElement) parts.push(inlineMarkdown(child))
  }
  return parts.join('').trim()
}

function inlineMarks(el: HTMLElement): { bold: boolean; italic: boolean; strike: boolean; code: boolean } {
  const style = el.ownerDocument.defaultView?.getComputedStyle(el)
  const weight = style?.fontWeight ?? ''
  const numeric = Number(weight)
  const family = style?.fontFamily ?? ''
  const cls = el.className?.toString?.() ?? ''
  return {
    bold: weight === 'bold' || weight === 'bolder' || (Number.isFinite(numeric) && numeric >= 600),
    italic: style?.fontStyle === 'italic',
    strike: (style?.textDecorationLine ?? style?.textDecoration ?? '').includes('line-through'),
    code: /mono|consolas|menlo|monaco|courier|sf mono/i.test(family) || /inline-code|code-inline|code-text/i.test(cls),
  }
}

function parentHasMark(el: HTMLElement, mark: 'bold' | 'italic' | 'strike' | 'code'): boolean {
  const parent = el.parentElement
  if (parent === null) return false
  const tag = parent.tagName.toLowerCase()
  if (mark === 'bold' && (tag === 'strong' || tag === 'b')) return true
  if (mark === 'italic' && (tag === 'em' || tag === 'i')) return true
  if (mark === 'strike' && (tag === 's' || tag === 'del')) return true
  if (mark === 'code' && tag === 'code') return true
  return inlineMarks(parent)[mark]
}
