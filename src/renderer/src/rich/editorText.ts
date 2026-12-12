// 1.1.0 Rich text (3a), the owner's R-03: "afterwards only edited lines change". The editor reads a text block by block
// (paragraph, list, table, heading…) and remembers each block's own lines. When it writes the text back, every block the
// user did not touch keeps its original lines byte for byte; only changed or new blocks are written in the editor's
// form. A block the editor cannot hold without loss becomes a grey raw block that is written back unchanged.
import type { JSONContent } from '@tiptap/core'
import { canonical, markdownLexer, normalizeNode, parseMarkdown, serializeMarkdown } from './canonical'

/** A node's key for finding it again: its JSON without the paragraph direction (the editor adds dir="auto" — R-10). */
const keyOf = (n: JSONContent): string =>
  JSON.stringify(n, (k, v: unknown) => {
    if (k !== 'attrs' || v === null || typeof v !== 'object') return v
    const rest = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([name]) => name !== 'dir'))
    return Object.keys(rest).length > 0 ? rest : undefined
  })

interface Block {
  /** The block's own lines in the original text (without the blank lines after it). */
  raw: string
  /** What followed the block in the original (blank lines), kept between two untouched blocks. */
  after: string
  /** Its nodes in the editor's document, as JSON strings (to find them again after edits). */
  keys: string[]
}

export interface LoadedText {
  /** The original text (what the file has). */
  original: string
  /** Whitespace before the first block. */
  lead: string
  blocks: Block[]
  /** The document for the editor. */
  doc: JSONContent
}

/** Reference-style link definitions (`[x]: https://…`) tie blocks together: such a text is read as one block. */
const LINK_DEFINITION = /^ {0,3}\[[^\]^][^\]]*\]:\s*\S/m

function blockNodes(raw: string): JSONContent[] {
  const c = canonical(raw)
  if (!c.ok) return [normalizeNode({ type: 'rawBlock', attrs: { raw } })]
  const nodes = (parseMarkdown(raw).content ?? []).map(normalizeNode)
  return nodes.length > 0 ? nodes : [normalizeNode({ type: 'rawBlock', attrs: { raw } })]
}

/** Splits a text into its top-level blocks (with their exact lines), or null when the pieces do not add up. */
function splitBlocks(md: string): { lead: string; parts: { raw: string; after: string }[] } | null {
  if (LINK_DEFINITION.test(md)) return null
  let tokens: { type: string; raw: string }[]
  try {
    tokens = markdownLexer(md)
  } catch {
    return null
  }
  let lead = ''
  const parts: { raw: string; after: string }[] = []
  for (const t of tokens) {
    if (t.type === 'space' || t.raw.trim() === '') {
      if (parts.length === 0) lead += t.raw
      else parts[parts.length - 1]!.after += t.raw
      continue
    }
    const body = t.raw.replace(/\s+$/, '')
    parts.push({ raw: body, after: t.raw.slice(body.length) })
  }
  return lead + parts.map((p) => p.raw + p.after).join('') === md ? { lead, parts } : null
}

/** Reads a text for the editor. */
export function loadText(md: string): LoadedText {
  const split = splitBlocks(md)
  const pieces = split ? split.parts : md.trim() === '' ? [] : [{ raw: md.replace(/\s+$/, ''), after: md.slice(md.replace(/\s+$/, '').length) }]
  const lead = split ? split.lead : ''
  const blocks: Block[] = []
  const content: JSONContent[] = []
  for (const p of pieces) {
    const nodes = blockNodes(p.raw)
    blocks.push({ raw: p.raw, after: p.after, keys: nodes.map(keyOf) })
    content.push(...nodes)
  }
  return { original: md, lead, blocks, doc: { type: 'doc', content: content.length > 0 ? content : [{ type: 'paragraph' }] } }
}

