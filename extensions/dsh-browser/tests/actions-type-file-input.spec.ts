// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { runAction } from '../src/content/actions.ts'
import { ElementIds } from '../src/content/ids.ts'
import { handleInputSetup } from '../src/content/input-support.ts'

const BUDGET = { maxItems: 20, maxForms: 10, maxChars: 2_000 }

function fileInput(): { input: HTMLInputElement; ids: ElementIds } {
  const input = document.createElement('input')
  input.type = 'file'
  input.id = 'upload'
  document.body.append(input)
  const ids = new ElementIds()
  ids.assign([input])
  return { input, ids }
}

afterEach(() => { document.body.replaceChildren() })

describe('typing into a file input', () => {
  it.each([
    { index: 1, text: 'a.txt' },
    { selector: '#upload', text: 'a.txt', replace: true },
    { index: 1, text: 'a.txt', mode: 'insert' },
    { index: 1, text: 'a.txt', slowly: true },
  ])('explains that %j needs browser_upload', async (args) => {
    const { ids } = fileInput()
    await expect(runAction('browser_type', args, { ids, budget: BUDGET }))
      .rejects.toMatchObject({ code: 'action-failed', message: expect.stringContaining('browser_upload') })
  })

  it('rejects a focused file input', async () => {
    const { input, ids } = fileInput()
    input.focus()
    await expect(runAction('browser_type', { text: 'a.txt' }, { ids, budget: BUDGET }))
      .rejects.toThrow('file input')
  })

  it('rejects trusted typing but still allows trusted key presses', () => {
    const { ids } = fileInput()
    expect(() => handleInputSetup({ op: 'prepare', index: 1, select: 'end', typing: true }, ids))
      .toThrow('browser_upload')
    expect(handleInputSetup({ op: 'prepare', index: 1, select: 'none' }, ids))
      .toMatchObject({ op: 'prepare', focused: true })
  })
})
