// 0.25.0: export the requirements as a Word document, a PDF and a web page from the Export dialog.
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { gitRepo, launch, more, newItem, outDir, scenario, temp } from '../harness.mjs'

await scenario('E2E document export', async (ctx) => {
  const { repo } = gitRepo('docexp')
  const t = (ctx.t = await launch({ openPath: repo }))
  const { win, check } = t
  await win.getByRole('button', { name: 'Open repository…' }).click()
  await win.getByRole('button', { name: 'Create requirements folder' }).click()
  await win.locator('.first-run').waitFor()
  for (const title of ['Door lock', 'Window lift']) {
    await newItem(win, 'system-requirement')
    await win.getByPlaceholder('Short name of the requirement').fill(title)
    await win.getByRole('button', { name: 'Save', exact: true }).click()
    await win.getByRole('button', { name: 'Saved ✓' }).waitFor()
  }
  const out = temp('docexp-out')
  const exp = win.getByRole('dialog', { name: /^Export/ })
  const notice = (name) => win.locator('.table-notice--ok', { hasText: name })

  console.log('Word: the document options appear; the file has the name and both items')
  await more(win, 'Export…')
  await exp.getByRole('radio', { name: /^Word document/ }).check()
  check((await exp.getByLabel('Document name (on the title page)').count()) === 1, 'Word shows the document name field')
  check((await exp.getByLabel('Word template').count()) === 1, 'Word shows the template choice (built-in layout)')
  await exp.getByLabel('Document name (on the title page)').fill('Body spec')
  await exp.getByRole('checkbox', { name: /traceability table/ }).check()
  await t.shot('docexp-1-dialog')
  const docx = join(out, 'spec.docx')
  await t.saveAs(docx)
  await exp.getByRole('button', { name: 'Export…' }).click()
  await notice('spec.docx').waitFor()
  const xml = await (await JSZip.loadAsync(readFileSync(docx))).file('word/document.xml').async('string')
  check(xml.includes('Body spec') && xml.includes('Door lock') && xml.includes('Window lift') && !xml.includes('{{'), 'the Word file holds the name and both items, every placeholder filled')

  console.log('Esc closes the dialog; PDF: printed by the app')
  await more(win, 'Export…')
  await win.keyboard.press('Escape')
  check((await exp.count()) === 0, 'Esc closes the Export dialog')
  await more(win, 'Export…')
  await exp.getByRole('radio', { name: /^PDF/ }).check()
  check((await exp.getByLabel('Word template').count()) === 0, 'no template choice for PDF')
  await exp.getByLabel('Document name (on the title page)').fill('Body spec')
  await exp.getByRole('checkbox', { name: /traceability table/ }).check()
  const pdf = join(out, 'spec.pdf')
  await t.saveAs(pdf)
  await exp.getByRole('button', { name: 'Export…' }).click()
  await notice('spec.pdf').waitFor({ timeout: 30_000 })
  const bytes = readFileSync(pdf)
  check(bytes.subarray(0, 5).toString('latin1') === '%PDF-' && bytes.length > 2000, `a real PDF file (${bytes.length} bytes)`)
  // 1.0.3: printed in parts and joined — the link list (named destinations) and the links come through the join
  const latin = bytes.toString('latin1')
  // T-5 (review 1.0.4): the list must hold real targets — a name with a page — not only be there
  const dests = /\/Dests\s*<<([\s\S]*?)>>/.exec(latin)?.[1] ?? ''
  const targets = [...dests.matchAll(/\/(\S+)\s*\[\s*\d+ 0 R/g)].length
  check(targets >= 2 && /\/Subtype\s*\/Link/.test(latin), `the joined PDF keeps its links and their targets (${targets} targets)`)
  // 1.0.3: the log says where a PDF export's time went (the owner's PC took ~65 s for 10,005 entries)
  const logs = readdirSync(t.userData, { recursive: true }).filter((f) => String(f).endsWith('.log'))
  const logText = logs.map((f) => readFileSync(join(t.userData, String(f)), 'utf8')).join('\n')
  const timing = /PDF: window \(\d+\) \d+ ms, write HTML .* load and print \d+ ms, page-number sheet \d+ ms, join with page numbers \(\d+ pages, [\d.]+ MB PDF\) \d+ ms.* total \d+ ms/.exec(logText)?.[0]
  check(Boolean(timing) && /Export pdf: built in \d+ ms/.test(logText), `the log times each PDF phase and the fast join was used (${timing ?? `no line in ${logs.length} log files`})`)

  // 1.0.5 (the owner: long exports never freeze the window): a progress window with Cancel; Cancel writes no file.
  // Printing is slowed down here (3 s per part) so the window can be seen and cancelled.
  console.log('PDF: progress window and Cancel')
  await t.app.evaluate(({ BrowserWindow }) => {
    const probe = new BrowserWindow({ show: false })
    const proto = Object.getPrototypeOf(probe.webContents)
    probe.destroy()
    const real = proto.printToPDF
    proto.printToPDF = async function (...args) {
      await new Promise((r) => setTimeout(r, 3000))
      return real.apply(this, args)
    }
    globalThis.__restorePrint = () => (proto.printToPDF = real)
  })
  await more(win, 'Export…')
  await exp.getByRole('radio', { name: /^PDF/ }).check()
  const cancelled = join(out, 'cancelled.pdf')
  await t.saveAs(cancelled)
  await exp.getByRole('button', { name: 'Export…' }).click()
  const progress = win.getByRole('dialog', { name: 'Exporting' })
  await progress.waitFor({ timeout: 10_000 })
  // the window shows the earlier steps first (collect, choose) — wait for the printing step, as a user would see it
  const printing = await progress.getByText(/Printing part \d+ of \d+/).waitFor({ timeout: 10_000 }).then(
    () => true,
    () => false
  )
  check(printing, 'the progress window says which part is printing')
  await t.shot('export-progress')
  await progress.getByRole('button', { name: 'Cancel' }).click()
  // the owner's 1.0.5 test: the clean-up after Cancel took 5.7 s — the window says "Cancelling…" meanwhile
  check(/Cancelling/.test((await progress.textContent().catch(() => '')) ?? '') || (await progress.count()) === 0, 'the window says "Cancelling…" until the export has stopped')
  await progress.waitFor({ state: 'detached', timeout: 15_000 })
  await t.app.evaluate(() => globalThis.__restorePrint())
  check(!existsSync(cancelled), 'Cancel leaves no file')
  if (await exp.count()) await exp.getByRole('button', { name: 'Cancel', exact: true }).click()
  await exp.waitFor({ state: 'detached' })

  console.log('Web page: one file with the items')
  await more(win, 'Export…')
  await exp.getByRole('radio', { name: /^Web page/ }).check()
  await exp.getByLabel('Document name (on the title page)').fill('Body spec')
  const html = join(out, 'spec.html')
  await t.saveAs(html)
  await exp.getByRole('button', { name: 'Export…' }).click()
  await notice('spec.html').waitFor()
  const page = readFileSync(html, 'utf8')
  // copies next to the screenshots, for the reviewers
  for (const f of [docx, pdf, html]) copyFileSync(f, join(outDir, `docexp-${f.split(/[\\/]/).pop()}`))
  check(page.startsWith('<!doctype html>') && page.includes('Door lock'), 'the web page holds the items')
})
