// @vitest-environment jsdom
// 1.1.0 Rich text (3a), the owner's R-03: opening never changes a text, and editing one block changes only that block's
// lines — every other block keeps its original lines byte for byte, even when it is not in the editor's form.
import { describe, expect, it } from 'vitest'
import { Editor, type JSONContent } from '@tiptap/core'
import { richExtensions } from '../../src/renderer/src/rich/extensions'
import { loadText, saveText } from '../../src/renderer/src/rich/editorText'
import { normalizeNode, parseMarkdown, serializeMarkdown } from '../../src/renderer/src/rich/canonical'

const untidy = ['Intro line', '* one', '* two', '', '', 'Second   paragraph  with *stars*', '', '|a|b|', '|-|-|', '|1|2|', ''].join('\n')

const edit = (doc: JSONContent, i: number, node: JSONContent): JSONContent => ({ ...doc, content: doc.content!.map((n, k) => (k === i ? normalizeNode(node) : n)) })
const para = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] })

describe('the editor keeps untouched blocks (R-03)', () => {
  it('no change gives the original text back, byte for byte', () => {
    for (const md of [untidy, 'plain', '', '\n\nlead blank lines\n', 'x <font color="red">y</font> z\n\nnext', 'مرحبا\n\n- أ\n- ب']) {
      const l = loadText(md)
      expect(saveText(l, l.doc)).toBe(md)
    }
  })

  it('the real editor (with per-paragraph direction) gives the original text back when nothing is edited', () => {
    for (const md of [untidy, 'The lock opens when:\n* a\n* b\n\n\nIt   stays.\n', 'مرحبا\n\n- أ\n- ب', 'x <u>y</u> [REQ-ABC1234](#REQ-ABC1234)', 'ends with a list:\n\n- one\n']) {
      const l = loadText(md)
      const e = new Editor({ extensions: richExtensions(), content: l.doc, textDirection: 'auto' })
      expect(saveText(l, e.getJSON())).toBe(md)
      e.destroy()
    }
  })

  it('editing one paragraph changes only its lines', () => {
    const l = loadText(untidy)
    const i = l.doc.content!.findIndex((n) => JSON.stringify(n).includes('Second'))
    const out = saveText(l, edit(l.doc, i, para('Second paragraph, edited')))
    expect(out).toBe(untidy.replace('Second   paragraph  with *stars*', 'Second paragraph, edited'))
  })

  it('a new block in the middle keeps both neighbours as they were', () => {
    const l = loadText(untidy)
    const content = [...l.doc.content!]
    content.splice(2, 0, normalizeNode(para('Inserted')))
    const out = saveText(l, { ...l.doc, content })
    expect(out).toContain('* one\n* two')
    expect(out).toContain('Inserted')
    expect(out).toContain('|a|b|\n|-|-|\n|1|2|')
  })

  it('a deleted block disappears with its blank lines; the rest stays', () => {
    const l = loadText('A\n\n\nB\n\nC')
    const out = saveText(l, { ...l.doc, content: l.doc.content!.filter((n) => !JSON.stringify(n).includes('"B"')) })
    expect(out).toBe('A\n\nC')
  })

  it('HTML the editor does not know becomes a raw block that is written back unchanged', () => {
    const md = 'Before\n\n<details><summary>More</summary>hidden</details>\n\nAfter'
    const l = loadText(md)
    expect(l.doc.content!.some((n) => n.type === 'rawBlock')).toBe(true)
    const i = l.doc.content!.findIndex((n) => JSON.stringify(n).includes('After'))
    expect(saveText(l, edit(l.doc, i, para('After, edited')))).toBe(md.replace('After', 'After, edited'))
  })

  it('an @ reference is stored as a plain link with the ID and read back as a reference', () => {
    const doc = parseMarkdown('See [REQ-ABC1234](#REQ-ABC1234) here.')
    expect(JSON.stringify(doc)).toContain('"itemRef"')
    expect(serializeMarkdown(doc)).toBe('See [REQ-ABC1234](#REQ-ABC1234) here.')
    // a link to an anchor with other words stays an ordinary link
    expect(JSON.stringify(parseMarkdown('[text](#REQ-ABC1234)'))).not.toContain('itemRef')
  })

  it('equations: $…$ and $$…$$ as GitHub reads them; dollar amounts stay text (3a)', () => {
    expect(JSON.stringify(parseMarkdown('Area is $\\pi r^2$ here.'))).toContain('"inlineMath"')
    expect(serializeMarkdown(parseMarkdown('Area is $\\pi r^2$ here.'))).toBe('Area is $\\pi r^2$ here.')
    expect(JSON.stringify(parseMarkdown('Costs between $5 and $10, or $ 3 $.'))).not.toContain('inlineMath')
    expect(serializeMarkdown(parseMarkdown('$$\nE = mc^2\n$$'))).toBe('$$\nE = mc^2\n$$')
  })

  it('a mermaid block is a code block with its language (the diagram is drawn from it)', () => {
    const md = '```mermaid\nflowchart LR\n  A --> B\n```'
    expect(JSON.stringify(parseMarkdown(md))).toContain('"language":"mermaid"')
    expect(serializeMarkdown(parseMarkdown(md))).toBe(md)
  })
})
