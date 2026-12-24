// @vitest-environment jsdom
/**
 * Feishu DOM→Markdown conversion and page-gate helpers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAction } from '../src/content/actions.ts'
import {
  feishuDomToMarkdown,
  findFeishuDocRoot,
  findFeishuWriteTarget,
  focusFeishuEditor,
  isFeishuDocPage,
  markdownEvidence,
} from '../src/content/feishu-doc.ts'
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

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  stubLocation('https://example.com/')
  // jsdom lacks clipboard constructors; paste delivery only needs setData/getData.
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

describe('isFeishuDocPage', () => {
  it('accepts feishu/lark doc hosts and paths', () => {
    expect(isFeishuDocPage('https://my.feishu.cn/docx/Abc123')).toBe(true)
    expect(isFeishuDocPage('https://foo.larksuite.com/wiki/Tok')).toBe(true)
    expect(isFeishuDocPage('https://example.com/docx/x')).toBe(false)
    expect(isFeishuDocPage('https://my.feishu.cn/drive/home')).toBe(false)
  })
})

describe('feishuDomToMarkdown', () => {
  it('converts headings, lists, code, and links', () => {
    document.body.innerHTML = `
      <div id="docx">
        <h1>Title</h1>
        <p data-block-type="text">Hello <strong>world</strong> and <a href="https://example.com">link</a></p>
        <ul><li>One</li><li>Two</li></ul>
        <pre data-language="ts"><code>const x = 1</code></pre>
        <hr data-block-type="divider" />
      </div>
    `
    const md = feishuDomToMarkdown(findFeishuDocRoot())
    expect(md).toContain('# Title')
    expect(md).toContain('**world**')
    expect(md).toContain('[link](https://example.com)')
    expect(md).toContain('- One')
    expect(md).toContain('```ts')
    expect(md).toContain('const x = 1')
    expect(md).toContain('---')
  })

  it('drops editor chrome that is not document content', () => {
    stubLocation('https://my.feishu.cn/wiki/DocId')
    document.title = 'EVAL - 飞书云文档'
    document.body.innerHTML = `
      <div id="docx">
        <p>输入“/”快速插入内容</p>
        <p>添加图标</p>
        <p>添加封面</p>
        <h1>EVAL</h1>
        <p data-block-type="text">Body stays</p>
        <p>评论（0）</p>
        <p>真诚点赞，手留余香</p>
      </div>
    `
    const md = feishuDomToMarkdown(findFeishuDocRoot())
    expect(md).toContain('# EVAL')
    expect(md).toContain('Body stays')
    expect(md).not.toContain('快速插入')
    expect(md).not.toContain('添加封面')
    expect(md).not.toContain('评论（0）')
  })

  it('keeps list text out of code fences and restores emphasis', () => {
    document.body.innerHTML = `
      <div id="docx">
        <div class="catalogue"><a href="#h">md-write-probe</a></div>
        <div data-block-type="heading2">md-write-probe</div>
        <div data-block-type="bullet">
          <div class="ace-line">• item one</div>
          <div data-block-type="heading2">nested heading</div>
        </div>
        <p data-block-type="text"><span style="font-weight: 700">bold text</span> and <span style="font-family: Menlo, monospace">inline code</span></p>
        <p>推荐内容由 AI 生成</p>
        <p>本文暂未被其它文档引用</p>
        <img alt="image" src="data:image/svg+xml;base64,abc" />
      </div>
    `
    const md = feishuDomToMarkdown(findFeishuDocRoot())
    expect(md).toContain('## md-write-probe')
    expect(md).toContain('- item one')
    expect(md).toContain('## nested heading')
    expect(md).toContain('**bold text**')
    expect(md).toContain('`inline code`')
    expect(md).not.toContain('```')
    expect(md).not.toContain('](#h)')
    expect(md).not.toContain('AI 生成')
    expect(md).not.toContain('data:image')
    expect(md).not.toContain('- •')
  })

  it('still reads the body when a catalog class wraps the document', () => {
    document.body.innerHTML = `
      <div id="docx">
        <div class="catalog-record-container">
          <div class="catalogue"><a href="#h">md-write-probe</a></div>
          <div data-block-type="heading2">md-write-probe</div>
          <p data-block-type="text">Body stays</p>
        </div>
      </div>
    `
    const md = feishuDomToMarkdown(findFeishuDocRoot())
    expect(md).toContain('## md-write-probe')
    expect(md).toContain('Body stays')
    expect(md).not.toContain('](#h)')
  })
})

describe('Feishu write target', () => {
  it('pastes into the last empty body block, not the title or a table cell', () => {
    stubLocation('https://my.feishu.cn/wiki/DocId')
    document.title = 'EVAL - 飞书云文档'
    document.body.innerHTML = `
      <div id="docx">
        <h1><div contenteditable="true" id="title">EVAL</div></h1>
        <div contenteditable="true" id="body">CURSOR2</div>
        <div contenteditable="true" id="blank"></div>
        <table><tr><td><div contenteditable="true" id="cell">A</div></td></tr></table>
      </div>
    `
    expect(findFeishuWriteTarget()?.id).toBe('blank')
  })

  it('does not paste into an empty block nested inside the last list item', () => {
    stubLocation('https://my.feishu.cn/wiki/DocId')
    document.title = 'EVAL - 飞书云文档'
    document.body.innerHTML = `
      <div id="docx">
        <h1><div contenteditable="true" id="title">EVAL</div></h1>
        <div data-block-type="bullet" id="item">
          <div contenteditable="true" id="line">item two</div>
          <div data-block-type="text"><div contenteditable="true" id="nested"></div></div>
        </div>
        <div contenteditable="true" id="tail">CURSOR2</div>
      </div>
    `
    expect(findFeishuWriteTarget()?.id).toBe('tail')
    expect(markdownEvidence('## md-write-probe\n\n- item one\n\n**bold text**')).toEqual([
      'md-write-probe',
      'item one',
      'bold text',
    ])
  })
})

describe('browser_feishu document action', () => {
  it('rejects non-Feishu pages', async () => {
    stubLocation('https://example.com/page')
    document.body.innerHTML = '<div id="docx"><p>x</p></div>'
    await expect(runAction('browser_feishu', { action: 'read' }, { ids: emptyIds(), budget: BUDGET }))
      .rejects.toMatchObject({ code: 'action-failed' })
  })

  it('reads Markdown from a Feishu-shaped page', async () => {
    stubLocation('https://my.feishu.cn/docx/DocId')
    document.body.innerHTML = `
      <div id="docx">
        <h2>Section</h2>
        <p data-block-type="paragraph">Body text</p>
      </div>
    `
    const result = await runAction('browser_feishu', { action: 'read' }, { ids: emptyIds(), budget: BUDGET })
    expect(result.text).toContain('## Section')
    expect(result.text).toContain('Body text')
  })

  it('does not collapse a multi-block document containing a checkbox into one todo', async () => {
    stubLocation('https://my.feishu.cn/docx/DocId')
    document.body.innerHTML = `
      <div id="docx">
        <div>
          <h2>Title</h2>
          <p data-block-type="paragraph">Paragraph</p>
          <div data-block-type="todo"><input type="checkbox" checked />Task one</div>
        </div>
      </div>
    `
    const result = await runAction('browser_feishu', { action: 'read' }, { ids: emptyIds(), budget: BUDGET })
    expect(result.text).toContain('## Title')
    expect(result.text).toContain('Paragraph')
    expect(result.text).toContain('- [x] Task one')
  })

  it('pastes Markdown into the focused editor', async () => {
    stubLocation('https://my.feishu.cn/docx/DocId')
    document.body.innerHTML = `
      <div id="docx">
        <div contenteditable="true" id="editor">seed</div>
      </div>
    `
    const editor = document.getElementById('editor')!
    const pasted = vi.fn()
    editor.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text/plain') ?? ''
      pasted(text)
      editor.textContent = `${editor.textContent ?? ''}${text}`
      event.preventDefault()
    })
    const result = await runAction(
      'browser_feishu',
      { action: 'write', markdown: '# Hello\n\nworld' },
      { ids: emptyIds(), budget: BUDGET },
    )
    expect(focusFeishuEditor()).toBe(editor)
    expect(pasted).toHaveBeenCalledWith('# Hello\n\nworld')
    expect(result.text).toContain('Wrote')
    expect(result.text).toContain('Markdown')
  })

  it('enters editable mode before pasting Markdown', async () => {
    stubLocation('https://my.feishu.cn/wiki/DocId')
    document.body.innerHTML = `
      <button id="mode">编辑</button>
      <div id="menu" hidden>
        <div role="menuitem" id="edit">编辑可编辑文档</div>
        <div role="menuitem">阅读仅查看或评论文档</div>
      </div>
      <div id="docx">
        <h1><div contenteditable="true" id="title">EVAL</div></h1>
        <div contenteditable="true" id="body">seed</div>
      </div>
    `
    const mode = document.getElementById('mode')!
    const menu = document.getElementById('menu')!
    const edit = document.getElementById('edit')!
    const body = document.getElementById('body')!
    mode.addEventListener('click', () => { menu.hidden = false })
    edit.addEventListener('click', () => { menu.hidden = true })
    const pasted = vi.fn()
    body.addEventListener('paste', (event) => {
      pasted(event.clipboardData?.getData('text/plain'))
      body.textContent = `${body.textContent ?? ''}${event.clipboardData?.getData('text/plain') ?? ''}`
      event.preventDefault()
    })
    document.getElementById('title')!.addEventListener('paste', () => {
      throw new Error('title should not receive the paste')
    })
    const result = await runAction(
      'browser_feishu',
      { action: 'write', markdown: '## md-write-probe' },
      { ids: emptyIds(), budget: BUDGET },
    )
    expect(menu.hidden).toBe(true)
    expect(pasted).toHaveBeenCalledWith('## md-write-probe')
    expect(body.textContent).toContain('md-write-probe')
    expect(result.text).toContain('Wrote')
  })

  it('opens a paragraph after a list before pasting Markdown', async () => {
    stubLocation('https://my.feishu.cn/wiki/DocId')
    document.body.innerHTML = `
      <div id="docx">
        <div data-block-type="bullet" id="item">
          <div contenteditable="true" id="line">item two</div>
        </div>
      </div>
    `
    const item = document.getElementById('item')!
    let enters = 0
    document.getElementById('docx')!.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      enters += 1
      if (enters === 1) {
        const empty = document.createElement('div')
        empty.id = 'empty-item'
        empty.setAttribute('contenteditable', 'true')
        empty.setAttribute('data-block-type', 'bullet')
        item.after(empty)
        empty.focus()
        return
      }
      const para = document.createElement('div')
      para.id = 'after'
      para.setAttribute('contenteditable', 'true')
      para.setAttribute('data-block-type', 'text')
      document.getElementById('empty-item')?.replaceWith(para)
      para.focus()
    })
    const pasted = vi.fn()
    document.getElementById('docx')!.addEventListener('paste', (event) => {
      const target = document.getElementById('after')
      if (target === null) throw new Error('paste landed before the list was closed')
      pasted(event.clipboardData?.getData('text/plain'))
      target.textContent = event.clipboardData?.getData('text/plain') ?? ''
      event.preventDefault()
    })
    const result = await runAction(
      'browser_feishu',
      { action: 'write', markdown: '## md-append-probe' },
      { ids: emptyIds(), budget: BUDGET },
    )
    expect(enters).toBeGreaterThanOrEqual(2)
    expect(pasted).toHaveBeenCalledWith('## md-append-probe')
    expect(result.text).toContain('Wrote')
  })

  it('does not report success when the document stays unchanged', async () => {
    stubLocation('https://my.feishu.cn/docx/DocId')
    document.body.innerHTML = '<div id="docx"><div contenteditable="true" id="editor">seed</div></div>'
    await expect(runAction(
      'browser_feishu',
      { action: 'write', markdown: '## md-write-probe' },
      { ids: emptyIds(), budget: BUDGET },
    )).rejects.toMatchObject({ code: 'action-failed' })
  })

  it('requires markdown for write', async () => {
    stubLocation('https://my.feishu.cn/docx/DocId')
    document.body.innerHTML = '<div id="docx"><div contenteditable="true"></div></div>'
    await expect(runAction('browser_feishu', { action: 'write' }, { ids: emptyIds(), budget: BUDGET }))
      .rejects.toMatchObject({ code: 'bad-args' })
  })
})
