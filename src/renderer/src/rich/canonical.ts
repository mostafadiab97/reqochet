// 1.1.0 Rich text (3a): the editor's form of a text, and the "Tidy all texts" rule (the owner, 10 Dec 2026).
// A text is read into the editor's document and written back as Markdown; that written form is the canonical one.
// NFR-05 never lose data: a text the editor cannot hold without losing something (an HTML tag it does not know, a
// footnote, text that would change) is left exactly as it is, with the reason — the editor then opens it in Source.
import { getSchema, type JSONContent } from '@tiptap/core'
import type { Schema } from '@tiptap/pm/model'
import { MarkdownManager } from '@tiptap/markdown'
import { richExtensions, setRichSchema } from './extensions'

type TextNode = { type?: string; text?: string; marks?: unknown[] }
type Parent = { type?: string; content?: TextNode[] } | null

/**
 * Escapes only what would be misread (Tiptap escapes every `* _ [ ] ~ \` and writes `&amp;` for every `&`, which would
 * change thousands of files and show backslashes on GitHub). The checks in `canonical` catch any case this misses: such
 * a text is left as it is.
 */
export function escapeText(text: string, atLineStart: boolean): string {
  let out = text
    // an entity-looking `&` (`&amp;`, `&#38;`) and a `<` that could open a tag
    .replace(/&(?=#?\w+;)/g, '&amp;')
    .replace(/<(?=[A-Za-z/!?])/g, '&lt;')
    // a backslash before punctuation would escape it
    .replace(/\\(?=[!-/:-@[-`{-~])/g, '\\\\')
    .replace(/`/g, '\\`')
    // * and ~ make emphasis / strikethrough unless spaces stand on both sides
    .replace(/(^|.)([*~])(?=(.|$))/gs, (m, before: string, sign: string, after: string) => (/\s/.test(before || ' ') && /\s/.test(after || ' ') ? m : `${before}\\${sign}`))
    // _ only at a word edge (snake_case stays as it is)
    .replace(/(^|.)_(?=(.|$))/gs, (m, before: string, after: string) => (/[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after) ? m : `${before}\\_`))
  // [ and ] only where a link could form: `[x](`, `[x][`, `[x]:`
  if (/\[[^\]]*\](?=[([:])/.test(out)) out = out.replace(/([[\]])/g, '\\$1')
  // a $ pair would become an equation (Q-02): every $ of such a text keeps a backslash
  if (/\$(?!\s)[^$\n]*[^\s$\\]\$(?![\d$])/.test(text.replace(/\\\$/g, ''))) out = out.replace(/(?<!\\)\$/g, '\\$')
  if (atLineStart)
    out = out
      .replace(/^(\s*)(#{1,6}(?=\s|$)|[-+](?=\s)|>)/, (_m, sp: string, sign: string) => `${sp}\\${sign}`)
      .replace(/^(\s*\d+)([.)])(?=\s)/, (_m, num: string, dot: string) => `${num}\\${dot}`)
  return out
}

/** Our escaping in place of Tiptap's (its method is private in the types, so it is replaced on the instance). */
function applyOurEscaping(m: MarkdownManager): MarkdownManager {
  const self = m as unknown as { codeTypes: Set<string>; encodeTextForMarkdown: (text: string, node: TextNode, parentNode: Parent) => string }
  self.encodeTextForMarkdown = (text, node, parentNode) => {
    const inCode = (parentNode?.type != null && self.codeTypes.has(parentNode.type)) || (node.marks ?? []).some((mk) => self.codeTypes.has(typeof mk === 'string' ? mk : String((mk as { type?: string }).type)))
    if (inCode) return text
    const siblings = parentNode?.content ?? []
    const at = siblings.indexOf(node)
    // a heading's text is never read as a list or quote (Q-16)
    return escapeText(text, parentNode?.type !== 'heading' && (at <= 0 || siblings[at - 1]?.type === 'hardBreak'))
  }
  return m
}

let manager: MarkdownManager | null = null
let schema: Schema | null = null
function markdown(): MarkdownManager {
  if (!manager) {
    const extensions = richExtensions()
    schema = getSchema(extensions)
    setRichSchema(schema)
    manager = applyOurEscaping(new MarkdownManager({ extensions, markedOptions: { gfm: true, breaks: true }, indentation: { style: 'space', size: 2 } }))
  }
  return manager
}

/** HTML the editor knows (decided 2 Nov 2026: underline, highlight, theme colours, line breaks; tables come with merged cells). */
const KNOWN_TAG = /^<\/?(u|mark|br)\s*\/?>$|^<span data-color="[a-z-]+">$|^<\/span>$/i
/** The small HTML of a table with merged cells (R-08), as the editor writes it. */
const TABLE_TAG = /^<\/?(table|tr|p|strong|em|s|code|ul|ol|li|pre|blockquote|h[1-3])>$|^<code class="language-[a-z0-9-]+">$|^<ol start="\d+">$|^<t[hd]( (colspan|rowspan)="\d+")*>$|^<\/t[hd]>$|^<a( data-id="[^"<>]*")? href="[^"<>]*"( data-id="[^"<>]*")?>$|^<\/a>$|^<img src="[^"<>]*"( alt="[^"<>]*")?( title="[^"<>]*")?>$|^<span data-type="inline-math" data-latex="[^"<>]*">$/i

/** Every HTML tag in the text outside code (inline code and fenced blocks). */
export function htmlTags(md: string): string[] {
  const outsideCode = md.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '')
  return outsideCode.match(/<\/?[a-zA-Z][^<>]*>/g) ?? []
}

/** The words of a text, for the loss check: Markdown signs and spacing do not count, every letter does. */
export function words(md: string): string {
  return md
    .replace(/\\(?=[!-/:-@[-`{-~])/g, '')
    .replace(/<[^<>]+>/g, ' ')
    .replace(/[*_~`#>|=\\[\]()!-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Blank-line runs outside fenced code become one blank line (the serializer adds extra ones around tables). */
function tidyBlankLines(md: string): string {
  const parts = md.split(/^(```[\s\S]*?^```)/m)
  return parts
    // whitespace-only lines are blank lines (Q-17)
    .map((p, i) => (i % 2 === 1 ? p : p.replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n')))
    .join('')
    .replace(/^\n+/, '')
    .replace(/\s+$/, '')
}

export type Canonical = { ok: true; text: string } | { ok: false; text: string; reason: string }

/**
 * The editor's form of a Markdown text. `ok: false` keeps the text as it is: the editor would lose something.
 * A trailing line break is not part of the form (item files end their text as the store writes them).
 */
export function canonical(md: string): Canonical {
  // an HTML comment is not a word but it is the writer's note (Q-01): such a text is left as it is
  if (/<!--/.test(md.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, ''))) return { ok: false, text: md, reason: 'comment' }
  // a two-space or backslash line break is a hard break on GitHub; the editor writes a plain new line (Q-04)
  if (/[^\s] {2,}\n|\\\n/.test(md)) return { ok: false, text: md, reason: 'hard-break' }
  // marks around an @ reference cannot be kept by the editor (Q-03)
  if (/[*_~]\[[A-Z][A-Z0-9_]*-[0-9A-Z]{6,7}\]\(#|\(#[A-Z][A-Z0-9_]*-[0-9A-Z]{6,7}\)[*_~]/.test(md)) return { ok: false, text: md, reason: 'marked-reference' }
  const unknown = htmlTags(md).filter((t) => !KNOWN_TAG.test(t) && !TABLE_TAG.test(t))
  if (unknown.length > 0) return { ok: false, text: md, reason: `html:${[...new Set(unknown)].slice(0, 3).join(' ')}` }
  if (/^\[\^[^\]]+\]:/m.test(md)) return { ok: false, text: md, reason: 'footnote' }
  let out: string
  try {
    const m = markdown()
    out = tidyBlankLines(m.serialize(m.parse(md)))
  } catch (e) {
    return { ok: false, text: md, reason: `parse:${e instanceof Error ? e.message : String(e)}` }
  }
  if (words(out) !== words(md)) return { ok: false, text: md, reason: 'words' }
  // the form must be stable: reading it again gives the same text
  try {
    const m = markdown()
    if (tidyBlankLines(m.serialize(m.parse(out))) !== out) return { ok: false, text: md, reason: 'unstable' }
  } catch {
    return { ok: false, text: md, reason: 'unstable' }
  }
  return { ok: true, text: out }
}

/** The document for the editor, and the Markdown back (the editor's own save path uses the same manager). */
export function parseMarkdown(md: string): ReturnType<MarkdownManager['parse']> {
  return markdown().parse(md)
}
export function serializeMarkdown(doc: Parameters<MarkdownManager['serialize']>[0]): string {
  return tidyBlankLines(markdown().serialize(doc))
}

/** The top-level Markdown blocks with their exact lines (the editor keeps untouched blocks as they were). */
export function markdownLexer(md: string): { type: string; raw: string }[] {
  return markdown().instance.lexer(md) as { type: string; raw: string }[]
}

/** A node as the editor's document holds it (every attribute filled in), so nodes compare by their JSON. */
export function normalizeNode(node: JSONContent): JSONContent {
  markdown()
  return schema!.nodeFromJSON(node).toJSON() as JSONContent
}

/** The editor's schema (for drawing a text outside the editor). */
export function richSchema(): Schema {
  markdown()
  return schema!
}
