import { inflateSync } from 'node:zlib'

/**
 * Joins the PDF parts Chromium printed into one PDF, byte by byte (1.0.4).
 *
 * Why not pdf-lib: it turns every object of every part into JavaScript objects and writes them all again — on the
 * owner's PC joining 22 parts took 6 s and saving 25 s (of a 47 s export). Here each part's objects are copied as
 * they are: only the small dictionaries are read (to give the objects new numbers), streams (page contents, fonts,
 * images) are copied without being looked at. Chromium (Skia) writes plain PDFs (classic cross-reference table, no
 * object streams); anything else makes `joinPdfParts` throw, and the caller falls back to pdf-lib.
 *
 * What it does, as the pdf-lib join did: one page tree (each part's tree hangs under a new root), one list of named
 * destinations (an ID's destination comes from the part whose item section holds it), the document's title and
 * language, and the footer "Page 3 of 120" drawn on every page from pieces Chromium printed once (the sheet).
 */

// ---------- a small PDF object reader (dictionaries, arrays, references; everything else kept as written)

type Val = { k: 'ref'; n: number } | { k: 'arr'; v: Val[] } | { k: 'dict'; v: Map<string, Val> } | { k: 'raw'; s: string }
type Dict = Map<string, Val>

const WS = new Set([0, 9, 10, 12, 13, 32])
const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)))

class Reader {
  i = 0
  constructor(readonly s: string) {}

  ws(): void {
    const s = this.s
    for (;;) {
      const c = s.charCodeAt(this.i)
      if (WS.has(c)) this.i++
      else if (c === 37) {
        // a comment runs to the end of the line
        while (this.i < s.length && s[this.i] !== '\n' && s[this.i] !== '\r') this.i++
      } else return
    }
  }

  token(): string {
    const start = this.i
    while (this.i < this.s.length) {
      const c = this.s.charCodeAt(this.i)
      if (WS.has(c) || DELIM.has(c)) break
      this.i++
    }
    return this.s.slice(start, this.i)
  }

  depth = 0

  value(): Val {
    // SEC-104-06: no deeper nesting than a real PDF has (Chromium's are a few levels)
    if (++this.depth > 200) throw new Error('PDF: nested too deeply')
    try {
      return this.valueAt()
    } finally {
      this.depth--
    }
  }

  private valueAt(): Val {
    this.ws()
    const s = this.s
    const c = s[this.i]
    if (c === '<' && s[this.i + 1] === '<') {
      this.i += 2
      const v: Dict = new Map()
      for (;;) {
        this.ws()
        if (s[this.i] === '>' && s[this.i + 1] === '>') {
          this.i += 2
          return { k: 'dict', v }
        }
        if (s[this.i] !== '/') throw new Error(`PDF: a name expected at ${this.i}`)
        this.i++
        const key = `/${this.token()}`
        v.set(key, this.value())
      }
    }
    if (c === '<') {
      const end = s.indexOf('>', this.i)
      if (end < 0) throw new Error('PDF: unterminated hex string')
      const raw = s.slice(this.i, end + 1)
      this.i = end + 1
      return { k: 'raw', s: raw }
    }
    if (c === '[') {
      this.i++
      const v: Val[] = []
      for (;;) {
        this.ws()
        if (s[this.i] === ']') {
          this.i++
          return { k: 'arr', v }
        }
        if (this.i >= s.length) throw new Error('PDF: unterminated array')
        v.push(this.value())
      }
    }
    if (c === '(') {
      const start = this.i
      let depth = 0
      for (; this.i < s.length; this.i++) {
        const ch = s[this.i]
        if (ch === '\\') this.i++
        else if (ch === '(') depth++
        else if (ch === ')' && --depth === 0) break
      }
      this.i++
      return { k: 'raw', s: s.slice(start, this.i) }
    }
    if (c === '/') {
      this.i++
      return { k: 'raw', s: `/${this.token()}` }
    }
    const t = this.token()
    if (t === '') throw new Error(`PDF: unexpected "${c ?? 'end'}" at ${this.i}`)
    // "12 0 R" is a reference
    if (/^\d+$/.test(t)) {
      const back = this.i
      this.ws()
      const g = this.token()
      if (/^\d+$/.test(g)) {
        this.ws()
        if (s[this.i] === 'R' && (this.i + 1 >= s.length || WS.has(s.charCodeAt(this.i + 1)) || DELIM.has(s.charCodeAt(this.i + 1)))) {
          this.i++
          return { k: 'ref', n: Number(t) }
        }
      }
      this.i = back
    }
    return { k: 'raw', s: t }
  }
}

