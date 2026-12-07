// 1.0.3 measurement (the owner's PDF export: print 58 s of 61 s for the sandbox's 10,005 entries; CI ~9 s): writes the
// print HTML of a whole repository, as the PDF export makes it, for tools/measure-pdf.mjs to print with variations.
// By hand only: MEASURE_PDF_REPO=<repo> MEASURE_PDF_OUT=<file.html> npx vitest run tests/measure-pdf-1.0.3.test.ts
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'

const REPO = process.env['MEASURE_PDF_REPO']
const OUT = process.env['MEASURE_PDF_OUT'] ?? join(tmpdir(), 'print.html')
/** 'html' = the single page (to compare); 'pdf' = the print parts, one file each (<out>.<n>.html). */
const FORMAT = process.env['MEASURE_PDF_FORMAT'] === 'html' ? 'html' : 'pdf'
const schemaFile = join(__dirname, '..', 'config', 'default-schema.yaml')

describe.skipIf(!REPO)('print HTML of a whole repository (1.0.3 measurement)', () => {
  it('writes it', { timeout: 600_000 }, async () => {
    const base = mkdtempSync(join(tmpdir(), 'rq-pdfm-'))
    try {
      // a copy: opening may write the cache next to nothing in the repo, but stay safe
      const root = join(base, 'repo')
      cpSync(REPO as string, root, { recursive: true })
      const ws = createWorkspace({
        store: createFileRepositoryStore(schemaFile),
        git: createSystemGitAdapter(),
        openIndex: (r: string) => createSqliteIndexCache(join(base, 'cache', cacheFileName(r))),
        userDir: join(base, 'user'),
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
        watchFiles: false
      })
      const info = await ws.open(root)
      const fields = info.schema?.fields.map((f) => `field:${f.id}`) ?? []
      const t0 = performance.now()
      const r = await ws.exportItems({ scope: 'all', columns: ['id', 'title', 'type', 'text', 'links', 'linkedFrom', ...fields], format: FORMAT, traceTable: true })
      const parts = Array.isArray(r.content) ? r.content : [String(r.content)]
      parts.forEach((part, i) => writeFileSync(parts.length > 1 ? `${OUT}.${i}.html` : OUT, part))
      console.log(`[measure-pdf] ${r.count} entries, ${parts.length} part(s), ${(parts.join('').length / 1e6).toFixed(1)} MB HTML in ${Math.round(performance.now() - t0)} ms -> ${OUT}`)
      expect(r.count).toBeGreaterThan(0)
      await ws.close?.()
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
