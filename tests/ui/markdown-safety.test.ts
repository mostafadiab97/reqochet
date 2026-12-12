// 0.19.0 — the table formats every row's text, so formatting must never throw or hang.
import { describe, expect, it } from 'vitest'
import { renderItemText } from '../../src/renderer/src/lib/markdown'

describe('0.19.0 text formatting limits', () => {
  it('formatting never throws, and the table formats only the start of a long text', () => {
    const deep = '>'.repeat(2002)
    expect(() => renderItemText(deep)).not.toThrow()
    const t0 = performance.now()
    const html = renderItemText('_'.repeat(100_001), 3000)
    expect(performance.now() - t0).toBeLessThan(2000)
    expect(html).toContain('markdown__more')
  })
})

describe('the editor’s small HTML in the table (1.1.0)', () => {
  it('shows underline, highlight, colours and merged tables; every other tag stays text', () => {
    const html = renderItemText('a <u>b</u> <mark>c</mark> <span data-color="red">d</span> <span style="color:red">e</span>\n\n<table>\n<tr><th colspan="2">H</th></tr>\n<tr><td onclick="x()">1</td><td>2</td></tr>\n</table>')
    expect(html).toContain('<u>b</u>')
    expect(html).toContain('<mark>c</mark>')
    expect(html).toContain('<span class="text-color" data-color="red">d</span>')
    expect(html).toContain('&lt;span style=&quot;color:red&quot;&gt;')
    expect(html).toContain('<th colspan="2">H</th>')
    expect(html).toContain('&lt;td onclick=&quot;x()&quot;&gt;')
    expect(html).not.toMatch(/<td onclick/)
  })

  it('an @ reference shows as the item ID, not a link', () => {
    expect(renderItemText('See [REQ-ABC1234](#REQ-ABC1234).')).toContain('<span class="item-ref">REQ-ABC1234</span>')
  })
})
