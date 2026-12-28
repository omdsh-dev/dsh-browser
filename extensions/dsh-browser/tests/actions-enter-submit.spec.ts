// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAction } from '../src/content/actions.ts'
import { ElementIds } from '../src/content/ids.ts'

const ctx = () => ({ ids: new ElementIds(), budget: { maxItems: 20, maxForms: 10, maxChars: 2_000 } })

describe('synthetic Enter form submission', () => {
  let input: HTMLInputElement
  const submitted = vi.fn((event: Event) => { event.preventDefault() })

  beforeEach(() => {
    document.body.innerHTML = '<form><input id="q"></form>'
    input = document.querySelector('input')!
    submitted.mockClear()
    input.form!.addEventListener('submit', submitted)
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  })

  afterEach(() => {
    document.body.innerHTML = ''
    delete (Element.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView
  })

  const cancelEnter = (): void => {
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault() })
  }

  it('submits once for repeated Enter presses', async () => {
    await runAction('browser_press', { key: 'Enter', selector: '#q', repeat: 3 }, ctx())
    expect(submitted).toHaveBeenCalledTimes(1)
  })

  it('does not submit when the page cancels browser_press Enter', async () => {
    cancelEnter()
    await runAction('browser_press', { key: 'Enter', selector: '#q', repeat: 2 }, ctx())
    expect(submitted).not.toHaveBeenCalled()
  })

  it('submits after browser_type with submit', async () => {
    await runAction('browser_type', { selector: '#q', text: 'milk', submit: true }, ctx())
    expect(submitted).toHaveBeenCalledTimes(1)
  })

  it('does not submit when the page cancels the browser_type submit key', async () => {
    cancelEnter()
    await runAction('browser_type', { selector: '#q', text: 'milk', submit: true }, ctx())
    expect(input.value).toBe('milk')
    expect(submitted).not.toHaveBeenCalled()
  })
})
