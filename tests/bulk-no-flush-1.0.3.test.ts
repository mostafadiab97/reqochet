// 1.0.3 (the owner's data self-test: 10,000 items written in 47.0 s with "1.0.2" against 7.2 s with 1.0.1): a flush
// per file costs ~7 ms on Windows, six times the write itself (tests/measure-flush-1.0.3). The released 1.0.2 does not
// flush bulk writes (CI: 9.2 s in 1.0.1, 9.7 s in 1.0.2 for the same benchmark) — the first 1.0.2 merge (23–26 Nov) did,
// and an update from `main` in those days builds exactly that. This test keeps the bulk path free of per-file flushes:
// the data self-test's writes and repo.writeItem without `flush` never sync a file; only the editor's single save does.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

const flushes = vi.hoisted(() => ({ atomic: 0, file: 0 }))
vi.mock('../src/modules/safe-files', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/modules/safe-files')>()
  return {
    ...real,
    writeFileAtomic: (file: string, content: string | Uint8Array, options: { flush?: boolean } = {}) => {
      if (options.flush !== false) flushes.atomic++
      return real.writeFileAtomic(file, content, options)
    },
    flushFile: (file: string) => {
      flushes.file++
      return real.flushFile(file)
    }
  }
})

const { createFileRepositoryStore } = await import('../src/modules/repository-store')
const { generateItems, runDataBenchmark } = await import('../src/modules/sample-data')

const schemaFile = join(__dirname, '..', 'config', 'default-schema.yaml')
const base = mkdtempSync(join(tmpdir(), 'rq-noflush-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

describe("bulk writes do not flush each file (1.0.3 check of the owner's 47 s)", () => {
  it('the data self-test writes its items without a single flush', async () => {
    flushes.atomic = 0
    flushes.file = 0
    const r = await runDataBenchmark(createFileRepositoryStore(schemaFile), 300)
    expect(r.writeMs).toBeGreaterThan(0)
    // the new project's schema and settings are written (and flushed) once; the 300 items are not
    expect(flushes.atomic).toBeLessThan(10)
    expect(flushes.file).toBe(0)
  })

  it("repo.writeItem without `flush` does not flush; the editor's save (flush: true) does", async () => {
    const repo = await createFileRepositoryStore(schemaFile).initialize(join(base, 'repo'))
    const [a, b] = generateItems(repo.schema, { count: 2 })
    flushes.atomic = 0
    await repo.writeItem(a!)
    expect(flushes.atomic).toBe(0)
    await repo.writeItem(b!, { flush: true })
    expect(flushes.atomic).toBe(1)
  })
})
