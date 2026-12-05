// 1.0.4 measurement (tauri lesson): does building the first index in memory and then writing it out once
// (`VACUUM INTO`) beat building it straight into the file (WAL)? Also times the parts of a first build: listing,
// reading + parsing, and the database work. Runs on the Windows test builds (MEASURE=1), where the file system is slow.
import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { generateItems } from '../src/modules/sample-data'

const RUN = process.env['MEASURE'] === '1'
const COUNT = Number(process.env['MEASURE_INDEX_COUNT'] ?? 10_000)
const schemaFile = join(__dirname, '..', 'config', 'default-schema.yaml')

describe.skipIf(!RUN)('first index build: file vs memory + VACUUM INTO (1.0.4 measurement)', () => {
  it('times each way', { timeout: 1_800_000 }, async () => {
    const base = await mkdtemp(join(tmpdir(), 'rq-idxb-'))
    try {
      const repo = await createFileRepositoryStore(schemaFile).initialize(join(base, 'repo'))
      for (const item of generateItems(repo.schema, { count: COUNT })) await repo.writeItem(item)
      const t = async (fn: () => Promise<unknown> | unknown): Promise<number> => {
        const s = performance.now()
        await fn()
        return Math.round(performance.now() - s)
      }
      const files = await repo.listItemFiles()
      const listMs = await t(() => repo.listItemFiles())
      const readMs = await t(async () => {
        for (let i = 0; i < files.length; i += 64) await Promise.all(files.slice(i, i + 64).map((f) => repo.readItemFile(f.path, { allKeysAsFields: true, listed: f })))
      })
      const rows: string[] = []
      for (let round = 0; round < 2; round++) {
        const fileDb = join(base, `file-${round}.sqlite`)
        const c1 = createSqliteIndexCache(fileDb)
        const fileMs = await t(() => c1.sync(repo))
        c1.close()
        const outDb = join(base, `vacuum-${round}.sqlite`)
        const c2 = createSqliteIndexCache(':memory:')
        let vacuumMs = 0
        const memMs = await t(() => c2.sync(repo))
        c2.close()
        // the copy-out step alone, from an in-memory database of the same size (the file built above, loaded)
        const mem = new DatabaseSync(':memory:')
        mem.exec(`ATTACH '${fileDb.replace(/'/g, "''")}' AS f`)
        const tables = (mem.prepare("SELECT name, sql FROM f.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%fts%'").all() as { name: string; sql: string }[])
        for (const tb of tables) mem.exec(`${tb.sql.replace(/^CREATE TABLE\s+("?)(\w+)\1/i, 'CREATE TABLE main.$2')}; INSERT INTO main.${tb.name} SELECT * FROM f.${tb.name}`)
        mem.exec('DETACH f')
        vacuumMs = await t(() => mem.exec(`VACUUM INTO '${outDb.replace(/'/g, "''")}'`))
        mem.close()
        rows.push(`round ${round + 1}: into the file ${fileMs} ms; in memory ${memMs} ms + VACUUM INTO ${vacuumMs} ms (without full-text tables)`)
      }
      console.log(`[measure] first index at ${COUNT} items — list ${listMs} ms, read + parse ${readMs} ms\n  ${rows.join('\n  ')}`)
      expect(rows).toHaveLength(2)
    } finally {
      await rm(base, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
