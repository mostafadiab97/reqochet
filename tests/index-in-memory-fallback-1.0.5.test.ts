// T-4, D-4, D-5 (review 1.0.4): when the in-memory first build cannot replace the cache file (here: every rename of the
// copy fails, as a locked file on Windows would), the index is built into the file as before — complete, counted once,
// with no temporary file left behind.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', async (orig) => {
  const real = await orig<typeof import('node:fs')>()
  return {
    ...real,
    renameSync: (from: string, to: string) => {
      if (String(from).endsWith('.tmp') && String(to).endsWith('.sqlite')) {
        const e = new Error('locked') as NodeJS.ErrnoException
        e.code = 'EBUSY'
        throw e
      }
      return real.renameSync(from, to)
    }
  }
})

const { createSqliteIndexCache } = await import('../src/modules/index-cache')
const { createFileRepositoryStore } = await import('../src/modules/repository-store')
const { generateItems } = await import('../src/modules/sample-data')

const base = mkdtempSync(join(tmpdir(), 'rq-idxfb-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('in-memory first build falls back to the file (1.0.5)', () => {
  it('builds a complete index, counts each item once, leaves no .tmp', { timeout: 120_000 }, async () => {
    const repo = await createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml')).initialize(join(base, 'repo'))
    for (const item of generateItems(repo.schema, { count: 1200, seed: 5 })) await repo.writeItem(item)
    const file = join(base, 'cache', 'idx.sqlite')
    const c = createSqliteIndexCache(file)
    const stats = await c.sync(repo)
    expect(stats.added).toBe(1200)
    expect(c.query({ limit: 0 }).total).toBe(1200)
    c.close()
    expect(readdirSync(join(base, 'cache')).filter((f) => f.endsWith('.tmp'))).toEqual([])
    const again = createSqliteIndexCache(file)
    const second = await again.sync(repo)
    expect(second.added + second.updated).toBe(0)
    again.close()
  })
})
