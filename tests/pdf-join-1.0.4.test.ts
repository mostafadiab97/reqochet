// 1.0.4: the byte-level PDF join (src/main/pdfJoin.ts) — pages, named destinations, title, language, footer pieces.
// Real Chromium parts are checked in the doc-export e2e scenario and with tools/print-parts.mjs on the sandbox.
import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream } from 'pdf-lib'
import { joinPdfParts, parsePdf } from '../src/main/pdfJoin'

/** A part like Chromium's: plain cross-reference table, named destinations in the catalog's /Dests. */
async function part(pages: number, ids: string[], label: string, objectStreams = false): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < pages; i++) doc.addPage([595.92, 842.88]).drawText(`${label} page ${i + 1}`, { x: 50, y: 700, font, size: 12 })
  const dests = doc.context.obj({})
  ids.forEach((id, k) => dests.set(PDFName.of(id), doc.context.obj([doc.getPage(k % pages).ref, 'XYZ', 0, 800 - k, 0])))
  doc.catalog.set(PDFName.of('Dests'), doc.context.register(dests))
  return doc.save({ useObjectStreams: objectStreams })
}

const html = (ids: string[]): string => ids.map((id) => `<section class="item" id="${id}">`).join('')

async function footerSheet(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const piece of ['Page ', ' of ', '', ...'0123456789']) doc.addPage([595.92, 842.88]).drawText(piece || ' ', { x: 0, y: 832, font, size: 8 })
  return doc.save({ useObjectStreams: false })
}

const destOf = (doc: PDFDocument, name: string): { page: number; top: number } | undefined => {
  const list = doc.catalog.lookup(PDFName.of('Dests'), PDFDict)
  const d = list.lookup(PDFName.of(name), PDFArray) as PDFArray | undefined
  if (!d) return undefined
  const refs = doc.getPages().map((p) => p.ref.toString())
  return { page: refs.indexOf(String(d.get(0))), top: Number(String(d.get(3))) }
}

describe('joinPdfParts (1.0.4)', () => {
  it('joins the pages in order and takes each destination from the part that owns the item', async () => {
    // part A owns A1, A2 and only links to B1 (its stand-in); part B owns B1
    const a = await part(3, ['A1', 'A2', 'B1'], 'A')
    const b = await part(2, ['B1', 'B2'], 'B')
    const { pdf, pages } = joinPdfParts([a, b], [html(['A1', 'A2']), html(['B1', 'B2'])], { title: 'Spec — Ünïcode', lang: 'de' })
    expect(pages).toBe(5)
    const doc = await PDFDocument.load(pdf)
    expect(doc.getPageCount()).toBe(5)
    expect(destOf(doc, 'A2')).toEqual({ page: 1, top: 799 })
    expect(destOf(doc, 'B1')).toEqual({ page: 3, top: 800 }) // from part B, not A's stand-in on page 2
    expect(destOf(doc, 'B2')).toEqual({ page: 4, top: 799 })
    expect(doc.getTitle()).toBe('Spec — Ünïcode')
    expect(String(doc.catalog.get(PDFName.of('Lang')))).toBe('<FEFF00640065>')
  })

  it('a destination only a stand-in has is kept (nothing better exists)', async () => {
    const a = await part(1, ['X'], 'A')
    const doc = await PDFDocument.load(joinPdfParts([a], [html([])]).pdf)
    expect(destOf(doc, 'X')?.page).toBe(0)
  })

  it('draws the footer pieces on every page, inside the page’s own drawing kept apart (q … Q)', async () => {
    const a = await part(2, [], 'A')
    const b = await part(10, [], 'B')
    const boxes = Array.from({ length: 13 }, (_, k): [number, number, number, number] | null => (k === 2 ? null : [0, 830, 20, 842]))
    const { pdf } = joinPdfParts([a, b], ['', ''], { footer: { sheet: await footerSheet(), boxes, rtl: false, y: 21 } })
    const doc = await PDFDocument.load(pdf)
    expect(doc.getPageCount()).toBe(12)
    const page12 = doc.getPage(11).node
    const contents = page12.Contents() as PDFArray
    const text = (k: number): string => Buffer.from(decodePDFRawStream(doc.context.lookup(contents.get(k)) as PDFRawStream).decode()).toString('latin1')
    expect(text(0)).toBe('q\n')
    const stamp = text(contents.size() - 1)
    expect(stamp.startsWith('Q\n')).toBe(true)
    // "Page " 1 2 " of " 1 2 → 6 pieces (the empty third piece is left out)
    expect(stamp.match(/ Do Q/g)).toHaveLength(6)
    const xo = page12.Resources()?.lookup(PDFName.of('XObject'), PDFDict)
    expect(xo?.keys().length).toBe(12)
    // the pieces are centred: total width 6 × 20 pt
    expect(stamp).toContain(`q 1 0 0 1 ${((595.92 - 120) / 2).toFixed(3)} 21.000 cm`)
  })

  it('right to left: the words from the right, each number’s digits still left to right', async () => {
    const a = await part(12, [], 'A')
    const boxes = Array.from({ length: 13 }, (_, k): [number, number, number, number] => [0, 830, 10 + k, 842])
    const { pdf } = joinPdfParts([a], [''], { footer: { sheet: await footerSheet(), boxes, rtl: true, y: 21 } })
    const s = Buffer.from(pdf).toString('latin1')
    // page 12 of 12: after, 1, 2, between, 1, 2, before — the glyph names are numbered in sheet order
    const last = s.lastIndexOf('stream\nQ\n')
    const names = [...s.slice(last, s.indexOf('endstream', last)).matchAll(/\/RqPg(\d+) Do/g)].map((m) => Number(m[1]))
    const first = Math.min(...names) // "before"
    expect(names.map((n) => n - first)).toEqual([2, 4, 5, 1, 4, 5, 0])
  })

  it('refuses what it does not know (object streams), so the export falls back to pdf-lib', async () => {
    const odd = await part(2, ['A'], 'A', true)
    expect(() => joinPdfParts([odd], [''])).toThrow(/classic cross-reference|PDF:/)
    expect(() => parsePdf(new TextEncoder().encode('not a pdf'))).toThrow(/startxref/)
  })

  it('keeps strings with brackets, parentheses and "R" inside them unchanged', async () => {
    const doc = await PDFDocument.create()
    const tricky = PDFString.of('a (nested (paren)) ] [ 1 0 R \\) >> end')
    doc.addPage().node.set(PDFName.of('RqTest'), tricky)
    doc.catalog.set(PDFName.of('Dests'), doc.context.obj({}))
    const joined = await PDFDocument.load(joinPdfParts([await doc.save({ useObjectStreams: false })], ['']).pdf)
    expect(joined.getPageCount()).toBe(1)
    expect(String(joined.getPage(0).node.get(PDFName.of('RqTest')))).toBe(String(tricky))
  })
})

