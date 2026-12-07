import { BrowserWindow } from 'electron'
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFObject } from 'pdf-lib'
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { T } from '../shared/text'
import { CanceledError } from './formatWorker'
import { type Footer, type JoinOptions, joinPdfParts, pageHeight } from './pdfJoin'

/** Chromium's print margins (inches), the same for every part, so the joined pages line up. */
const MARGINS = { top: 0.6, bottom: 0.7, left: 0.6, right: 0.6 }
/** Hidden windows printing parts at the same time (1.0.4; more did not help on 4 cores — tools/print-parts.mjs). */
const PRINT_WINDOWS = 3
/** CSS pixels to PDF points (96 → 72 per inch). */
const PT = 0.75

/**
 * Prints an exported document to PDF (0.25.0; 1.0.3 in parts): a hidden window without scripts or a preload loads each
 * print part (`itemsToPrintParts`) from a temporary folder and Chromium prints it (A4); the parts are joined into one
 * PDF, their link destinations into one list, and the footer ("Page 3 of 120") is put on every page afterwards, so the
 * numbers run through the whole document. The folder is removed afterwards.
 *
 * Why parts: Chromium's print time grows faster than the document — the owner's PC printed the sandbox's 10,005
 * entries in 58 s of 61 s; printed in parts of 500 items it is about a third (tests/measure-pdf-1.0.3, tools/measure-pdf.mjs).
 */
export interface PdfOptions {
  /** Stops between parts (and the join, in its worker) — 1.0.5, the owner: Cancel in the progress window. */
  signal?: AbortSignal
  /** Where the work is: the part being printed (done of total), then the join. */
  progress?: (step: 'print' | 'join', done: number, total: number) => void
  /** The byte-level join (1.0.5: in a worker thread); default: here. */
  join?: (printed: Uint8Array[], parts: string[], options: JoinOptions) => Promise<{ pdf: Uint8Array; pages: number }>
}

export async function htmlToPdf(parts: readonly string[], report?: (line: string) => void, options: PdfOptions = {}): Promise<Uint8Array> {
  const { signal, progress } = options
  const stopped = (): void => {
    if (signal?.aborted) throw new CanceledError()
  }
  // 1.0.3: each phase is timed into the log (the owner's PC took ~65 s for 10,005 entries, the Windows CI runner ~9 s)
  const start = performance.now()
  const phases: string[] = []
  let mark = start
  const phase = (name: string): void => {
    const now = performance.now()
    phases.push(`${name} ${Math.round(now - mark)} ms`)
    mark = now
  }
  const dir = await mkdtemp(join(tmpdir(), 'reqochet-pdf-'))
  // 1.0.4: parts print in a few hidden windows at once (each window's page is laid out in its own process)
  const windows = Array.from({ length: Math.max(1, Math.min(PRINT_WINDOWS, parts.length)) }, () => {
    const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } })
    // nothing may navigate or open windows from here; links in the PDF stay links
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    return win
  })
  try {
    phase(`window (${windows.length})`)
    const files: string[] = []
    for (const [k, html] of parts.entries()) {
      const file = join(dir, `part-${k}.html`)
      await writeFile(file, html, 'utf8')
      files.push(file)
    }
    phase(`write HTML (${(parts.reduce((n, h) => n + Buffer.byteLength(h), 0) / 1e6).toFixed(1)} MB, ${parts.length} parts)`)
    const printed: Uint8Array[] = new Array<Uint8Array>(files.length)
    let next = 0
    let finished = 0
    progress?.('print', 0, files.length)
    await Promise.all(
      windows.map(async (win) => {
        while (next < files.length) {
          stopped()
          const k = next++
          await withTimeout(win.loadFile(files[k]!))
          printed[k] = await withTimeout(win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, displayHeaderFooter: false, margins: MARGINS }))
          progress?.('print', ++finished, files.length)
        }
      })
    )
    stopped()
    phase('load and print')
    // CR103-08: one Chromium print took its title and language from the page; the joined PDF gets them the same way
    const first = parts[0] ?? ''
    const titleText = /<title>([^<]*)<\/title>/.exec(first)?.[1]
    const title = titleText ? unescapeHtml(titleText) : undefined
    const lang = /<html lang="([^"]+)"/.exec(first)?.[1]
    const footer = await printFooterSheet(dir)
    phase('page-number sheet')
    stopped()
    progress?.('join', 0, 1)
    let pdf: Uint8Array
    try {
      // 1.0.4: joined byte by byte (the owner's PC: pdf-lib's join 6 s + save 25 s for 4,411 pages); 1.0.5: in a worker
      const joinOptions: JoinOptions = { ...(title ? { title } : {}), ...(lang ? { lang } : {}), footer }
      const joined = options.join ? await options.join(printed, [...parts], joinOptions) : joinPdfParts(printed, parts, joinOptions)
      pdf = joined.pdf
      phase(`join with page numbers (${joined.pages} pages, ${(pdf.byteLength / 1e6).toFixed(1)} MB PDF)`)
    } catch (e) {
      if (e instanceof CanceledError) throw e
      // a PDF this joiner does not know (another Chromium): the slower pdf-lib join, as in 1.0.3
      phases.push(`fast join not possible (${(e as Error).message})`)
      const doc = await joinParts(printed, parts)
      if (title) doc.setTitle(title, { showInWindowTitleBar: true })
      if (lang) doc.setLanguage(lang)
      phase(`join (${doc.getPageCount()} pages)`)
      await stampPageNumbers(doc, footer)
      phase('page numbers')
      pdf = await doc.save({ useObjectStreams: false })
      phase(`save (${(pdf.byteLength / 1e6).toFixed(1)} MB PDF)`)
    }
    return pdf
  } finally {
    for (const win of windows) if (!win.isDestroyed()) win.destroy()
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    phase('clean up')
    report?.(`PDF: ${phases.join(', ')}; total ${Math.round(performance.now() - start)} ms`)
  }
}

