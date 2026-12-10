// @vitest-environment jsdom
// 1.1.0 Rich text (3a), the owner's R-09: the Changes view compares the Text formatted, block by block.
import { describe, expect, it } from 'vitest'
import { compareBlocks } from '../../src/renderer/src/rich/RichCompare'
import { markRanges, richHtml } from '../../src/renderer/src/rich/staticRender'

describe('formatted compare (1.1.0, R-09)', () => {
  it('pairs a changed block, keeps same blocks, and lists added and removed ones', () => {
    const rows = compareBlocks('Intro\n\n- a\n- b\n\nOld end', 'Intro\n\n- a\n- c\n\nNew part\n\nOld end')
    expect(rows.map((r) => r.kind)).toEqual(['same', 'change', 'added', 'same'])
    expect(rows[1]).toEqual({ kind: 'change', before: '- a\n- b', after: '- a\n- c' })
  })

  it('draws a block in the editor look, without foreign HTML', () => {
    const html = richHtml('**Bold** <script>x()</script> [REQ-ABC1234](#REQ-ABC1234)')
    expect(html).toContain('<strong>Bold</strong>')
    expect(html).not.toContain('<script')
    expect(html).toContain('data-id="REQ-ABC1234"')
  })

  it('marks character ranges across formatting without changing the text', () => {
    const el = document.createElement('div')
    el.innerHTML = '<p>The <strong>door</strong> locks</p>'
    markRanges(el, [[4, 8], [9, 14]], 'm')
    expect(el.textContent).toBe('The door locks')
    expect(el.innerHTML).toBe('<p>The <strong><mark class="m">door</mark></strong> <mark class="m">locks</mark></p>')
  })
})