describe('joinPdfParts — review 1.0.4', () => {
  it('CR104-01: a page whose resources come from the page tree keeps them when the footer is stamped', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const page = doc.addPage([595.92, 842.88])
    page.drawText('inherited', { x: 50, y: 700, font, size: 12 })
    // move the page's resources up to its parent page-tree node
    const res = page.node.get(PDFName.of('Resources'))
    doc.catalog.Pages().set(PDFName.of('Resources'), res!)
    page.node.delete(PDFName.of('Resources'))
    doc.catalog.set(PDFName.of('Dests'), doc.context.obj({}))
    const bytes = await doc.save({ useObjectStreams: false })
    const boxes = Array.from({ length: 13 }, (): [number, number, number, number] => [0, 830, 20, 842])
    const joined = await PDFDocument.load(joinPdfParts([bytes], [''], { footer: { sheet: await footerSheet(), boxes, rtl: false, y: 21 } }).pdf)
    const keys = joined.getPage(0).node.Resources()?.keys().map(String) ?? []
    expect(keys).toContain('/Font')
    expect(keys).toContain('/XObject')
  })

  it('SEC-104-06 / CR104-03: deep nesting, impossible table sizes and wrong stream lengths are refused (pdf-lib takes over)', () => {
    const deep = `%PDF-1.4\n1 0 obj\n${'['.repeat(5000)}\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<</Size 2 /Root 1 0 R>>\nstartxref\n${9 + 13 + 5000 + 8}\n%%EOF`
    expect(() => parsePdf(new TextEncoder().encode(deep))).toThrow(/PDF:/)
    const huge = `%PDF-1.4\nxref\n0 900000000\ntrailer\n<<>>\nstartxref\n9\n%%EOF`
    expect(() => parsePdf(new TextEncoder().encode(huge))).toThrow(/cross-reference/)
    const body = '1 0 obj\n<</Length 3>>\nstream\nabcdef\nendstream\nendobj\n'
    const bad = `%PDF-1.4\n${body}xref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<</Size 2 /Root 1 0 R>>\nstartxref\n${9 + body.length}\n%%EOF`
    expect(() => parsePdf(new TextEncoder().encode(bad))).toThrow(/length/)
  })
})