interface PdfObject {
  value: Val
  /** The stream's bytes exactly as stored (still compressed), when the object is a stream. */
  stream?: Uint8Array
}

interface ParsedPdf {
  objects: Map<number, PdfObject>
  root: number
  /** Page object numbers in reading order. */
  pages: number[]
  /** The catalog's page tree root. */
  pagesRoot: number
  /** The document information dictionary (title, creator), when there is one. */
  info?: number
}

const num = (v: Val | undefined): number | undefined => (v?.k === 'raw' && /^-?[\d.]+$/.test(v.s) ? Number(v.s) : undefined)

/** Reads a PDF with a classic cross-reference table (what Chromium writes). Throws on anything else. */
export function parsePdf(bytes: Uint8Array): ParsedPdf {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const s = buf.toString('latin1')
  const sx = s.lastIndexOf('startxref')
  if (sx < 0) throw new Error('PDF: no startxref')
  const xrefAt = Number(/startxref\s+(\d+)/.exec(s.slice(sx))?.[1])
  if (s.slice(xrefAt, xrefAt + 4) !== 'xref') throw new Error('PDF: not a classic cross-reference table')
  const offsets = new Map<number, number>()
  const r = new Reader(s)
  r.i = xrefAt + 4
  for (;;) {
    r.ws()
    const first = r.token()
    if (first === 'trailer') break
    r.ws()
    const count = Number(r.token())
    // SEC-104-06: a count the file cannot hold is refused before the loop
    if (!/^\d+$/.test(first) || !Number.isInteger(count) || count < 0 || r.i + count * 20 > s.length) throw new Error('PDF: broken cross-reference table')
    r.ws()
    for (let k = 0; k < count; k++) {
      const line = s.slice(r.i, r.i + 20)
      if (line[17] === 'n') offsets.set(Number(first) + k, Number(line.slice(0, 10)))
      r.i += 20
    }
  }
  const trailer = r.value()
  if (trailer.k !== 'dict') throw new Error('PDF: no trailer')
  if (trailer.v.has('/Prev') || trailer.v.has('/Encrypt')) throw new Error('PDF: updated or encrypted file')
  const rootRef = trailer.v.get('/Root')
  if (rootRef?.k !== 'ref') throw new Error('PDF: no catalog')

  const objects = new Map<number, PdfObject>()
  const lengthOf = (v: Val | undefined): number => {
    if (v?.k === 'ref') {
      const at = offsets.get(v.n)
      if (at === undefined) throw new Error('PDF: missing stream length')
      const lr = new Reader(s)
      lr.i = at
      lr.ws(); lr.token(); lr.ws(); lr.token(); lr.ws(); lr.token() // "n g obj"
      return num(lr.value()) ?? NaN
    }
    return num(v) ?? NaN
  }
  for (const [n, at] of offsets) {
    const or = new Reader(s)
    or.i = at
    or.ws()
    if (Number(or.token()) !== n) throw new Error(`PDF: object ${n} not where the table says`)
    or.ws(); or.token(); or.ws()
    if (or.token() !== 'obj') throw new Error(`PDF: object ${n} has no "obj"`)
    const value = or.value()
    or.ws()
    if (value.k === 'dict' && s.startsWith('stream', or.i)) {
      let p = or.i + 6
      if (s[p] === '\r') p++
      if (s[p] === '\n') p++
      const length = lengthOf(value.v.get('/Length'))
      if (!Number.isInteger(length) || length < 0 || p + length > buf.length) throw new Error(`PDF: bad stream length in object ${n}`)
      // CR104-03: the stream must end where its length says (otherwise the slower pdf-lib join takes over)
      let e = p + length
      while (e < s.length && (s[e] === '\r' || s[e] === '\n' || s[e] === ' ')) e++
      if (!s.startsWith('endstream', e)) throw new Error(`PDF: stream of object ${n} does not end where its length says`)
      objects.set(n, { value, stream: buf.subarray(p, p + length) })
    } else objects.set(n, { value })
  }

  const catalog = objects.get(rootRef.n)?.value
  const pagesRef = catalog?.k === 'dict' ? catalog.v.get('/Pages') : undefined
  if (pagesRef?.k !== 'ref') throw new Error('PDF: no page tree')
  const pages: number[] = []
  const seen = new Set<number>()
  const walk = (n: number, depth: number): void => {
    const node = objects.get(n)?.value
    // SEC-104-06: each node once (a tree whose kids repeat would take exponential work)
    if (node?.k !== 'dict' || depth > 64 || seen.has(n)) throw new Error('PDF: broken page tree')
    seen.add(n)
    const type = node.v.get('/Type')
    if (type?.k === 'raw' && type.s === '/Page') pages.push(n)
    else {
      const kids = node.v.get('/Kids')
      if (kids?.k !== 'arr') throw new Error('PDF: page tree node without kids')
      for (const kid of kids.v) if (kid.k === 'ref') walk(kid.n, depth + 1)
    }
  }
  walk(pagesRef.n, 0)
  const infoRef = trailer.v.get('/Info')
  return { objects, root: rootRef.n, pages, pagesRoot: pagesRef.n, info: infoRef?.k === 'ref' ? infoRef.n : undefined }
}

