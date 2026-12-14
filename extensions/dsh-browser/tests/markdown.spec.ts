// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/panel/markdown.ts'

describe('renderMarkdown', () => {
  it('renders common markdown constructs', () => {
    const html = renderMarkdown('# 标题\n\n**加粗** 和 `code`\n\n- 甲\n- 乙\n\n> 引用')
    expect(html).toContain('<h1>标题</h1>')
    expect(html).toContain('<strong>加粗</strong>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('<li>甲</li>')
    expect(html).toContain('<blockquote>')
  })

  it('renders GFM tables and fenced code blocks', () => {
    const html = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x = 1\n```')
    expect(html).toContain('<table>')
    expect(html).toContain('<td>1</td>')
    expect(html).toContain('<pre><code')
    expect(html).toContain('const x = 1')
  })

  it('breaks single newlines into <br> (chat-style text)', () => {
    expect(renderMarkdown('第一行\n第二行')).toContain('<br>')
  })

  it('preserves checked and unchecked Markdown tasks as read-only markers', () => {
    const template = document.createElement('template')
    template.innerHTML = renderMarkdown('- [x] Done\n- [ ] Pending\n- Regular item')

    expect(Array.from(template.content.querySelectorAll('li'), (item) => item.textContent?.trim()))
      .toEqual(['☑ Done', '☐ Pending', 'Regular item'])
    expect(template.content.querySelector('input')).toBeNull()
  })

  it('strips scripts and event handlers (XSS defense)', () => {
    const html = renderMarkdown('<script>alert(1)</script><img src="x" onerror="alert(1)">\n\n**ok**')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).toContain('<strong>ok</strong>')
  })

  it('strips active and layout-altering raw HTML', () => {
    const html = renderMarkdown('<form action="https://evil.example"><button style="position:fixed;inset:0">伪装界面</button></form><img src="https://evil.example/leak">')
    expect(html).toContain('伪装界面')
    expect(html).not.toContain('<form')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('style=')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('evil.example')
  })

  it('opens http(s) links in a new tab and drops javascript: hrefs', () => {
    const html = renderMarkdown('[官网](https://deepseek.com) [坏链](javascript:alert(1)) [邮件](mailto:a@example.com) [相对路径](/panel)')
    expect(html).toContain('href="https://deepseek.com"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noreferrer noopener"')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('mailto:')
    expect(html).not.toContain('href="/panel"')
  })

  it('handles empty and plain input', () => {
    expect(renderMarkdown('')).toBe('')
    expect(renderMarkdown('plain text')).toContain('plain text')
  })

  it('renders all four math delimiters, including plain explicit inline math', () => {
    const template = document.createElement('template')
    template.innerHTML = renderMarkdown('\\(x + y\\) and $x^2$\n\n$$x+y$$\n\n\\[x+y\\]')
    expect(template.content.querySelectorAll('.katex')).toHaveLength(4)
    expect(template.content.querySelectorAll('.katex-display')).toHaveLength(2)
  })

  it('renders formulas inside checked and unchecked tasks', () => {
    const template = document.createElement('template')
    template.innerHTML = renderMarkdown('- [x] Compute $x^2$\n- [ ] Verify \\(x+y\\)')
    const items = Array.from(template.content.querySelectorAll('li'))
    expect(items.map((item) => item.firstChild?.textContent)).toEqual(['☑ Compute ', '☐ Verify '])
    expect(items.map((item) => item.querySelectorAll('.katex').length)).toEqual([1, 1])
    expect(template.content.querySelector('input')).toBeNull()
  })

  it.each([
    ['    $x^2$\n', '$x^2$\n'],
    ['````text\n```\n$x^2$\n````', '```\n$x^2$\n'],
    ['`` a ` $x^2$ ``', 'a ` $x^2$'],
    ['~~~text\n\\(x+y\\)\n~~~', '\\(x+y\\)\n'],
    ['<code>$x^2$</code>', '$x^2$'],
  ])('preserves Markdown code: %s', (source, expected) => {
    const template = document.createElement('template')
    template.innerHTML = renderMarkdown(source)
    expect(template.content.querySelector('code')?.textContent).toBe(expected)
    expect(template.content.querySelector('.katex')).toBeNull()
  })

  it('preserves prices, escaped delimiters and literal placeholder-like text', () => {
    const html = renderMarkdown('$5 and $10; \\$x^2$; @@CODE0@@; @@KATEX0@@')
    expect(html).not.toContain('class="katex')
    expect(html).toContain('$5 and $10')
    expect(html).toContain('@@CODE0@@; @@KATEX0@@')
  })

  it('does not allow math to introduce active HTML or rewrite link attributes', () => {
    const html = renderMarkdown(String.raw`$\href{javascript:alert(1)}{x}$ $\htmlStyle{position:fixed}{x}$ [link](https://example.com/$x^2$)`)
    const template = document.createElement('template')
    template.innerHTML = html
    expect(template.content.querySelector('a')?.getAttribute('href')).toBe('https://example.com/$x%5E2$')
    expect(template.content.querySelector('[style*="position:fixed"]')).toBeNull()
    expect(template.content.querySelector('[href^="javascript:"]')).toBeNull()
  })
})
