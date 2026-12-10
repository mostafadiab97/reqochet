// 1.1.0 Rich text (3a): a text shown formatted outside the editor (the Changes view's compare, R-09), with the same
// look as the editor. The HTML comes from the editor's own schema, so only what the editor knows is drawn (no foreign
// HTML, no script); pictures, equations, diagrams and @ references are filled in afterwards by `fillIn`.
import { getHTMLFromFragment } from '@tiptap/core'
import katex from 'katex'
import { T } from '../../../shared/text'
import { normalizeNode, parseMarkdown, richSchema } from './canonical'
import { renderDiagram } from './diagrams'
import { PICTURE_LINK } from './extensions'

/** A Markdown text (or one block of it) as HTML in the editor's look. */
export function richHtml(md: string): string {
  try {
    const doc = normalizeNode(parseMarkdown(md))
    return getHTMLFromFragment(richSchema().nodeFromJSON(doc).content, richSchema())
  } catch {
    const p = document.createElement('p')
    p.textContent = md
    return p.outerHTML
  }
}

const titles = new Map<string, Promise<string | null>>()

/** Fills in what plain HTML cannot hold: project pictures, equations, diagrams, the titles of @ references. */
export function fillIn(root: HTMLElement): void {
  for (const img of root.querySelectorAll<HTMLImageElement>('img')) {
    // richHtml already turns every other address into a note (SEC-110-02); this check stays as a second guard
    const src = img.getAttribute('src') ?? ''
    if (!PICTURE_LINK.test(src)) {
      const note = document.createElement('span')
      note.className = 'image-blocked'
      note.textContent = T.richText.imageBlocked(img.alt || src)
      img.replaceWith(note)
      continue
    }
    img.removeAttribute('src')
    img.className = 'rich__picture'
    void window.reqochet.readPicture(src).then((url) => {
      if (url) img.src = url
      else img.classList.add('rich__picture--missing')
    })
  }
  for (const el of root.querySelectorAll<HTMLElement>('[data-type="inline-math"], [data-type="block-math"]')) {
    const latex = el.getAttribute('data-latex') ?? ''
    try {
      katex.render(latex, el, { throwOnError: false, displayMode: el.dataset['type'] === 'block-math' })
    } catch {
      el.textContent = latex
    }
  }
  for (const code of root.querySelectorAll<HTMLElement>('pre > code.language-mermaid')) {
    const picture = document.createElement('div')
    picture.className = 'rich__diagram-picture'
    code.parentElement!.before(picture)
    void renderDiagram(code.textContent ?? '', picture)
  }
  for (const a of root.querySelectorAll<HTMLElement>('a.item-ref[data-id]')) {
    const id = a.dataset['id'] ?? ''
    a.removeAttribute('href')
    let t = titles.get(id)
    if (!t) {
      t = window.reqochet.getItem(id).then(
        (d) => (d ? d.item.title : null),
        () => null
      )
      titles.set(id, t)
    }
    void t.then((title) => {
      // an answer "not found" is not kept: the item may be made later (Q-08)
      if (title === null) titles.delete(id)
      if (title === null) a.classList.add('item-ref--missing')
      else a.textContent = title || id
    })
  }
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (!/^(https:|mailto:)/i.test(a.getAttribute('href') ?? '')) a.removeAttribute('href')
  }
}

/** Marks character ranges of an element's text (the changed words of a compare) without touching its structure. */
export function markRanges(root: HTMLElement, ranges: [number, number][], className: string): void {
  if (ranges.length === 0) return
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const texts: { node: Text; start: number }[] = []
  let at = 0
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    texts.push({ node: n as Text, start: at })
    at += (n as Text).data.length
  }
  for (const { node, start } of texts.reverse()) {
    const end = start + node.data.length
    for (const [a, b] of [...ranges].reverse()) {
      const from = Math.max(a, start)
      const to = Math.min(b, end)
      if (from >= to) continue
      const piece = node.splitText(from - start)
      piece.splitText(to - from)
      const mark = document.createElement('mark')
      mark.className = className
      piece.replaceWith(mark)
      mark.append(piece)
    }
  }
}
