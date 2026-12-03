// 1.0.3: runs the app's own PDF printing (src/main/pdf.ts — parts, join, page numbers) outside the app, on print parts
// written by tests/measure-pdf-1.0.3.test.ts, and writes the PDF. Measures the whole export on big data.
// Usage: node tools/print-parts.mjs <parts prefix, e.g. /tmp/sandbox.html> <out.pdf> [language]   (Linux: under xvfb-run -a)
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const [prefix, out, language = 'en'] = process.argv.slice(2)
if (!prefix || !out) {
  console.error('Usage: node tools/print-parts.mjs <parts prefix> <out.pdf>')
  process.exit(2)
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const work = mkdtempSync(join(tmpdir(), 'rq-print-parts-'))
// the language switch comes with the same bundle, so it changes the T that pdf.ts reads
writeFileSync(join(work, 'entry.ts'), `export { htmlToPdf } from ${JSON.stringify(join(root, 'src/main/pdf.ts'))}\nexport { setLanguage } from ${JSON.stringify(join(root, 'src/shared/text.ts'))}\n`)
await build({ entryPoints: [join(work, 'entry.ts')], bundle: true, platform: 'node', format: 'esm', outfile: join(work, 'pdf.mjs'), external: ['electron'], logLevel: 'error' })
const parts = readdirSync(dirname(resolve(prefix)))
  .filter((f) => f.startsWith(`${basename(prefix)}.`) && /\.\d+\.html$/.test(f))
  .sort((a, b) => Number(a.match(/\.(\d+)\.html$/)[1]) - Number(b.match(/\.(\d+)\.html$/)[1]))
  .map((f) => join(dirname(resolve(prefix)), f))
writeFileSync(
  join(work, 'run.mjs'),
  `import { app } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
process.on('unhandledRejection', (e) => { console.error(e); process.exit(1) })
process.on('uncaughtException', (e) => { console.error(e); process.exit(1) })
app.on('window-all-closed', () => undefined)
// not top-level await: in an ES module main script Electron's "ready" waits for the top level to finish
app.whenReady().then(async () => {
  const { htmlToPdf, setLanguage } = await import('./pdf.mjs')
  setLanguage(${JSON.stringify(language)})
  const pdf = await htmlToPdf(${JSON.stringify(parts)}.map((f) => readFileSync(f, 'utf8')), (line) => console.log(line))
  writeFileSync(${JSON.stringify(resolve(out))}, pdf)
  console.log('wrote ${resolve(out)}', pdf.byteLength, 'bytes')
  app.quit()
})
`
)
const electron = join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
const r = spawnSync(electron, [...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []), join(work, 'run.mjs')], { stdio: 'inherit' })
process.exit(r.status ?? 1)
