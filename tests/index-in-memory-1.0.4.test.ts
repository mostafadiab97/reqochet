// 1.0.4 (tauri lesson): a first build of more than one chunk happens in memory and is written to the cache file in one
// go (VACUUM INTO). The file then holds the whole index (a second cache on the same file re-syncs with nothing to do),
// queries work right away, and a build that cannot replace the file still ends with a working index.
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { generateItems } from '../src/modules/sample-data'

const base = mkdtempSync(join(tmpdir(), 'rq-idxmem-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('first index build in memory (1.0.4)', () => {
  it('writes the whole index to the file; a reopen has nothing to do; no temporary file is left', async () => {
    const repo = await createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml')).initialize(join(base, 'repo'))
    for (const item of generateItems(repo.schema, { count: 1200, seed: 3 })) await repo.writeItem(item)
    const file = join(base, 'cache', 'idx.sqlite')
    const c = createSqliteIndexCache(file)
    const first = await c.sync(repo)
    expect(first.added).toBe(1200)
    expect(c.query({ limit: 0 }).total).toBe(1200)
    expect(c.query({ text: 'temperature', limit: 5 }).total).toBeGreaterThanOrEqual(0)
    c.close()
    expect(existsSync(file)).toBe(true)
    expect(readdirSync(join(base, 'cache')).filter((f) => f.endsWith('.tmp'))).toEqual([])
    const again = createSqliteIndexCache(file)
    const second = await again.sync(repo)
    expect(second.added + second.updated).toBe(0)
    expect(again.query({ limit: 0 }).total).toBe(1200)
    again.close()
  })
})
