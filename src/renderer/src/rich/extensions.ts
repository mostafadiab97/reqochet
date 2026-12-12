// 1.1.0 Rich text (3a): the one list of Tiptap extensions. The editor and the "Tidy all texts" rule use the same list,
// so what the editor writes and what Tidy writes are the same form (docs/reviews/2026-12-10-3a-rich-text.md).
// Stored form (decided 2 Nov 2026): Markdown, plus small HTML only where Markdown has no way — <u>, <mark>, and
// <span data-color="name"> for a theme colour (a name, never a hex value, so a theme change recolours old texts).
import { Mark, Node, getHTMLFromFragment, mergeAttributes, type AnyExtension, type JSONContent, type MarkdownRendererHelpers, type MarkdownToken, type MarkdownTokenizer } from '@tiptap/core'
import type { Schema } from '@tiptap/pm/model'
import { Mention } from '@tiptap/extension-mention'
import type { SuggestionOptions } from '@tiptap/suggestion'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { Image } from '@tiptap/extension-image'
import { T } from '../../../shared/text'
import { HardBreak } from '@tiptap/extension-hard-break'
import { Link } from '@tiptap/extension-link'
import { CodeBlock } from '@tiptap/extension-code-block'
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics'
import { renderDiagram } from './diagrams'

/** The theme colours a text may use (names; the colours themselves come from the theme). */
export const TEXT_COLORS = ['red', 'orange', 'green', 'blue', 'purple', 'muted'] as const
export type TextColor = (typeof TEXT_COLORS)[number]

/** A simple inline HTML pair as a Markdown token: `<tag …>inner</tag>` (no nesting of the same tag). */
function htmlPair(name: string, open: RegExp, close: string): MarkdownTokenizer {
  return {
    name,
    level: 'inline',
    start: (src: string) => src.search(open),
    tokenize(src, _tokens, lexer): MarkdownToken | undefined {
      const m = new RegExp(`^${open.source}([\\s\\S]*?)${close}`, 'i').exec(src)
      if (!m) return undefined
      const inner = m[m.length - 1] ?? ''
      return { type: name, raw: m[0], text: inner, attrs: m.slice(1, -1), tokens: lexer.inlineTokens(inner) }
    }
  }
}

/** Highlight stored as <mark>…</mark> (the preview and GitHub show it), not Tiptap's `==…==`. */
const MarkHighlight = Highlight.extend({
  renderMarkdown: (node, h) => `<mark>${h.renderChildren(node)}</mark>`,
  parseMarkdown: (token, h) => h.applyMark('highlight', h.parseInline(token.tokens ?? [])),
  markdownTokenizer: htmlPair('highlight', /<mark>/, '</mark>')
})

