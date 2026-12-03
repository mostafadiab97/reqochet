// 1.0.3: the index opens with a larger page cache and memory-mapped reads (measured on Windows: the gap count three
// times faster at 50,000 items); `pageCache: false` keeps SQLite's defaults (only for the measurement).
import { describe, expect, it, vi } from 'vitest'

const execs: string[] = []
vi.mock('node:sqlite', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:sqlite')>()
  class Recording extends real.DatabaseSync {
    override exec(sql: string): void {
      execs.push(sql)
      super.exec(sql)
    }
  }
  return { ...real, DatabaseSync: Recording }
})

const { createSqliteIndexCache } = await import('../src/modules/index-cache')

describe('SQLite page cache (1.0.3)', () => {
  it('is on by default', () => {
    execs.length = 0
    createSqliteIndexCache(':memory:').close()
    expect(execs.join('\n')).toContain('PRAGMA cache_size = -131072; PRAGMA mmap_size = 268435456;')
  })
  it('is off with pageCache: false', () => {
    execs.length = 0
    createSqliteIndexCache(':memory:', { pageCache: false }).close()
    expect(execs.join('\n')).not.toContain('cache_size')
    expect(execs.join('\n')).toContain('journal_mode = WAL')
  })
})
