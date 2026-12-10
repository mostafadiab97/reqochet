// @vitest-environment jsdom
// 1.1.0 Rich text (3a), the owner's R-08: a plain table is stored as a Markdown table; a table with merged cells as a
// small HTML table that GitHub shows and reqochet reads back to the same table.
import { describe, expect, it } from 'vitest'
import type { JSONContent } from '@tiptap/core'
import { canonical, normalizeNode, parseMarkdown, serializeMarkdown } from '../../src/renderer/src/rich/canonical'
import { loadText, saveText } from '../../src/renderer/src/rich/editorText'

const p = (text: string, marks?: JSONContent['marks']): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] })
const cell = (type: string, text: string, attrs: Record<string, number> = {}, marks?: JSONContent['marks']): JSONContent => ({ type, attrs, content: [p(text, marks)] })
const merged: JSONContent = {
  type: 'table',
  content: [
    { type: 'tableRow', content: [cell('tableHeader', 'Signal', { colspan: 2 })] },
    { type: 'tableRow', content: [cell('tableCell', 'Brake', {}, [{ type: 'bold' }]), cell('tableCell', 'on', { rowspan: 2 })] },
    { type: 'tableRow', content: [cell('tableCell', 'Lamp')] }
  ]
}

describe('tables (1.1.0, R-08)', () => {
  it('a plain table stays a Markdown table', () => {
    const md = '| a   | b   |\n| --- | --- |\n| 1   | 2   |'
    expect(canonical(md)).toEqual({ ok: true, text: md })
    expect(serializeMarkdown(parseMarkdown('|a|b|\n|-|-|\n|1|2|'))).toBe(md)
  })

  it('merged cells are written as a small HTML table and read back the same', () => {
    const doc = { type: 'doc', content: [normalizeNode(merged)] }
    const md = serializeMarkdown(doc)
    expect(md).toBe('<table>\n<tr><th colspan="2">Signal</th></tr>\n<tr><td><strong>Brake</strong></td><td rowspan="2">on</td></tr>\n<tr><td>Lamp</td></tr>\n</table>')
    const back = parseMarkdown(md)
    expect(serializeMarkdown(back)).toBe(md)
    const c = canonical(md)
    expect(c).toEqual({ ok: true, text: md })
    // in a longer text, the editor keeps it as an ordinary block
    const text = `Before\n\n${md}\n\nAfter`
    const l = loadText(text)
    expect(l.doc.content!.some((n) => n.type === 'table')).toBe(true)
    expect(saveText(l, l.doc)).toBe(text)
  })

  it('an HTML table with other attributes is kept as written (a raw block)', () => {
    const l = loadText('<table style="width:100%"><tr><td>x</td></tr></table>')
    expect(l.doc.content![0]!.type).toBe('rawBlock')
  })

  it('a cell with a list or two paragraphs makes an HTML table too (a Markdown table would lose it)', () => {
    const t: JSONContent = {
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('tableHeader', 'Step'), cell('tableHeader', 'Checks')] },
        { type: 'tableRow', content: [cell('tableCell', 'One'), { type: 'tableCell', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [p('a')] }, { type: 'listItem', content: [p('b')] }] }] }] }
      ]
    }
    const md = serializeMarkdown({ type: 'doc', content: [normalizeNode(t)] })
    expect(md.startsWith('<table>')).toBe(true)
    expect(md).toContain('<ul><li><p>a</p></li><li><p>b</p></li></ul>')
    expect(canonical(md)).toEqual({ ok: true, text: md })
  })
})