/** A theme colour: <span data-color="blue">…</span>. */
export const ThemeColor = Mark.create({
  name: 'themeColor',
  addAttributes() {
    return {
      color: {
        default: 'blue',
        parseHTML: (el) => el.getAttribute('data-color') ?? 'blue',
        renderHTML: (attrs) => ({ 'data-color': attrs['color'] as string })
      }
    }
  },
  parseHTML() {
    return [{ tag: 'span[data-color]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'text-color' }), 0]
  },
  renderMarkdown: (node, h) => `<span data-color="${String(node.attrs?.['color'] ?? 'blue')}">${h.renderChildren(node)}</span>`,
  parseMarkdown: (token, h) => h.applyMark('themeColor', h.parseInline(token.tokens ?? []), { color: (token as { attrs?: string[] }).attrs?.[0] ?? 'blue' }),
  markdownTokenizer: htmlPair('themeColor', /<span data-color="([a-z-]+)">/, '</span>')
})

/**
 * A line break inside a paragraph is written as a plain new line, as people type it today: the app reads texts with
 * "a new line is a line break" (`breaks: true`), so files stay as they are (Tiptap's own form adds two invisible spaces).
 */
const PlainHardBreak = HardBreak.extend({ renderMarkdown: () => '\n' })

/** A bare address stays bare (`https://…`), as typed; only a link with its own words becomes `[words](address)`. */
const BareLink = Link.extend({
  // marks are written as opening + text + closing; the link's own words come in `meta.markText`
  renderMarkdown: (node, h, ctx) => {
    const href = String(node.attrs?.['href'] ?? '')
    const text = h.renderChildren(node)
    const words = String((ctx as { meta?: { markText?: string } } | undefined)?.meta?.markText ?? text)
    return words === href || words === href.replace(/^mailto:/, '') ? text : `[${text}](${href})`
  }
})

/**
 * Pictures come only from the project (R-05: `attachments/…`); a picture from the web is not loaded (privacy, and the
 * app works offline) — it shows as a note with its address, and the text keeps it unchanged.
 */
/** The schema the Markdown is written with (set once by canonical.ts; a merged table is written as HTML through it). */
let richSchema: Schema | null = null
export function setRichSchema(schema: Schema): void {
  richSchema = schema
}

/**
 * True when a Markdown table cannot hold the table (R-08): merged cells, or a cell with more than one paragraph or with
 * a list, code block, quote or heading.
 */
const hasMergedCells = (table: JSONContent): boolean =>
  (table.content ?? []).some((row) =>
    (row.content ?? []).some(
      (cell) => Number(cell.attrs?.['colspan'] ?? 1) > 1 || Number(cell.attrs?.['rowspan'] ?? 1) > 1 || (cell.content ?? []).length > 1 || (cell.content ?? []).some((b) => b.type !== 'paragraph')
    )
  )

/** A cell's content as small HTML: marks as tags, one paragraph unwrapped, nothing the theme decides (classes, styles). */
function cellHtml(cell: JSONContent): string {
  if (!richSchema) return ''
  const node = richSchema.nodeFromJSON(cell)
  let html = getHTMLFromFragment(node.content, richSchema)
  html = html
    .replace(/ (?:target|rel|dir|style)="[^"]*"/g, '')
    .replace(/ class="text-color"/g, '')
    .replace(/ class="item-ref"/g, '')
  const single = /^<p>([\s\S]*)<\/p>$/.exec(html)
  return single && !single[1]!.includes('<p>') ? single[1]! : html
}

/** A table with merged cells as a small HTML table (decided 10 Dec 2026, R-08): GitHub shows it, reqochet reads it back. */
function mergedTableHtml(table: JSONContent): string {
  const rows = (table.content ?? []).map((row) => {
    const cells = (row.content ?? []).map((cell) => {
      const tag = cell.type === 'tableHeader' ? 'th' : 'td'
      const span = (name: string): string => (Number(cell.attrs?.[name] ?? 1) > 1 ? ` ${name}="${Number(cell.attrs?.[name])}"` : '')
      return `<${tag}${span('colspan')}${span('rowspan')}>${cellHtml(cell)}</${tag}>`
    })
    return `<tr>${cells.join('')}</tr>`
  })
  return `<table>\n${rows.join('\n')}\n</table>`
}

const plainTableMarkdown = Table.config.renderMarkdown as (node: JSONContent, h: MarkdownRendererHelpers) => string
const MergeableTable = Table.extend({
  renderMarkdown: (node, h) => (hasMergedCells(node) ? mergedTableHtml(node) : plainTableMarkdown(node, h))
})

/**
 * Equations (3a): `$…$` in a line and `$$…$$` on lines of their own, as GitHub reads them — a `$` opens only before a
 * non-space and closes only after one, and never before a digit, so "between $5 and $10" stays text.
 */
const INLINE_MATH = /^\$(?!\s)((?:\\.|[^$\\\n])*?[^\s$\\])\$(?![\d$])/
const MathInline = InlineMath.extend({
  markdownTokenizer: {
    name: 'inlineMath',
    level: 'inline',
    start: (src: string) => src.search(/(?<!\\)\$(?!\s)/),
    tokenize(src): MarkdownToken | undefined {
      const m = INLINE_MATH.exec(src)
      return m ? ({ type: 'inlineMath', raw: m[0], latex: m[1] ?? '' } as MarkdownToken) : undefined
    }
  }
})

/**
 * A ```mermaid block shows its diagram above the code (3a); the code stays the stored text. The drawing is made by
 * Mermaid in strict mode (no scripts, no links, no HTML labels) and loaded only when a diagram is shown.
 */
const DiagramCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ({ node }) => {
      if (node.attrs['language'] !== 'mermaid') return {} as never
      const dom = document.createElement('div')
      dom.className = 'rich__diagram'
      const picture = document.createElement('div')
      picture.className = 'rich__diagram-picture'
      picture.contentEditable = 'false'
      const pre = document.createElement('pre')
      const code = document.createElement('code')
      code.className = 'language-mermaid'
      pre.append(code)
      dom.append(picture, pre)
      let shown = ''
      let timer: ReturnType<typeof setTimeout> | undefined
      const draw = (source: string): void => {
        if (source === shown) return
        shown = source
        clearTimeout(timer)
        timer = setTimeout(() => void renderDiagram(source, picture), 300)
      }
      draw(node.textContent)
      return {
        dom,
        contentDOM: code,
        update: (next) => {
          if (next.type !== node.type || next.attrs['language'] !== 'mermaid') return false
          draw(next.textContent)
          return true
        },
        ignoreMutation: (m) => picture.contains(m.target),
        destroy: () => clearTimeout(timer)
      }
    }
  }
})

