import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { diffArrays } from 'diff'
import { T } from '../../../shared/text'
import { wordDiff } from '../lib/textDiff'
import { markdownLexer } from './canonical'
import { fillIn, markRanges, richHtml } from './staticRender'

type Row = { kind: 'same'; text: string } | { kind: 'removed'; text: string } | { kind: 'added'; text: string } | { kind: 'change'; before: string; after: string }

/** The top-level blocks of a text (paragraphs, lists, tables…), each as its own lines. */
function blocks(md: string): string[] {
  if (!md.trim()) return []
  try {
    return markdownLexer(md)
      .filter((t) => t.type !== 'space' && t.raw.trim() !== '')
      .map((t) => t.raw.replace(/\s+$/, ''))
  } catch {
    return [md]
  }
}

/** Old and new blocks side by side: same, removed, added, or changed (a removed block followed by an added one). */
export function compareBlocks(before: string, after: string): Row[] {
  const rows: Row[] = []
  const parts = diffArrays(blocks(before), blocks(after))
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!
    const next = parts[i + 1]
    if (p.removed && next?.added) {
      const n = Math.min(p.value.length, next.value.length)
      for (let k = 0; k < n; k++) rows.push({ kind: 'change', before: p.value[k]!, after: next.value[k]! })
      for (const text of p.value.slice(n)) rows.push({ kind: 'removed', text })
      for (const text of next.value.slice(n)) rows.push({ kind: 'added', text })
      i++
    } else for (const text of p.value) rows.push({ kind: p.added ? 'added' : p.removed ? 'removed' : 'same', text })
  }
  return rows
}

/** Character ranges of the marked segments. */
const ranges = (segs: { text: string; mark: boolean }[]): [number, number][] => {
  const out: [number, number][] = []
  let at = 0
  for (const s of segs) {
    if (s.mark && s.text.trim()) out.push([at, at + s.text.length])
    at += s.text.length
  }
  return out
}

/** One side of one block, drawn in the editor's look; changed words marked when `marks` is given. */
function Side(props: { md: string | null; side: 'old' | 'new'; changed: boolean; marks?: [number, number][] }) {
  const box = useRef<HTMLDivElement>(null)
  const html = useMemo(() => (props.md === null ? '' : richHtml(props.md)), [props.md])
  useEffect(() => {
    if (!box.current) return
    // the marks first: they were found on this drawn text, before equations and titles are filled in (Q-05)
    if (props.marks) markRanges(box.current, props.marks, `diff__mark diff__mark--${props.side}`)
    fillIn(box.current)
  }, [html, props.marks, props.side])
  // not by colour alone (UX-01): a changed side is named for screen readers and carries a − / + sign
  const name = props.side === 'old' ? T.change.before : T.change.after
  if (props.md === null) return <div className="rich-diff__cell rich-diff__cell--blank" role="cell" aria-label={T.richText.compareNone(name)} />
  return (
    <div className={`rich-diff__cell${props.changed ? ` diff__src--${props.side} rich-diff__cell--changed` : ''}`} role="cell" aria-label={props.changed ? T.richText.compareChanged(name) : undefined}>
      {props.changed && (
        <span className="rich-diff__sign" aria-hidden="true">
          {props.side === 'old' ? '−' : '+'}
        </span>
      )}
      <div ref={box} className="markdown" dir="auto" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}

function ChangedRow(props: { before: string; after: string; sides: 'old' | 'new' | 'both' }) {
  // the changed words are found on the drawn text (what the reader sees), not on the Markdown signs
  const marks = useMemo(() => {
    const el = document.createElement('div')
    el.innerHTML = richHtml(props.before)
    const a = el.textContent ?? ''
    el.innerHTML = richHtml(props.after)
    const w = wordDiff(a, el.textContent ?? '')
    return { left: ranges(w.left), right: ranges(w.right) }
  }, [props.before, props.after])
  return (
    <div className="rich-diff__row rich-diff__row--change" role="row">
      {props.sides !== 'new' && <Side md={props.before} side="old" changed marks={marks.left} />}
      {props.sides !== 'old' && <Side md={props.after} side="new" changed marks={marks.right} />}
    </div>
  )
}

/**
 * The Changes view's Text, formatted (R-09): old on the left, new on the right, block by block, the changed words
 * marked; unchanged blocks folded as in the Markdown view. Pictures show side by side.
 */
export function RichCompare(props: { before: string; after: string; sides: 'old' | 'new' | 'both' }) {
  const rows = useMemo(() => compareBlocks(props.sides === 'new' ? '' : props.before, props.sides === 'old' ? '' : props.after), [props.before, props.after, props.sides])
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set())
  const out: ReactNode[] = []
  const row = (r: Row, key: string): ReactNode =>
    r.kind === 'change' ? (
      <ChangedRow key={key} before={r.before} after={r.after} sides={props.sides} />
    ) : (
      <div key={key} className={`rich-diff__row rich-diff__row--${r.kind}`} role="row">
        {props.sides !== 'new' && <Side md={r.kind === 'added' ? null : r.text} side="old" changed={r.kind === 'removed'} />}
        {props.sides !== 'old' && <Side md={r.kind === 'removed' ? null : r.text} side="new" changed={r.kind === 'added'} />}
      </div>
    )
  // runs of more than three unchanged blocks are folded, keeping one block of context on each side
  for (let i = 0; i < rows.length; i++) {
    let j = i
    while (j < rows.length && rows[j]!.kind === 'same') j++
    const run = j - i
    if (run > 3 && !open.has(i)) {
      const keepStart = i > 0 ? 1 : 0
      const keepEnd = j < rows.length ? 1 : 0
      for (let k = i; k < i + keepStart; k++) out.push(row(rows[k]!, String(k)))
      const hidden = run - keepStart - keepEnd
      const at = i
      out.push(
        <div key={`fold-${i}`} className="rich-diff__row rich-diff__row--fold" role="row">
          <span role="cell">
            <button type="button" className="link-btn diff__unfold" onClick={() => setOpen((s) => new Set(s).add(at))}>
              {T.richText.unfoldParts(hidden)}
            </button>
          </span>
        </div>
      )
      for (let k = j - keepEnd; k < j; k++) out.push(row(rows[k]!, String(k)))
      i = j - 1
    } else if (run > 0) {
      for (let k = i; k < j; k++) out.push(row(rows[k]!, String(k)))
      i = j - 1
    } else out.push(row(rows[i]!, String(i)))
  }
  return <div className={`rich-diff rich-diff--${props.sides}`}>{out}</div>
}
