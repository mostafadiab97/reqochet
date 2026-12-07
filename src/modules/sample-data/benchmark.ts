import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSqliteIndexCache } from '../index-cache'
import type { RepositoryStore } from '../repository-store'
import { generateItems } from './generate'

export interface BenchmarkResult {
  items: number
  writeMs: number
  /**
   * 1.0.4: the same disk, plain files written the simplest way (temp file + rename, no reqochet checks), for comparison:
   * when this is as slow per file as the item files, the time goes to the PC (disk, antivirus), not to reqochet.
   */
  plainFiles: number
  plainWriteMs: number
  firstIndexMs: number
  /** Re-sync with nothing changed (what happens every time a repository is reopened). */
  resyncMs: number
  /** Slowest of a set of typical table queries (filter, search, sort, page). */
  slowestQueryMs: number
  queries: { name: string; ms: number; total: number }[]
}

const time = async <T>(fn: () => Promise<T> | T): Promise<[T, number]> => {
  const t = performance.now()
  const r = await fn()
  return [r, Math.round((performance.now() - t) * 10) / 10]
}

const PLAIN_FILES = 1000

/** 1.0.1's write, without any check: what a file costs on this PC (32 at a time, like the item files). */
async function writePlainFiles(folder: string, count: number): Promise<void> {
  await mkdir(folder, { recursive: true })
  const content = `---\nid: PLAIN\ntitle: ${'x'.repeat(60)}\n---\n\n${'Plain text for the comparison write. '.repeat(16)}\n`
  let next = 0
  await Promise.all(
    Array.from({ length: 32 }, async () => {
      while (next < count) {
        const file = join(folder, `F-${next++}.md`)
        const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
        await writeFile(tmp, content, 'utf8')
        await rename(tmp, file)
      }
    })
  )
}

/**
 * Creates a temporary requirements repository with `count` generated items, indexes it and runs typical
 * queries. Used by the performance tests and by the in-app self-test ("Run data self-test").
 */
export async function runDataBenchmark(store: RepositoryStore, count: number): Promise<BenchmarkResult> {
  const root = await mkdtemp(join(tmpdir(), 'reqman-bench-'))
  try {
    const repo = await store.initialize(root)
    const items = generateItems(repo.schema, { count, seed: 42 })
    const [, writeMs] = await time(async () => {
      let next = 0
      await Promise.all(
        Array.from({ length: 32 }, async () => {
          while (next < items.length) {
            const item = items[next++]
            if (item) await repo.writeItem(item)
          }
        })
      )
    })
    const plainFiles = Math.min(count, PLAIN_FILES)
    const [, plainWriteMs] = await time(() => writePlainFiles(join(root, 'plain'), plainFiles))
    const cache = createSqliteIndexCache(join(root, 'cache.sqlite'))
    try {
      const [, firstIndexMs] = await time(() => cache.sync(repo))
      const [, resyncMs] = await time(() => cache.sync(repo))
      const someParent = items.find((i) => i.type === 'system-requirement')?.id ?? ''
      const cases: [string, Parameters<typeof cache.query>[0]][] = [
        ['all, sorted by ID, first page', { limit: 100 }],
        ['type filter', { types: ['software-requirement'], limit: 100 }],
        ['status + priority filter', { fields: { status: ['Approved'], priority: ['High'] }, limit: 100 }],
        ['tag filter (list field)', { fields: { tags: ['safety'] }, limit: 100 }],
        ['text search', { text: 'temperature sensor', limit: 100 }],
        ['sort by title, page 50', { sort: { by: 'title' }, limit: 100, offset: 5000 }],
        ['sort by status descending', { sort: { by: 'field:status', descending: true }, limit: 100 }],
        ['children of one item', { parent: someParent, sort: { by: 'order' } }],
        ['items with suspect links', { links: 'suspect', limit: 100 }],
        ['items without links', { links: 'none', limit: 100 }],
        ['sort by number of links', { sort: { by: 'links', descending: true }, limit: 100 }],
        // 0.17 (PERF-07): documents and the Incomplete filter
        ['one document, top level, order', { document: 'items', parent: null, sort: { by: 'order' }, limit: 100 }],
        ['all documents, top level, order, page 50', { parent: null, sort: { by: 'order' }, limit: 100, offset: 5000 }],
        ['incomplete (required fields set)', { incomplete: true, required: { 'system-requirement': ['priority', 'text'], 'software-requirement': ['status'] }, limit: 100 }]
      ]
      const queries: BenchmarkResult['queries'] = []
      for (const [name, q] of cases) {
        cache.query(q) // warm-up
        const [r, ms] = await time(() => cache.query(q))
        queries.push({ name, ms, total: r.total })
      }
      cache.documentCounts()
      const [counts, countMs] = await time(() => cache.documentCounts())
      queries.push({ name: 'item count per document', ms: countMs, total: Object.keys(counts).length })
      return {
        items: count,
        writeMs,
        plainFiles,
        plainWriteMs,
        firstIndexMs,
        resyncMs,
        slowestQueryMs: Math.max(...queries.map((q) => q.ms)),
        queries
      }
    } finally {
      cache.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
}