/** A picture link the project holds (R-05). */
export const PICTURE_LINK = /^\/requirements\/attachments\/[^/\\]+\/[^/\\]+$/

const SafeImage = Image.extend({
  addNodeView() {
    const load = (this.options as unknown as RichOptions).loadPicture
    return ({ node }) => {
      const src = String(node.attrs['src'] ?? '')
      const alt = String(node.attrs['alt'] ?? '')
      if (!PICTURE_LINK.test(src) || !load) {
        const note = document.createElement('span')
        note.className = 'image-blocked'
        note.title = src
        note.textContent = T.richText.imageBlocked(alt || src)
        return { dom: note, ignoreMutation: () => true }
      }
      const img = document.createElement('img')
      img.className = 'rich__picture'
      img.alt = alt || T.richText.picture
      img.title = src.split('/').pop() ?? src
      void load(src).then((url) => {
        if (url) img.src = url
        else img.classList.add('rich__picture--missing')
      })
      return { dom: img, ignoreMutation: () => true }
    }
  },
  renderHTML({ HTMLAttributes }) {
    const src = String(HTMLAttributes['src'] ?? '')
    // only the project's own pictures become <img> (SEC-110-03: `/\\host` and `\\\\host` would reach a network share)
    if (!PICTURE_LINK.test(src)) return ['span', { class: 'image-blocked', title: src }, T.richText.imageBlocked(String(HTMLAttributes['alt'] ?? '') || src)]
    return ['img', mergeAttributes(HTMLAttributes)]
  }
})

/**
 * A part of the text the editor cannot show without losing something (an HTML tag it does not know, a footnote): kept
 * exactly as written and shown as a grey block; it is changed in Source (R-03). Only the editor's loader makes it.
 */
export const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return { raw: { default: '' } }
  },
  parseHTML() {
    return [{ tag: 'pre[data-raw-block]', getAttrs: (el) => ({ raw: el.textContent ?? '' }) }]
  },
  renderHTML({ node }) {
    return ['pre', { 'data-raw-block': '', class: 'raw-block', dir: 'auto' }, String(node.attrs['raw'] ?? '')]
  },
  renderMarkdown: (node) => String(node.attrs?.['raw'] ?? '')
})

/** An item ID as reqochet writes it: `REQ-` + 7 (or an older prefix + 6) letters and digits. */
export const ITEM_REF_ID = '[A-Z][A-Z0-9_]*-[0-9A-Z]{6,7}'

