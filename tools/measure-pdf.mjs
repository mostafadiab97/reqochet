// 1.0.3 measurement: prints one print-HTML file (tests/measure-pdf-1.0.3.test.ts writes it) with the PDF export's
// options, once per variation, and prints the load and print times. Finds what makes Chromium's print step slow.
// Usage: npx electron tools/measure-pdf.mjs <file.html> [variation ...]   (Linux: xvfb-run -a … --no-sandbox --disable-gpu)
import { app, BrowserWindow } from 'electron'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Electron's argv holds its own path, flags and this script: take the .html file and the variation names from it
const args = process.argv.slice(1).filter((a) => !a.startsWith('--'))
const file = args.find((a) => a.endsWith('.html'))
const css = (rule) => (h) => h.replace('</style>', `${rule}</style>`)
const VARIATIONS = {
  base: (h) => h,
  // every requirement asks "do not split me across pages": Chromium's paginator tries each of 10,005 sections
  'no-avoid': css('.item{break-inside:auto}'),
  // dir="auto" on every heading and text: one direction check per element
  'no-dir-auto': (h) => h.replaceAll(' dir="auto"', ''),
  // internal links: a PDF link and a named destination for every requirement ID
  'no-links': (h) => h.replace(/<a href="#[^"]*">([^<]*)<\/a>/g, '$1'),
  'no-ids': (h) => h.replace(/<section class="item" id="[^"]*">/g, '<section class="item">'),
  // collapsed table borders on every attribute table
  'no-borders': css('th,td{border:0}table{border-collapse:separate}'),
  'arial': css('body{font-family:Arial,sans-serif}'),
  'all-light': (h) => css('.item{break-inside:auto}th,td{border:0}table{border-collapse:separate}')(h.replaceAll(' dir="auto"', '')),
  'no-background': null, // printBackground: false (an option, not the HTML)
  'no-footer': null, // displayHeaderFooter: false
  'untagged': null, // generateTaggedPDF: false
  'tagged': null, // generateTaggedPDF: true
  'range-1-600': null, // pageRanges: only the first 600 pages
  'range-4801-5400': null // pageRanges: 600 pages near the end
}

process.on('unhandledRejection', (e) => {
  console.error(e)
  process.exit(1)
})
app.whenReady().then(async () => {
  const html = readFileSync(file, 'utf8')
  const dir = mkdtempSync(join(tmpdir(), 'rq-pdfm-'))
  const wanted = args.filter((a) => a in VARIATIONS)
  const names = wanted.length > 0 ? wanted : Object.keys(VARIATIONS)
  for (const name of names) {
    const page = join(dir, `${name}.html`)
    writeFileSync(page, (VARIATIONS[name] ?? VARIATIONS.base)(html))
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
    const t0 = performance.now()
    await win.loadURL(pathToFileURL(page).href)
    const t1 = performance.now()
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: name !== 'no-background',
      displayHeaderFooter: name !== 'no-footer',
      ...(name.startsWith('range-') ? { pageRanges: name.slice(6) } : {}),
      ...(name === 'untagged' ? { generateTaggedPDF: false } : name === 'tagged' ? { generateTaggedPDF: true } : {}),
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      margins: { top: 0.6, bottom: 0.7, left: 0.6, right: 0.6 }
    })
    const t2 = performance.now()
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length
    console.log(`${name.padEnd(14)} load ${String(Math.round(t1 - t0)).padStart(6)} ms  print ${String(Math.round(t2 - t1)).padStart(7)} ms  ${(pdf.byteLength / 1e6).toFixed(1)} MB  ${pages} pages`)
    win.destroy()
  }
  rmSync(dir, { recursive: true, force: true })
  app.quit()
})