/** Longest common subsequence of two key lists: pairs of matching indexes, in order. */
function matchKeys(a: string[], b: string[]): Map<number, number> {
  const pairs = new Map<number, number>()
  // common start and end first (the usual edit touches one place), then the middle by table
  let s = 0
  for (; s < a.length && s < b.length && a[s] === b[s]; s++) pairs.set(s, s)
  let ea = a.length - 1
  let eb = b.length - 1
  for (; ea >= s && eb >= s && a[ea] === b[eb]; ea--, eb--) pairs.set(eb, ea)
  const n = ea - s + 1
  const m = eb - s + 1
  if (n > 0 && m > 0 && n * m <= 250_000) {
    const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = a[s + i] === b[s + j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!)
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (a[s + i] === b[s + j]) {
        pairs.set(s + j, s + i)
        i++
        j++
      } else if (L[i + 1]![j]! >= L[i]![j + 1]!) i++
      else j++
    }
  }
  return pairs // key: index in b (the edited document), value: index in a (the original nodes)
}

/**
 * The text to store for the edited document: untouched blocks keep their original lines and the blank lines between
 * them; changed and new blocks are written in the editor's form. No change at all gives the original text back.
 */
export function saveText(loaded: LoadedText, doc: JSONContent): string {
  // empty paragraphs at the end are not text (the editor keeps one after a list or table, so the caret can go there)
  const now = [...(doc.content ?? [])]
  while (now.length > 0 && now[now.length - 1]!.type === 'paragraph' && !now[now.length - 1]!.content?.length) now.pop()
  const nowKeys = now.map(keyOf)
  const origKeys: string[] = []
  const blockOf: number[] = []
  loaded.blocks.forEach((b, i) => b.keys.forEach((k) => (origKeys.push(k), blockOf.push(i))))
  const pairs = matchKeys(origKeys, nowKeys)
  // a block is untouched when all its nodes are found, one after another, in the edited document
  const firstNode: number[] = []
  origKeys.forEach((_k, i) => {
    if (firstNode[blockOf[i]!] === undefined) firstNode[blockOf[i]!] = i
  })
  const keptAt = new Map<number, number>() // index in `now` where an untouched block starts → block index
  const skip = new Set<number>()
  const whereNow = new Map<number, number>()
  for (const [j, o] of pairs) whereNow.set(o, j)
  loaded.blocks.forEach((b, bi) => {
    const start = firstNode[bi]!
    const at = whereNow.get(start)
    if (at === undefined) return
    for (let k = 0; k < b.keys.length; k++) if (pairs.get(at + k) !== start + k) return
    keptAt.set(at, bi)
    for (let k = 1; k < b.keys.length; k++) skip.add(at + k)
  })
  // pieces in order: an untouched block (its index) or a run of nodes to write
  const pieces: ({ block: number } | { nodes: JSONContent[] })[] = []
  for (let j = 0; j < now.length; j++) {
    if (skip.has(j)) continue
    const bi = keptAt.get(j)
    if (bi !== undefined) pieces.push({ block: bi })
    else {
      const last = pieces[pieces.length - 1]
      if (last && 'nodes' in last) last.nodes.push(now[j]!)
      else pieces.push({ nodes: [now[j]!] })
    }
  }
  // a text of only blank lines stays as it is while nothing is typed (Q-18)
  if (pieces.length === 0 && loaded.blocks.length === 0) return loaded.original.trim() === '' ? loaded.original : ''
  let out = ''
  pieces.forEach((p, i) => {
    const prev = pieces[i - 1]
    if (i === 0) out += 'block' in p && p.block === 0 ? loaded.lead : ''
    else if (prev && 'block' in prev && 'block' in p && p.block === prev.block + 1) out += loaded.blocks[prev.block]!.after
    else {
      // the original blank lines next to an untouched block, where they still separate two blocks
      const blank = (sep: string | undefined): string | null => (sep !== undefined && /\n[ \t]*\n/.test(sep) ? sep : null)
      const after = prev && 'block' in prev ? blank(loaded.blocks[prev.block]!.after) : null
      const before = 'block' in p && p.block > 0 ? blank(loaded.blocks[p.block - 1]!.after) : null
      // a deleted block takes its own blank lines with it: the next block keeps the ones before it
      out += (prev && 'block' in prev && 'block' in p ? (before ?? after) : (after ?? before)) ?? '\n\n'
    }
    out += 'block' in p ? loaded.blocks[p.block]!.raw : serializeMarkdown({ type: 'doc', content: p.nodes })
  })
  const last = pieces[pieces.length - 1]
  if (last && 'block' in last && last.block === loaded.blocks.length - 1) out += loaded.blocks[last.block]!.after
  return out
}