/** What the editor passes in (Tidy needs none): item titles for references, pictures for showing. */
export interface RichOptions {
  /** A click on an equation: the editor opens its small edit box. */
  onMath?: (kind: 'inline' | 'block', latex: string, pos: number) => void
  /** A project picture as a data address (R-05), or null when it cannot be read. */
  loadPicture?: (src: string) => Promise<string | null>
  /** The item's current title, or null when it does not exist (any more). */
  titleOf?: (id: string) => Promise<string | null>
  suggestion?: Omit<SuggestionOptions, 'editor'>
}

/**
 * `@` reference to another item (R-06): stored as the plain Markdown link `[REQ-ABC1234](#REQ-ABC1234)` — readable on
 * GitHub and never out of date — and shown with the item's current title. Not a traceability link.
 */
export const ItemRef = Mention.extend({
  name: 'itemRef',
  addAttributes() {
    return { id: { default: null, parseHTML: (el) => el.getAttribute('data-id'), renderHTML: (a) => ({ 'data-id': a['id'] as string }) } }
  },
  parseHTML() {
    return [{ tag: 'a.item-ref[data-id]' }]
  },
  renderHTML({ node }) {
    const id = String(node.attrs['id'] ?? '')
    return ['a', { class: 'item-ref', 'data-id': id, href: `#${id}` }, id]
  },
  renderText: ({ node }) => String(node.attrs['id'] ?? ''),
  addNodeView() {
    const titleOf = (this.options as unknown as RichOptions).titleOf
    return ({ node }) => {
      const id = String(node.attrs['id'] ?? '')
      const dom = document.createElement('a')
      dom.className = 'item-ref'
      dom.dataset['id'] = id
      dom.href = `#${id}`
      dom.textContent = id
      dom.title = id
      if (titleOf)
        void titleOf(id).then((title) => {
          if (title === null) dom.classList.add('item-ref--missing')
          else dom.textContent = title || id
        })
      // the title arrives later: that change is the view's own, not an edit of the text
      return { dom, ignoreMutation: () => true }
    }
  },
  renderMarkdown: (node) => {
    const id = String(node.attrs?.['id'] ?? '')
    return `[${id}](#${id})`
  },
  parseMarkdown: (token, h) => h.createNode('itemRef', { id: (token as { attrs?: string[] }).attrs?.[0] ?? '' }),
  markdownTokenizer: {
    name: 'itemRef',
    level: 'inline',
    start: (src: string) => src.search(new RegExp(`\\[${ITEM_REF_ID}\\]\\(#`)),
    tokenize(src): MarkdownToken | undefined {
      const m = new RegExp(`^\\[(${ITEM_REF_ID})\\]\\(#\\1\\)`).exec(src)
      return m ? { type: 'itemRef', raw: m[0], text: m[1] ?? '', attrs: [m[1] ?? ''] } : undefined
    }
  }
})

export function richExtensions(opts: RichOptions = {}): AnyExtension[] {
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3, 4, 5, 6] }, link: false, hardBreak: false, codeBlock: false }),
    DiagramCodeBlock,
    PlainHardBreak,
    BareLink.configure({ openOnClick: false, autolink: true }),
    MarkHighlight,
    ThemeColor,
    TaskList,
    TaskItem.configure({ nested: true }),
    MergeableTable.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    SafeImage.configure({ inline: true, loadPicture: opts.loadPicture } as never),
    RawBlock,
    MathInline.configure({ katexOptions: { throwOnError: false }, onClick: (node, pos) => opts.onMath?.('inline', String(node.attrs['latex'] ?? ''), pos) }),
    BlockMath.configure({ katexOptions: { throwOnError: false, displayMode: true }, onClick: (node, pos) => opts.onMath?.('block', String(node.attrs['latex'] ?? ''), pos) }),
    ItemRef.configure({ titleOf: opts.titleOf, ...(opts.suggestion ? { suggestion: opts.suggestion } : {}) } as never),
    Markdown.configure({ indentation: { style: 'space', size: 2 } })
  ]
}