/** The height of a page (its MediaBox, inherited if need be), or null when it cannot be read (CR104-02). */
export function pageHeight(bytes: Uint8Array, index = 0): number | null {
  try {
    const pdf = parsePdf(bytes)
    const page = pdf.pages[index] === undefined ? undefined : pdf.objects.get(pdf.pages[index])?.value
    const box = page?.k === 'dict' ? inherited(page.v, '/MediaBox', pdf.objects) : undefined
    const top = box?.k === 'arr' ? num(box.v[3]) : undefined
    const bottom = box?.k === 'arr' ? num(box.v[1]) : undefined
    return top !== undefined && bottom !== undefined ? top - bottom : null
  } catch {
    return null
  }
}

/** "/REQ#2D1" → "REQ-1": a name as text (#xx is a byte). */
const decodeName = (raw: string): string => Buffer.from(raw.slice(1).replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8')

/** A text string the way PDF readers take any language: UTF-16BE with a byte-order mark, in hex. */
const textString = (text: string): string => {
  let hex = 'FEFF'
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${hex}>`
}

// ---------- the writer

class Writer {
  chunks: Buffer[] = []
  pos = 0
  offsets: number[] = []

  put(b: Buffer | string): void {
    const chunk = typeof b === 'string' ? Buffer.from(b, 'latin1') : b
    this.chunks.push(chunk)
    this.pos += chunk.length
  }

  object(n: number, body: string, stream?: Uint8Array): void {
    this.offsets[n] = this.pos
    if (stream) {
      this.put(`${n} 0 obj\n${body}\nstream\n`)
      this.put(Buffer.from(stream.buffer, stream.byteOffset, stream.byteLength))
      this.put('\nendstream\nendobj\n')
    } else this.put(`${n} 0 obj\n${body}\nendobj\n`)
  }
}

/** Writes a value with each reference renumbered (`map`); a reference to an object that is not copied becomes null. */
function serialize(v: Val, map: (n: number) => number | undefined): string {
  switch (v.k) {
    case 'raw':
      return v.s
    case 'ref': {
      const m = map(v.n)
      return m === undefined ? 'null' : `${m} 0 R`
    }
    case 'arr':
      return `[${v.v.map((x) => serialize(x, map)).join(' ')}]`
    case 'dict': {
      let out = '<<'
      for (const [key, x] of v.v) out += `${key} ${serialize(x, map)}\n`
      return `${out}>>`
    }
  }
}

/** A page attribute, from the page or (PDF's inheritance) from the nearest page-tree node above it that has it. */
function inherited(page: Dict, key: string, objects: Map<number, PdfObject>): Val | undefined {
  let node: Dict | undefined = page
  for (let k = 0; node && k < 64; k++) {
    const v = node.get(key)
    if (v) return v
    const parent: Val | undefined = node.get('/Parent')
    const p: Val | undefined = parent?.k === 'ref' ? objects.get(parent.n)?.value : undefined
    node = p?.k === 'dict' ? p.v : undefined
  }
  return undefined
}

/** Collects the objects `v` refers to, directly or through other objects. */
function reachable(v: Val, objects: Map<number, PdfObject>, seen: Set<number>): void {
  if (v.k === 'ref') {
    if (seen.has(v.n)) return
    seen.add(v.n)
    const o = objects.get(v.n)
    if (o) reachable(o.value, objects, seen)
  } else if (v.k === 'arr') for (const x of v.v) reachable(x, objects, seen)
  else if (v.k === 'dict') for (const x of v.v.values()) reachable(x, objects, seen)
}

export interface Footer {
  /** The page-number sheet Chromium printed: one piece per page — before, between, after, then the digits 0–9. */
  sheet: Uint8Array
  /** Each piece's box on its sheet page, in PDF points from the page's bottom-left corner: [left, bottom, right, top]. */
  boxes: ([number, number, number, number] | null)[]
  /** Right-to-left language: the words go from the right, the digits of each number still left to right. */
  rtl: boolean
  /** The footer's baseline height on the page, in points. */
  y: number
}

export interface JoinOptions {
  title?: string
  lang?: string
  footer?: Footer
}

/**
 * Joins Chromium's printed parts (in order) into one PDF. `parts` are the parts' HTML: a named destination is taken
 * from the part whose `<section class="item" id="…">` holds that ID (a part also lists IDs it only links to).
 */
export function joinPdfParts(printed: readonly Uint8Array[], parts: readonly string[], options: JoinOptions = {}): { pdf: Uint8Array; pages: number } {
  const parsed = printed.map(parsePdf)
  const w = new Writer()
  let next = 1
  const rootPages = next++
  const catalog = next++
  const info = next++
  w.put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')

  // footer pieces: each a form object made from its sheet page (its content, its resources), cut to its box
  const glyphs: ({ ref: number; width: number } | null)[] = []
  let qOpen = 0
  if (options.footer) {
    const sheet = parsePdf(options.footer.sheet)
    const forms: { ref: number; page: Dict; box: [number, number, number, number] }[] = []
    for (const [k, box] of options.footer.boxes.entries()) {
      const pageNum = sheet.pages[k]
      const page = pageNum === undefined ? undefined : sheet.objects.get(pageNum)?.value
      if (!box || page?.k !== 'dict' || box[2] <= box[0]) {
        glyphs.push(null)
        continue
      }
      const ref = next++
      glyphs.push({ ref, width: box[2] - box[0] })
      forms.push({ ref, page: page.v, box })
    }
    // only what the pieces use (fonts, graphics states) is copied from the sheet
    const used = new Set<number>()
    for (const f of forms) {
      const res = inherited(f.page, '/Resources', sheet.objects)
      if (res) reachable(res, sheet.objects, used)
    }
    const map = new Map<number, number>()
    for (const n of used) map.set(n, next++)
    const m = (n: number): number | undefined => map.get(n)
    for (const n of used) {
      const o = sheet.objects.get(n)
      if (o) w.object(map.get(n)!, serialize(o.value, m), o.stream)
    }
    for (const f of forms) {
      const contents = f.page.get('/Contents')
      const list = contents?.k === 'arr' ? contents.v : contents ? [contents] : []
      const streams = list.map((c) => (c.k === 'ref' ? sheet.objects.get(c.n) : undefined)).filter((o): o is PdfObject => !!o?.stream)
      let data: Uint8Array
      let filter = ''
      const only = streams.length === 1 ? streams[0] : undefined
      if (only?.value.k === 'dict' && only.stream) {
        // one content stream (what Chromium writes): its bytes as they are, with their filter
        data = only.stream
        const f1 = only.value.v.get('/Filter')
        const parms = only.value.v.get('/DecodeParms')
        if (f1) filter += `/Filter ${serialize(f1, m)}\n`
        if (parms) filter += `/DecodeParms ${serialize(parms, m)}\n`
      } else {
        data = Buffer.concat(
          streams.map((o) => {
            const f1 = o.value.k === 'dict' ? o.value.v.get('/Filter') : undefined
            if (!f1) return Buffer.from(o.stream!)
            if (f1.k === 'raw' && f1.s === '/FlateDecode') return Buffer.concat([inflateSync(o.stream!), Buffer.from('\n')])
            throw new Error('PDF: unexpected filter in the page-number sheet')
          })
        )
      }
      const [l, b, r, t] = f.box
      const res = inherited(f.page, '/Resources', sheet.objects)
      w.object(
        f.ref,
        `<</Type /XObject\n/Subtype /Form\n/BBox [${l} ${b} ${r} ${t}]\n/Matrix [1 0 0 1 ${-l} ${-b}]\n${res ? `/Resources ${serialize(res, m)}\n` : ''}${filter}/Length ${data.byteLength}>>`,
        data
      )
    }
    // the page's own drawing is put inside q … Q, so the footer starts from a clean state
    qOpen = next++
    w.object(qOpen, `<</Length 2>>`, Buffer.from('q\n'))
  }

  const total = parsed.reduce((n, p) => n + p.pages.length, 0)
  const pageRefs: number[] = []
  const dests = new Map<string, { raw: string; page: number; at: string; owned: boolean }>()
  const partRoots: number[] = []
  const footerOf = (index: number, width: number): string => {
    const f = options.footer
    if (!f) return ''
    const digits = (n: number) => [...String(n)].map((d) => glyphs[3 + Number(d)] ?? null)
    const logical = [glyphs[0] ?? null, ...digits(index + 1), glyphs[1] ?? null, ...digits(total), glyphs[2] ?? null]
    const visual = f.rtl ? [glyphs[2] ?? null, ...digits(total), glyphs[1] ?? null, ...digits(index + 1), glyphs[0] ?? null] : logical
    const shown = visual.filter((g): g is NonNullable<typeof g> => g !== null)
    let x = (width - shown.reduce((s, g) => s + g.width, 0)) / 2
    let out = 'Q\n'
    for (const g of shown) {
      out += `q 1 0 0 1 ${x.toFixed(3)} ${f.y.toFixed(3)} cm /RqPg${g.ref} Do Q\n`
      x += g.width
    }
    return out
  }

  for (const [k, part] of parsed.entries()) {
    const catalogDict = part.objects.get(part.root)?.value
    const destsVal = catalogDict?.k === 'dict' ? catalogDict.v.get('/Dests') : undefined
    const skip = new Set([part.root])
    if (destsVal?.k === 'ref') skip.add(destsVal.n)
    if (part.info !== undefined) skip.add(part.info)
    const map = new Map<number, number>()
    for (const n of part.objects.keys()) if (!skip.has(n)) map.set(n, next++)
    const m = (n: number): number | undefined => map.get(n)
    const pageIndex = new Map(part.pages.map((n, i) => [n, pageRefs.length + i]))
    for (const n of part.pages) pageRefs.push(map.get(n)!)
    partRoots.push(map.get(part.pagesRoot)!)

    for (const [n, o] of part.objects) {
      const to = map.get(n)
      if (to === undefined) continue
      let value = o.value
      if (n === part.pagesRoot && value.k === 'dict') {
        // the part's page tree hangs under the joined document's root
        value = { k: 'dict', v: new Map(value.v).set('/Parent', { k: 'ref', n: -1 }) }
      } else if (options.footer && pageIndex.has(n) && value.k === 'dict') value = stampPage(value.v, pageIndex.get(n)!, part.objects)
      w.object(to, serialize(value, (r) => (r === -1 ? rootPages : r < -1 ? -r - 2 : m(r))), o.stream)
    }

    // named destinations: taken from the part that owns the item
    const own = new Set([...(parts[k] ?? '').matchAll(/<section class="item" id="([^"]+)"/g)].map((x) => x[1]))
    const list = destsVal?.k === 'ref' ? part.objects.get(destsVal.n)?.value : destsVal
    if (list?.k === 'dict') {
      for (const [key, value] of list.v) {
        const name = decodeName(key)
        const owned = own.has(name)
        if (dests.get(name)?.owned && !owned) continue
        const dest = value.k === 'ref' ? part.objects.get(value.n)?.value : value
        if (dest?.k !== 'arr' || dest.v[0]?.k !== 'ref') continue
        const index = pageIndex.get(dest.v[0].n)
        // the position on the page (/XYZ left top zoom) is plain numbers: copied as they are
        if (index !== undefined && (owned || !dests.has(name))) dests.set(name, { raw: key, page: index, at: dest.v.slice(1).map((x) => serialize(x, m)).join(' '), owned })
      }
    }
  }

  /** A page with the footer: its drawing inside q … Q, then the pieces; the pieces join its resources. */
  function stampPage(page: Dict, index: number, objects: Map<number, PdfObject>): Val {
    const out = new Map(page)
    const contents = page.get('/Contents')
    const stamp = next++
    const box = inherited(page, '/MediaBox', objects)
    const width = box?.k === 'arr' ? (num(box.v[2]) ?? 595.92) - (num(box.v[0]) ?? 0) : 595.92
    const body = Buffer.from(footerOf(index, width), 'latin1')
    w.object(stamp, `<</Length ${body.byteLength}>>`, body)
    // -n-2 marks an object number of the joined file (not of the part)
    const own = (n: number): Val => ({ k: 'ref', n: -n - 2 })
    out.set('/Contents', { k: 'arr', v: [own(qOpen), ...(contents?.k === 'arr' ? contents.v : contents ? [contents] : []), own(stamp)] })
    // CR104-01: resources may be inherited from the page tree; then they are looked up there
    const resVal = inherited(page, '/Resources', objects)
    const res = resVal?.k === 'ref' ? objects.get(resVal.n)?.value : resVal
    const resDict: Dict = res?.k === 'dict' ? new Map(res.v) : new Map()
    const xo = resDict.get('/XObject')
    const xoDict = xo?.k === 'ref' ? objects.get(xo.n)?.value : xo
    const merged: Dict = xoDict?.k === 'dict' ? new Map(xoDict.v) : new Map()
    for (const g of glyphs) if (g) merged.set(`/RqPg${g.ref}`, own(g.ref))
    resDict.set('/XObject', { k: 'dict', v: merged })
    out.set('/Resources', { k: 'dict', v: resDict })
    return { k: 'dict', v: out }
  }

  w.object(rootPages, `<</Type /Pages\n/Count ${total}\n/Kids [${partRoots.map((n) => `${n} 0 R`).join(' ')}]>>`)
  let destBody = '<<'
  for (const d of dests.values()) {
    const page = pageRefs[d.page]
    if (page !== undefined) destBody += `${d.raw} [${page} 0 R ${d.at}]\n`
  }
  const lang = options.lang ? `/Lang ${textString(options.lang)}\n` : ''
  w.object(catalog, `<</Type /Catalog\n/Pages ${rootPages} 0 R\n/Dests ${destBody}>>\n${lang}/ViewerPreferences <</DisplayDocTitle true>>>>`)
  w.object(info, `<<${options.title ? `/Title ${textString(options.title)}\n` : ''}/Creator (reqochet)\n/Producer (Chromium, joined by reqochet)>>`)

  const xref = w.pos
  let table = `xref\n0 ${next}\n0000000000 65535 f \n`
  for (let n = 1; n < next; n++) {
    const at = w.offsets[n]
    table += at === undefined ? '0000000000 65535 f \n' : `${String(at).padStart(10, '0')} 00000 n \n`
  }
  w.put(`${table}trailer\n<</Size ${next}\n/Root ${catalog} 0 R\n/Info ${info} 0 R>>\nstartxref\n${xref}\n%%EOF\n`)
  return { pdf: Buffer.concat(w.chunks, w.pos), pages: total }
}
