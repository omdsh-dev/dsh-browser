import DOMPurify, { type Config } from 'dompurify'
import katex from 'katex'
import { Marked, type TokenizerAndRendererExtension } from 'marked'

const MARKDOWN_SANITIZE_OPTIONS = {
  ALLOWED_TAGS: [
    'a', 'blockquote', 'br', 'code', 'del', 'em', 'h1', 'h2', 'h3', 'h4',
    'h5', 'h6', 'hr', 'li', 'ol', 'p', 'pre', 'strong', 'table', 'tbody',
    'td', 'th', 'thead', 'tr', 'ul',
  ],
  ALLOWED_ATTR: ['align', 'href', 'start', 'title'],
  ALLOWED_URI_REGEXP: /^https?:\/\//i,
  ALLOW_ARIA_ATTR: false,
  ALLOW_DATA_ATTR: false,
} satisfies Config

interface Formula { tex: string; display: boolean; raw: string }

/** Markdown 的 code、链接和 HTML 仍由 Marked 解析。 */
function mathExtension(name: string, block: boolean, keep: (formula: Formula) => string): TokenizerAndRendererExtension {
  const pattern = block
    ? /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])(?:\n|$)/
    : /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([^\n]+?)\\\)|\$((?:\\.|[^$\\\n])+?)\$(?!\d))/
  return {
    name,
    level: block ? 'block' : 'inline',
    start(source) {
      const match = (block ? /(?:^|\n)(?:\$\$|\\\[)/ : /\$|\\[([]/).exec(source)
      return match?.index
    },
    tokenizer(source) {
      const match = pattern.exec(source)
      if (!match) return undefined
      const tex = (match[1] ?? match[2] ?? match[3] ?? match[4]).trim()
      if (tex === '' || (match[4] !== undefined && (!/[\\_^{}=]/.test(tex) || /\\\$/.test(tex)))) return undefined
      return { type: name, raw: match[0], tex, display: match[1] !== undefined || match[2] !== undefined }
    },
    renderer(token) {
      const marker = keep({ tex: token.tex as string, display: token.display as boolean, raw: token.raw })
      return block ? `<p>${marker}</p>\n` : marker
    },
  }
}

/** 将不可信 Markdown 转为安全 HTML；公式仅替换经过词法识别的文本节点。 */
export function renderMarkdown(source: string): string {
  const prefix = `\uE000${crypto.randomUUID()}:`
  const formulas = new Map<string, Formula>()
  const keep = (formula: Formula): string => {
    const marker = `${prefix}${formulas.size}\uE001`
    formulas.set(marker, formula)
    return marker
  }
  const markdown = new Marked({
    gfm: true,
    breaks: true,
    renderer: {
      checkbox({ checked }) {
        return checked ? '☑ ' : '☐ '
      },
    },
    extensions: [mathExtension('displayMath', true, keep), mathExtension('inlineMath', false, keep)],
  })
  const template = document.createElement('template')
  template.innerHTML = DOMPurify.sanitize(markdown.parse(source, { async: false }), MARKDOWN_SANITIZE_OPTIONS)
  for (const link of template.content.querySelectorAll('a[href]')) {
    link.setAttribute('target', '_blank')
    link.setAttribute('rel', 'noreferrer noopener')
  }
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode as Text)
  for (const node of nodes) {
    const pieces = node.data.split(new RegExp(`(${prefix}\\d+\uE001)`, 'u'))
    if (pieces.length === 1) continue
    const fragment = document.createDocumentFragment()
    for (const piece of pieces) {
      const formula = formulas.get(piece)
      if (!formula) {
        fragment.append(document.createTextNode(piece))
        continue
      }
      if (node.parentElement?.closest('code, pre')) {
        fragment.append(document.createTextNode(formula.raw))
        continue
      }
      // KaTeX 禁用受信任命令；原始 HTML 已先通过 DOMPurify。
      const rendered = document.createElement('span')
      katex.render(formula.tex, rendered, {
        displayMode: formula.display, throwOnError: false, trust: false,
        output: 'htmlAndMathml', maxSize: 20, maxExpand: 1000,
      })
      fragment.append(...rendered.childNodes)
    }
    node.replaceWith(fragment)
  }
  return template.innerHTML
}