/** The few entities the core's `esc` writes. */
const unescapeHtml = (s: string): string => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

/**
 * Joins the printed parts. Chromium writes each link as a named destination (`/Dest /REQ-…`) and lists the names in
 * the document's `/Dests`; a part may list an ID it only links to (its hidden stand-in target), so the destination is
 * taken from the part whose item section holds the ID.
 */
async function joinParts(printed: readonly Uint8Array[], parts: readonly string[]): Promise<PDFDocument> {
  const doc = await PDFDocument.create()
  const dests = new Map<string, { page: number; at: PDFObject[]; owned: boolean }>()
  for (const [k, bytes] of printed.entries()) {
    const src = await PDFDocument.load(bytes)
    const offset = doc.getPageCount()
    for (const page of await doc.copyPages(src, src.getPageIndices())) doc.addPage(page)
    const own = new Set([...(parts[k] ?? '').matchAll(/<section class="item" id="([^"]+)"/g)].map((m) => m[1]))
    const list = src.catalog.lookupMaybe(PDFName.of('Dests'), PDFDict)
    if (!list) continue
    const pageRefs = src.getPages().map((p) => p.ref.toString())
    for (const [key, value] of list.entries()) {
      const name = key.decodeText()
      const owned = own.has(name)
      if (dests.get(name)?.owned && !owned) continue
      const dest = src.context.lookup(value)
      if (!(dest instanceof PDFArray)) continue
      const index = pageRefs.indexOf(String(dest.get(0)))
      // the position on the page (/XYZ left top zoom) is plain numbers: copied as they are
      if (index >= 0 && (owned || !dests.has(name))) dests.set(name, { page: offset + index, at: dest.asArray().slice(1), owned })
    }
  }
  const pages = doc.getPages()
  const list = doc.context.obj({})
  for (const [name, d] of dests) {
    const page = pages[d.page]
    if (page) list.set(PDFName.of(name), doc.context.obj([page.ref, ...d.at]))
  }
  doc.catalog.set(PDFName.of('Dests'), list)
  return doc
}

/**
 * The footer "Page 3 of 120" on every page, in the user's language. Chromium prints its words and the digits 0–9 once
 * (so the font, Arabic shaping and right-to-left order are its own); each page's footer is put together from those
 * pieces, centred in the bottom margin (`joinPdfParts`, or `stampPageNumbers` when the fast join is not possible).
 */
async function printFooterSheet(dir: string): Promise<Footer> {
  // eslint-disable-next-line no-control-regex -- the two markers split the translated words
  const [before = '', between = '', after = ''] = T.docExport.pageOf('\u0001', '\u0002').split(/\u0001|\u0002/)
  const pieces = [before, between, after, ...'0123456789']
  const rtl = T.docExport.pageOf('1', '2').search(/[\u0590-\u08FF]/) >= 0
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  // one piece per sheet page: each embedded piece then holds only its own text (copying the footer gives "Page 3 of 120")
  // pinned to the page's left edge (not the start): the window is not as wide as the page, so a box measured from the
  // right would not be where the page prints it; only the words get the language's direction (Arabic is shaped)
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:0}html,body{margin:0}div{block-size:100vh;break-after:page;position:relative}span{position:absolute;left:0;top:0;font:8px/10px "Segoe UI",system-ui,sans-serif;color:#566070;white-space:pre}</style></head><body>${pieces
    .map((p, k) => `<div><span dir="${k < 3 && rtl ? 'rtl' : 'ltr'}">${esc(p)}</span></div>`)
    .join('')}</body></html>`
  const file = join(dir, 'page-numbers.html')
  await writeFile(file, html, 'utf8')
  // the only window with scripts: our own words and digits, measured before printing
  const sheet = new BrowserWindow({ show: false, webPreferences: { javascript: true, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  try {
    sheet.webContents.on('will-navigate', (e) => e.preventDefault())
    sheet.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    await withTimeout(sheet.loadFile(file))
    // each piece's box on its own page (x from the page's left edge, y from its top)
    const boxes = (await sheet.webContents.executeJavaScript(
      `[...document.querySelectorAll('span')].map((s) => { const r = s.getBoundingClientRect(), d = s.parentElement.getBoundingClientRect(); return [r.left - d.left, r.top - d.top, r.width, r.height] })`
    )) as [number, number, number, number][]
    const pdf = await withTimeout(sheet.webContents.printToPDF({ pageSize: 'A4', printBackground: false, displayHeaderFooter: false, margins: { top: 0, bottom: 0, left: 0, right: 0 } }))
    // the sheet's own page height (CR104-02; Chromium's A4 is 842.88 pt); boxes in points from the bottom-left corner
    const H = pageHeight(pdf) ?? 842.88
    return {
      sheet: pdf,
      boxes: boxes.map(([x, y, w, h]) => (w > 0 ? [x * PT, H - (y + h) * PT, (x + w) * PT, H - y * PT] : null)),
      rtl,
      y: (MARGINS.bottom * 72) / 2 - 4
    }
  } finally {
    if (!sheet.isDestroyed()) sheet.destroy()
  }
}

/** The footer with pdf-lib (1.0.3's way): only when the fast join cannot read a part. */
async function stampPageNumbers(doc: PDFDocument, footer: Footer): Promise<void> {
  const sheetPdf = await PDFDocument.load(footer.sheet)
  const glyphs = await Promise.all(
    footer.boxes.map((box, k) => {
      const page = k < sheetPdf.getPageCount() ? sheetPdf.getPage(k) : null
      if (!page || !box) return Promise.resolve(null)
      const [left, bottom, right, top] = box
      return doc.embedPage(page, { left, bottom, right, top })
    })
  )
  const number = (n: number) => [...String(n)].map((d) => glyphs[3 + Number(d)] ?? null)
  const total = doc.getPageCount()
  for (const [i, p] of doc.getPages().entries()) {
    const logical = [glyphs[0] ?? null, ...number(i + 1), glyphs[1] ?? null, ...number(total), glyphs[2] ?? null]
    // right-to-left: the words go from the right, the digits of each number still left to right
    const visual = footer.rtl ? [glyphs[2] ?? null, ...number(total), glyphs[1] ?? null, ...number(i + 1), glyphs[0] ?? null] : logical
    const shown = visual.filter((g): g is NonNullable<typeof g> => g !== null)
    let x = (p.getWidth() - shown.reduce((w, g) => w + g.width, 0)) / 2
    for (const g of shown) {
      p.drawPage(g, { x, y: footer.y })
      x += g.width
    }
  }
}

/** A very large document may take long, but never forever: the window is closed in `finally`. */
function withTimeout<V>(p: Promise<V>, ms = 180_000): Promise<V> {
  let timer: NodeJS.Timeout | undefined
  const stop = new Promise<never>((_r, reject) => {
    timer = setTimeout(() => reject(new Error(T.docExport.pdfTimeout)), ms)
  })
  return Promise.race([p, stop]).finally(() => clearTimeout(timer))
}

/**
 * Temporary print folders left by a crash or a forced quit are removed at the next
 * start; only reqochet's own (reqochet-pdf-*), and only when older than an hour (another window may be printing).
 */
export async function removeStalePdfFolders(dir = tmpdir(), now = Date.now()): Promise<number> {
  let removed = 0
  try {
    for (const name of await readdir(dir)) {
      if (!name.startsWith('reqochet-pdf-')) continue
      const path = join(dir, name)
      const info = await stat(path).catch(() => null)
      if (!info?.isDirectory() || now - info.mtimeMs < 3_600_000) continue
      await rm(path, { recursive: true, force: true }).then(() => removed++, () => undefined)
    }
  } catch {
    /* the temp folder cannot be read: nothing to clean */
  }
  return removed
}
