// @vitest-environment jsdom
// 1.1.0 Rich text (3a), the deep search's condition: a round-trip test set. Every text read into the editor's form and
// written back must (1) keep every word, (2) be stable — reading the result again gives the same text — and (3) a
// text the editor cannot hold is left exactly as it is (NFR-05). Arabic included. On the developer's PC the whole
// Claude_SandBox (10,007 items) is checked too, when it is cloned next to this repository.
import { describe, expect, it } from 'vitest'
import { canonical, escapeText, words } from '../../src/renderer/src/rich/canonical'
import { loadText, saveText } from '../../src/renderer/src/rich/editorText'

const SAMPLES: Record<string, string> = {
  plain: 'The thermostat shall measure room temperature within ±0.5 °C.',
  arabic: 'يجب أن **يقيس** منظم الحرارة درجة حرارة الغرفة بدقة ±0.5 درجة.\nسطر ثانٍ بالعربية.',
  mixed: 'العنصر REQ-0001234 يرتبط بـ **Door lock** (v2).',
  lineBreaks: 'first line\nsecond line\nthird line',
  headings: '# One\n\n## Two\n\n### Three\n\ntext',
  lists: 'Intro\n\n- a\n- b\n  - nested\n\n1. one\n2. two\n\n- [ ] open\n- [x] done',
  marks: '**bold** *it* ~~gone~~ <u>under</u> <mark>marked</mark> <span data-color="red">red</span> `code`',
  links: 'See [the spec](https://example.invalid/spec) and https://example.invalid/auto.',
  table: '| Name | Value |\n| --- | --- |\n| a | 1 |\n| b | 2 |',
  quote: '> quoted\n> text',
  code: '```c\nint x = a * b_c [0];\n```',
  special: 'a & b, a < b > c, 2 * 3 * 4, snake_case_name, C:\\path\\file, 50% ~ 60%, [draft]',
  starts: '- not a list? it is\n\n\\# not a heading\n\n1\\. not a list',
  image: '![door](attachments/REQ-0001234/door.png)',
  emptyish: ' '
}

describe('round trip of the editor form (1.1.0)', () => {
  for (const [name, md] of Object.entries(SAMPLES)) {
    it(`${name}: keeps every word and is stable`, () => {
      const c = canonical(md)
      expect(c.ok, 'reason' in c ? c.reason : '').toBe(true)
      expect(words(c.text)).toBe(words(md))
      const again = canonical(c.text)
      expect(again.text).toBe(c.text)
    })
  }

  it('already tidy texts stay byte for byte', () => {
    for (const md of [SAMPLES.plain, SAMPLES.arabic, SAMPLES.lineBreaks, SAMPLES.special, SAMPLES.marks] as string[]) expect(canonical(md).text).toBe(md.trim())
  })

  it('HTML the editor does not know is left as it is, with the reason', () => {
    const md = 'x <b>bold</b> <div class="a">y</div>'
    const c = canonical(md)
    expect(c.ok).toBe(false)
    expect(c.text).toBe(md)
    expect('reason' in c && c.reason).toMatch(/^html:/)
  })

  it('footnotes are left as they are', () => {
    const md = 'Text[^1]\n\n[^1]: the note'
    expect(canonical(md)).toMatchObject({ ok: false, text: md, reason: 'footnote' })
  })

  it('escaping: only what would be misread', () => {
    expect(escapeText('snake_case and 1 * 2', false)).toBe('snake_case and 1 * 2')
    expect(escapeText('*not bold*', false)).toBe('\\*not bold\\*')
    expect(escapeText('# not a heading', true)).toBe('\\# not a heading')
    expect(escapeText('&amp; <b>', false)).toBe('&amp;amp; &lt;b>')
  })
})

// The window's project has no Node types (NFR-12), so the files are read through a small typed doorway.
interface Fs {
  existsSync(p: string): boolean
  readdirSync(p: string, o: { withFileTypes: true }): { name: string; isDirectory(): boolean }[]
  readFileSync(p: string, enc: 'utf8'): string
}
const node = (name: string): Promise<unknown> => import(/* @vite-ignore */ `node:${name}`)
const fs = (await node('fs')) as Fs
const { cwd } = (await node('process')) as { cwd(): string }
const join = (...parts: string[]): string => parts.join('/')
const sandbox = join(cwd(), '..', 'claude_sandbox', 'requirements')
describe.runIf(fs.existsSync(sandbox))('the whole Claude_SandBox (developer PC only)', () => {
  it('every item keeps its words and is stable', { timeout: 600_000 }, () => {
    const files: string[] = []
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory() && !e.name.startsWith('.')) walk(join(d, e.name))
        else if (e.name.endsWith('.md')) files.push(join(d, e.name))
      }
    }
    walk(sandbox)
    const refused: string[] = []
    for (const f of files) {
      const body = fs.readFileSync(f, 'utf8').replace(/^---\n[\s\S]*?\n---\n?/, '')
      const c = canonical(body)
      // opening an item in the editor and closing it gives the file's text back (R-03)
      const l = loadText(body)
      if (saveText(l, l.doc) !== body) refused.push(`${f}: editor changed an untouched text`)
      if (!c.ok) refused.push(`${f}: ${c.reason}`)
      else expect(canonical(c.text).text).toBe(c.text)
    }
    expect(refused).toEqual([])
  })
})

describe('the 1.1.0 review cases (CR110, Q)', () => {
  it('a text with an HTML comment, a hard break or marks around a reference is left as it is', () => {
    for (const md of ['a\n\n<!-- note: keep -->\n\nb', 'a <!-- x --> b', 'line one  \nline two', 'x\\\ny', '**[REQ-ABC1234](#REQ-ABC1234)**']) expect(canonical(md).ok).toBe(false)
  })
  it('headings 4 to 6 keep their level', () => {
    expect(canonical('#### Four\n\n##### Five\n\n###### Six')).toEqual({ ok: true, text: '#### Four\n\n##### Five\n\n###### Six' })
  })
  it('an escaped dollar pair stays escaped (no equation appears)', () => {
    const c = canonical('pay \\$x\\$ now')
    expect(c.text).toBe('pay \\$x\\$ now')
  })
  it('a heading that starts with a number gets no backslash; whitespace-only lines go', () => {
    expect(canonical('# 1. heading').text).toBe('# 1. heading')
    expect(canonical('- a\n- b\n\n\n- c').text).not.toMatch(/^ +$/m)
  })
})
