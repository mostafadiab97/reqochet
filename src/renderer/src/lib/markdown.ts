// Item text shown formatted in the table's main column. Item text comes from other people's commits, so it is treated
// as untrusted: raw HTML is shown as text except the editor's own small tags (1.1.0, rebuilt one by one), images show
// their description only, and only https/mailto links become links (the window opens them in the browser; it never
// navigates away — see main/index.ts). The page's Content-Security-Policy blocks scripts as well.
import { Marked } from 'marked'

const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/**
 * 1.1.0 (3a): the small HTML the editor writes — underline, highlight, theme colours, tables with merged cells — is
 * shown formatted; every other tag stays text. Each tag is rebuilt from what it names, never copied.
 */
function safeTag(tag: string): string | null {
  const plain = /^<(\/?)(u|mark|br|table|tr|p|strong|em|s|code|ul|ol|li|pre|blockquote|h[1-3])\s*\/?>$/i.exec(tag)
  if (plain) return `<${plain[1]}${plain[2]!.toLowerCase()}>`
  const color = /^<span data-color="([a-z-]+)">$/i.exec(tag)
  if (color) return `<span class="text-color" data-color="${color[1]!.toLowerCase()}">`
  if (/^<\/span>$/i.test(tag)) return '</span>'
  const cell = /^<(t[hd])((?: (?:colspan|rowspan)="\d{1,2}")*)>$/i.exec(tag)
  if (cell) return `<${cell[1]!.toLowerCase()}${cell[2]!.toLowerCase()}>`
  if (/^<\/t[hd]>$/i.test(tag)) return tag.toLowerCase()
  return null
}
const safeHtml = (html: string): string =>
  html
    .split(/(<[^<>]*>)/)
    .map((part, i) => (i % 2 === 1 ? (safeTag(part) ?? escape(part)) : escape(part)))
    .join('')
/** An @ reference (1.1.0): `[REQ-…](#REQ-…)`, shown as the ID in rows (the editor shows the title). */
const ITEM_REF = /^#([A-Z][A-Z0-9_]*-[0-9A-Z]{6,7})$/

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }) {
      return safeHtml(text)
    },
    image({ text }) {
      return escape(text)
    },
    link({ href, tokens }) {
      const inner = this.parser.parseInline(tokens)
      const ref = ITEM_REF.exec(href)
      if (ref) return `<span class="item-ref">${escape(ref[1]!)}</span>`
      return /^(https:|mailto:)/i.test(href) ? `<a href="${escape(href)}" target="_blank" rel="noreferrer">${inner}</a>` : inner
    }
  }
})

/**
 * Markdown → safe HTML for the editor's Text preview and the table's main column. `maxChars` formats only the start
 * (the table: some texts take seconds to format). A text the formatter cannot handle (a 2,000-level quote
 * overflows its stack) is shown as plain text instead of breaking the window.
 */
export function renderItemText(md: string, maxChars?: number): string {
  const cut = maxChars !== undefined && md.length > maxChars
  const src = cut ? md.slice(0, maxChars) : md
  let html: string
  try {
    html = marked.parse(src, { async: false })
  } catch {
    html = `<p>${escape(src).replace(/\n/g, '<br>')}</p>`
  }
  return cut ? `${html}<p class="markdown__more">…</p>` : html
}

/** The text without Markdown markers, for one-line places such as the table's Text column. */
export function plainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*/g, ''))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+|>\s?)/gm, '')
    .replace(/(\*\*|\*|`|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    // underscores mark emphasis only at word edges, never inside words (SIG_BRAKE_REQ, a_b_c) — as Markdown does
    .replace(/(^|[^\p{L}\p{N}_])(__|_)(?=\S)([\s\S]*?\S)\2(?![\p{L}\p{N}_])/gu, '$1$3')
    .replace(/\s+/g, ' ')
    .trim()
}
