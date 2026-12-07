import { createHash } from 'node:crypto'
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { contentFingerprint, type FieldValue, type Item } from '../items'
import type { RequirementsRepo } from '../repository-store'
import { documentOfPath, type CoverageRule, type ItemIssue } from '../../shared/domain'
import { T } from '../../shared/text'
import type { IndexCache, IndexedItem, ItemQuery, LinkRef, QueryResult, SyncStats } from './index'
import { MAX_ITEM_TYPES, MAX_REQUIRED } from '../schema'

/** Bump when the table layout changes; an old cache file is then rebuilt automatically. */
const FORMAT_VERSION = '5'
/** Rows per transaction when the index is built from scratch (PW21-02). */
const SYNC_CHUNK = 500

/** A text used inside LIKE: its wildcards and the escape character itself stand for themselves. */
/** White space as JavaScript's trim() sees it (the common kinds): the filter and the editor agree on "empty". */
const BLANKS = "' ' || char(9) || char(10) || char(11) || char(12) || char(13) || char(160) || char(8239) || char(12288) || char(65279)"

/** The document of an item row: the first folder of its path ('' = a loose file). */

const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`)

const DDL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, mtime REAL NOT NULL, size INTEGER NOT NULL, ok INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS items (
  rid INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  id TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  parent TEXT,
  ord TEXT,
  text TEXT NOT NULL,
  fields_json TEXT NOT NULL,
  links_json TEXT NOT NULL,
  fp TEXT NOT NULL,
  doc TEXT NOT NULL DEFAULT '',
  top INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS items_id ON items(id);
CREATE INDEX IF NOT EXISTS items_type ON items(type);
CREATE INDEX IF NOT EXISTS items_parent ON items(parent, ord);
CREATE INDEX IF NOT EXISTS items_doc_top ON items(doc, top, ord);
CREATE INDEX IF NOT EXISTS items_top ON items(top, ord);
CREATE TABLE IF NOT EXISTS item_fields (rid INTEGER NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS item_fields_lookup ON item_fields(field, value, rid);
CREATE INDEX IF NOT EXISTS item_fields_rid ON item_fields(rid);
CREATE TABLE IF NOT EXISTS links (rid INTEGER NOT NULL, source TEXT NOT NULL, type TEXT NOT NULL, target TEXT NOT NULL, confirmed TEXT);
CREATE INDEX IF NOT EXISTS links_target ON links(target);
CREATE INDEX IF NOT EXISTS links_rid ON links(rid);
CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(id, title, text, tokenize = 'unicode61 remove_diacritics 2');
`

interface ItemRow {
  rid: number
  path: string
  id: string
  type: string
  title: string
  parent: string | null
  ord: string | null
  text: string
  fields_json: string
  links_json: string
  fp: string
  child_count: number
  incoming_count: number
  suspect_count: number
}

/** Outgoing links whose target changed since the link was confirmed. */
const SUSPECT_SQL = 'SELECT 1 FROM links l JOIN items t ON t.id = l.target WHERE l.rid = i.rid AND l.confirmed IS NOT NULL AND l.confirmed <> t.fp'

// ---- coverage rules (theme 1b): Obsolete items are counted on neither end
/** Gaps listed per rule in the Coverage view (the count is exact). */
const GAPS_LISTED = 1000
const NOT_OBSOLETE = (a: string): string =>
  `NOT EXISTS (SELECT 1 FROM item_fields o INDEXED BY item_fields_rid WHERE o.rid = ${a}.rid AND o.field = 'status' AND lower(trim(o.value)) = 'obsolete')`
/** SQL for "item i breaks this rule"; its parameters are pushed in the order they appear. */
function gapSql(r: CoverageRule, params: (string | number | null)[]): string {
  params.push(r.type)
  const from = r.from?.length ? ` AND x.type IN (${r.from.map(() => '?').join(',')})` : ''
  params.push(r.link, ...(r.from ?? []))
  // counting stops at `min` distinct linked items: "fewer than min" needs no more (1.0.2, PW-03 — the full count took
  // most of the 0.3 s gap count at 50,000 items)
  const count =
    r.direction === 'incoming'
      ? `(SELECT COUNT(*) FROM (SELECT DISTINCT x.id FROM links l JOIN items x ON x.rid = l.rid WHERE l.target = i.id AND l.type = ?${from} AND ${NOT_OBSOLETE('x')} LIMIT ?))`
      : `(SELECT COUNT(*) FROM (SELECT DISTINCT x.id FROM links l JOIN items x ON x.id = l.target WHERE l.rid = i.rid AND l.type = ?${from} AND ${NOT_OBSOLETE('x')} LIMIT ?))`
  params.push(r.min, r.min)
  return `(i.type = ? AND ${NOT_OBSOLETE('i')} AND ${count} < ?)`
}
const COUNTS = `(SELECT COUNT(*) FROM items c WHERE c.parent = i.id) AS child_count,
  (SELECT COUNT(*) FROM links l WHERE l.target = i.id) AS incoming_count,
  (SELECT COUNT(*) FROM links l JOIN items t ON t.id = l.target WHERE l.rid = i.rid AND l.confirmed IS NOT NULL AND l.confirmed <> t.fp) AS suspect_count`

/** Plain-text start of an item's text for table cells: Markdown markers removed, at most 200 characters. */
export function preview(text: string): string {
  return text
    .slice(0, 600)
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/^\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\|)\s*/gm, '') // list marker only with a space: "**bold**" keeps both stars
    // markers only: underscores inside words (SIG_BRAKE_REQ) and lone stars (2 * 3) stay — of 0.15
    .replace(/(\*\*|\*|`|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\p{L}\p{N}_])(__|_)(?=\S)([\s\S]*?\S)\2(?![\p{L}\p{N}_])/gu, '$1$3')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
}

/** Only the values of fields the current schema defines (the index keeps every header key; see). */
function schemaFields(json: string, fieldIds: ReadonlySet<string>): Record<string, FieldValue> {
  const all = JSON.parse(json) as Record<string, FieldValue>
  const out: Record<string, FieldValue> = {}
  for (const k of Object.keys(all)) if (fieldIds.has(k)) out[k] = all[k] as FieldValue
  return out
}

function rowToItem(r: ItemRow, fieldIds: ReadonlySet<string>): IndexedItem {
  const item: IndexedItem = {
    id: r.id,
    type: r.type,
    title: r.title,
    fields: schemaFields(r.fields_json, fieldIds),
    links: JSON.parse(r.links_json) as IndexedItem['links'],
    text: r.text,
    path: r.path,
    document: documentOfPath(r.path),
    childCount: r.child_count,
    incomingCount: r.incoming_count,
    suspectCount: r.suspect_count
  }
  if (r.parent !== null) item.parent = r.parent
  if (r.ord !== null) item.order = r.ord
  return item
}

/** Turns what a user types into a safe FTS5 query: every word must appear, as a prefix. */
export function toFtsQuery(text: string): string | null {
  // a "word" made only of underscores is not one the full-text index knows: it is searched as a sign
  const words = text.match(/[\p{L}\p{N}_]+/gu)?.filter((w) => /[\p{L}\p{N}]/u.test(w))
  if (!words || words.length === 0) return null
  return words.map((w) => `"${w}"*`).join(' AND ')
}

async function mapLimit<T, R>(inputs: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(inputs.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, inputs.length) }, async () => {
      while (next < inputs.length) {
        const i = next++
        out[i] = await fn(inputs[i] as T)
      }
    })
  )
  return out
}

/**
 * Creates the tables, or re-creates them when the cache file was written by a version with a different table
 * layout (`CREATE TABLE IF NOT EXISTS` alone would keep the old columns). The cache holds nothing that is not
 * in the item files, so dropping it is always safe; the next sync re-reads everything.
 */
function prepareTables(db: DatabaseSync): void {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name)
  let format: string | undefined
  if (tables.includes('meta')) {
    format = (db.prepare("SELECT value FROM meta WHERE key = 'format'").get() as { value: string } | undefined)?.value
  }
  if (tables.length > 0 && format !== FORMAT_VERSION) {
    for (const t of ['items_fts', 'items', 'item_fields', 'links', 'files', 'meta']) db.exec(`DROP TABLE IF EXISTS ${t}`)
  }
  db.exec(DDL)
  db.prepare("INSERT INTO meta(key, value) VALUES('format', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(FORMAT_VERSION)
}

export interface SqliteIndexOptions {
  /**
   * A larger page cache (up to 128 MB) and memory-mapped reads (up to 256 MB) — on by default since 1.0.3. Measured on
   * the Windows runner at 50,000 items: gap count 450 → 157 ms, type filter 8.8 → 3.3 ms, first page 22 → 13 ms, text
   * search 25 → 16 ms; about 30–55 MB more memory (tests/measure-index-1.0.3). Only connection settings: the tables do
   * not change, so no FORMAT_VERSION bump. `false` = SQLite's defaults (2 MB, no mapping), for the measurement.
   */
  pageCache?: boolean
}

export function createSqliteIndexCache(dbFile: string, options: SqliteIndexOptions = {}): IndexCache {
  if (dbFile !== ':memory:') mkdirSync(dirname(dbFile), { recursive: true })
  const openDb = (file: string): DatabaseSync => {
    const d = new DatabaseSync(file)
    // (in memory SQLite keeps its own journal mode; the line is harmless there)
    d.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY;')
    if (options.pageCache !== false) d.exec('PRAGMA cache_size = -131072; PRAGMA mmap_size = 268435456;')
    prepareTables(d)
    return d
  }
  // `let`: a first build happens in memory and the file is then replaced by its copy (1.0.4, see buildInMemory)
  let db = openDb(dbFile)
  /** Field IDs of the schema last synced with; query results show only these. */
  let fieldIds: ReadonlySet<string> = new Set()
  const useSchema = (repo: RequirementsRepo): void => {
    fieldIds = new Set(repo.schema.fields.map((f) => f.id))
  }

  const prepare = (db: DatabaseSync) => ({
    getMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    allFiles: db.prepare('SELECT path, mtime, size FROM files'),
    upsertFile: db.prepare('INSERT INTO files(path, mtime, size, ok) VALUES(?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET mtime = excluded.mtime, size = excluded.size, ok = excluded.ok'),
    deleteFile: db.prepare('DELETE FROM files WHERE path = ?'),
    ridByPath: db.prepare('SELECT rid, id FROM items WHERE path = ?'),
    insertItem: db.prepare(
      'INSERT INTO items(path, id, type, title, parent, ord, text, fields_json, links_json, fp, doc) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ),
    // "top level" of its document: no parent, or the parent is in another document or missing (0.18.0). Stored, so
    // the tree's first level is an index lookup; recomputed for the changed items and their children only
    setTopAll: db.prepare(`UPDATE items SET top = (parent IS NULL OR NOT EXISTS (SELECT 1 FROM items p WHERE p.id = items.parent AND p.doc = items.doc))`),
    setTopFor: db.prepare(
      `UPDATE items SET top = (parent IS NULL OR NOT EXISTS (SELECT 1 FROM items p WHERE p.id = items.parent AND p.doc = items.doc))
       WHERE id IN (SELECT value FROM json_each(?1)) OR parent IN (SELECT value FROM json_each(?1))`
    ),
    deleteItem: db.prepare('DELETE FROM items WHERE rid = ?'),
    insertField: db.prepare('INSERT INTO item_fields(rid, field, value) VALUES(?, ?, ?)'),
    deleteFields: db.prepare('DELETE FROM item_fields WHERE rid = ?'),
    insertLink: db.prepare('INSERT INTO links(rid, source, type, target, confirmed) VALUES(?, ?, ?, ?, ?)'),
    deleteLinks: db.prepare('DELETE FROM links WHERE rid = ?'),
    insertFts: db.prepare('INSERT INTO items_fts(rowid, id, title, text) VALUES(?, ?, ?, ?)'),
    deleteFts: db.prepare('DELETE FROM items_fts WHERE rowid = ?'),
    getById: db.prepare(`SELECT i.*, ${COUNTS} FROM items i WHERE i.id = ? ORDER BY i.path LIMIT 1`),
    incoming: db.prepare(
      `SELECT l.source AS id, l.type, (l.confirmed IS NOT NULL AND l.confirmed <> t.fp) AS suspect
       FROM links l LEFT JOIN items t ON t.id = l.target WHERE l.target = ? ORDER BY l.type, l.source`
    ),
    // the same file as getById (ordered by path) when an ID is in two files
    fingerprint: db.prepare('SELECT fp FROM items WHERE id = ? ORDER BY path LIMIT 1'),
    count: db.prepare('SELECT COUNT(*) AS n FROM items')
  })
  let stmt = prepare(db)

  /** Goes up by one with every change to the index, so callers can cache things computed from it. */
  let revision = 0
  const transaction = (fn: () => void): void => {
    revision++
    db.exec('BEGIN')
    try {
      fn()
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }

  /** IDs whose top-level flag (theirs and their children's) must be recomputed before the transaction ends. */
  const touched = new Set<string>()
  const removePath = (path: string): void => {
    const row = stmt.ridByPath.get(path) as { rid: number; id: string } | undefined
    if (row) {
      touched.add(row.id)
      stmt.deleteFields.run(row.rid)
      stmt.deleteLinks.run(row.rid)
      stmt.deleteFts.run(row.rid)
      stmt.deleteItem.run(row.rid)
    }
  }

  const insertItem = (path: string, item: Item): void => {
    const res = stmt.insertItem.run(
      path,
      item.id,
      item.type,
      item.title,
      item.parent ?? null,
      item.order ?? null,
      item.text,
      JSON.stringify(item.fields),
      JSON.stringify(item.links),
      contentFingerprint(item),
      path.includes('/') ? path.slice(0, path.indexOf('/')) : ''
    )
    touched.add(item.id)
    const rid = Number(res.lastInsertRowid)
    for (const [field, value] of Object.entries(item.fields)) {
      for (const v of Array.isArray(value) ? value : [value]) stmt.insertField.run(rid, field, String(v))
    }
    for (const l of item.links) stmt.insertLink.run(rid, item.id, l.type, l.target, l.confirmed ?? null)
    stmt.insertFts.run(rid, item.id, item.title, item.text)
  }

  const clearAll = (): void => {
    db.exec('DELETE FROM items; DELETE FROM item_fields; DELETE FROM links; DELETE FROM items_fts; DELETE FROM files;')
  }

  /**
   * The cache must be rebuilt when its format or the repository changes. Schema fields are NOT part of it: every
   * header key is stored, and results are filtered to the current fields, so a field change re-reads nothing.
   */
  const signature = (repo: RequirementsRepo): string => createHash('sha1').update(`${FORMAT_VERSION}|${repo.root}`).digest('hex')

  // one sync at a time: a chunked fresh build pauses between chunks, and another sync must not write in between
  let syncChain: Promise<unknown> = Promise.resolve()
  const doSync = (repo: RequirementsRepo, forceFull: boolean): Promise<SyncStats> => {
    const run = syncChain.then(() => syncOnce(repo, forceFull))
    syncChain = run.catch(() => undefined)
    return run
  }

  /**
   * A fresh build (first open on this PC, an old version shown the first time): in chunks with a pause between them,
   * so the window keeps answering — one transaction of 50,000 inserts held the main process 6 s (PW21-02). The
   * signature is written last: an interrupted build is redone from scratch next time.
   */
  async function buildChunked<R>(parsed: R[], apply: (rows: R[]) => void, sig: string): Promise<void> {
    transaction(() => {
      touched.clear()
      clearAll()
    })
    for (let k = 0; k < parsed.length; k += SYNC_CHUNK) {
      transaction(() => apply(parsed.slice(k, k + SYNC_CHUNK)))
      await new Promise((r) => setImmediate(r))
    }
    transaction(() => {
      stmt.setTopAll.run()
      touched.clear()
      stmt.setMeta.run('signature', sig)
    })
  }

  /**
   * 1.0.4 (tauri lesson, measured on the Windows runner at 10,000 items: 8.1 s into the file, 4.7 s in memory + 0.15 s
   * to write it out — tests/measure-index-build-1.0.4): a first build goes into a database in memory, which is then
   * written to a new file in one go (`VACUUM INTO`) that replaces the cache file. Queries during the build see the
   * database in memory. Any problem: back to the file, and false (the caller builds there as before).
   */
  /** Windows: a brand-new file is often held a moment by the virus scanner or the search indexer (D-5). */
  async function renameRetrying(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(from, to)
        return
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        if (attempt >= 5 || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) throw e
        await new Promise((r) => setTimeout(r, 50 * (attempt + 1)))
      }
    }
  }

  async function buildInMemory(build: () => Promise<void>): Promise<boolean> {
    const fileDb = db
    const fileStmt = stmt
    const mem = openDb(':memory:')
    db = mem
    stmt = prepare(mem)
    // D-5 (review 1.0.4): the temporary copy is removed on any failure, also a half-written one
    const tmp = `${dbFile}.${process.pid}-${Date.now()}.tmp`
    try {
      await build()
      mem.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`)
      fileDb.close()
      for (const side of ['-wal', '-shm']) rmSync(`${dbFile}${side}`, { force: true })
      try {
        await renameRetrying(tmp, dbFile)
      } catch (e) {
        rmSync(tmp, { force: true })
        throw e
      } finally {
        db = openDb(dbFile)
        stmt = prepare(db)
        mem.close()
      }
      return true
    } catch {
      rmSync(tmp, { force: true })
      if (db === mem) {
        mem.close()
        db = fileDb.isOpen ? fileDb : openDb(dbFile)
        stmt = db === fileDb ? fileStmt : prepare(db)
      }
      return false
    }
  }

  async function syncOnce(repo: RequirementsRepo, forceFull: boolean): Promise<SyncStats> {
    const started = performance.now()
    useSchema(repo)
    const sig = signature(repo)
    const full = forceFull || (stmt.getMeta.get('signature') as { value: string } | undefined)?.value !== sig

    const onDisk = await repo.listItemFiles()
    const known = new Map<string, { mtime: number; size: number }>()
    if (!full) for (const r of stmt.allFiles.all() as { path: string; mtime: number; size: number }[]) known.set(r.path, r)

    const changed = onDisk.filter((f) => {
      const k = known.get(f.path)
      return !k || k.mtime !== f.mtimeMs || k.size !== f.size
    })
    const diskPaths = new Set(onDisk.map((f) => f.path))
    const removed = full ? [] : [...known.keys()].filter((p) => !diskPaths.has(p))

    // Read changed files first (async, a few at a time), then apply everything in one transaction.
    // …in slices with a real pause between them: files read from memory (an old version) resolve at once, and the
    // workers kept the process busy without a break for 1.8 s at 10,000 items (PW21-02)
    const parsed: { f: (typeof changed)[number]; r: Awaited<ReturnType<RequirementsRepo['readItemFile']>> }[] = []
    for (let k = 0; k < changed.length; k += SYNC_CHUNK) {
      parsed.push(...(await mapLimit(changed.slice(k, k + SYNC_CHUNK), 64, async (f) => ({ f, r: await repo.readItemFile(f.path, { allKeysAsFields: true, listed: f }) }))))
      if (k + SYNC_CHUNK < changed.length) await new Promise((r) => setImmediate(r))
    }

    let added = 0
    let updated = 0
    let unreadable = 0
    const apply = (rows: typeof parsed): void => {
      for (const { f, r } of rows) {
        const existed = known.has(f.path)
        removePath(f.path)
        if (r.ok) insertItem(f.path, r.item)
        else unreadable++
        stmt.upsertFile.run(f.path, f.mtimeMs, f.size, r.ok ? 1 : 0)
        if (existed) updated++
        else added++
      }
    }
    if (full && parsed.length > SYNC_CHUNK && dbFile !== ':memory:' && (await buildInMemory(() => buildChunked(parsed, apply, sig)))) {
      // done: built in memory and written to the file in one go
    } else if (full && parsed.length > SYNC_CHUNK) {
      // D-4 (review 1.0.4): when the in-memory build fell back, its counts are dropped — the rows are applied again here
      added = 0
      updated = 0
      unreadable = 0
      await buildChunked(parsed, apply, sig)
    } else
      transaction(() => {
        touched.clear()
        if (full) clearAll()
        for (const p of removed) {
          removePath(p)
          stmt.deleteFile.run(p)
        }
        apply(parsed)
        if (full) stmt.setTopAll.run()
        else if (touched.size > 0) stmt.setTopFor.run(JSON.stringify([...touched]))
        touched.clear()
        stmt.setMeta.run('signature', sig)
      })
    return {
      files: onDisk.length,
      added,
      updated,
      removed: removed.length,
      unreadable,
      full,
      durationMs: Math.round(performance.now() - started)
    }
  }

  /** A row as the window asks for it: the start of the text only (`brief`) or at most `textUpTo` characters. */
  const shaped = (r: ItemRow, q: Pick<ItemQuery, 'brief' | 'textUpTo'>): IndexedItem =>
    rowToItem(q.brief ? { ...r, text: preview(r.text) } : q.textUpTo !== undefined && r.text.length > q.textUpTo ? { ...r, text: r.text.slice(0, q.textUpTo) } : r, fieldIds)

  /** The WHERE part of a query (search, filters, parent, document) with its parameters. */
  const whereOf = (q: ItemQuery): { whereSql: string; params: (string | number | null)[] } => {
    const where: string[] = []
    const params: (string | number | null)[] = []

    if (q.text && q.text.trim()) {
      const fts = toFtsQuery(q.text)
      // % and _ are LIKE wildcards: escaped, so a search for "_" finds a "_", not everything
      const idLike = `%${likeEscape(q.text.trim().toUpperCase())}%`
      if (fts) {
        where.push("(i.rid IN (SELECT rowid FROM items_fts WHERE items_fts MATCH ?) OR i.id LIKE ? ESCAPE '\\')")
        params.push(fts, idLike)
      } else {
        // no word to search for (only signs such as "_", "%", "#"): look for the signs themselves
        const anyLike = `%${likeEscape(q.text.trim())}%`
        where.push("(i.id LIKE ? ESCAPE '\\' OR i.title LIKE ? ESCAPE '\\' OR i.text LIKE ? ESCAPE '\\')")
        params.push(idLike, anyLike, anyLike)
      }
    }
    if (q.types && q.types.length > 0) {
      where.push(`i.type IN (${q.types.map(() => '?').join(',')})`)
      params.push(...q.types)
    }
    for (const [field, values] of Object.entries(q.fields ?? {})) {
      if (values.length === 0) continue
      where.push(`i.rid IN (SELECT rid FROM item_fields WHERE field = ? AND value IN (${values.map(() => '?').join(',')}))`)
      params.push(field, ...values)
    }
    if (q.links === 'suspect') where.push(`EXISTS (${SUSPECT_SQL})`)
    else if (q.links === 'none') where.push('NOT EXISTS (SELECT 1 FROM links l WHERE l.rid = i.rid) AND NOT EXISTS (SELECT 1 FROM links l WHERE l.target = i.id)')
    if (q.incomplete) {
      // items missing a required field of their type; title and text are columns, the rest item_fields
      const ors: string[] = []
      // at most 200 types × 50 fields: a pulled schema with thousands made "Expression tree is too large" (SEC-WP3-18;
      // the schema keeps them all, the parser warns)
      for (const [type, all] of Object.entries(q.required ?? {}).slice(0, MAX_ITEM_TYPES)) {
        const fields = all.slice(0, MAX_REQUIRED)
        const missing = fields.map((f) => {
          if (f === 'title') return `trim(i.title, ${BLANKS}) = ''`
          if (f === 'text') return `trim(i.text, ${BLANKS}) = ''`
          params.push(f)
          // INDEXED BY: without it SQLite walks every row of that field for each item (3 s at 10k, 83 s at 50k — PERF-01)
          return `NOT EXISTS (SELECT 1 FROM item_fields x INDEXED BY item_fields_rid WHERE x.rid = i.rid AND x.field = ? AND trim(x.value, ${BLANKS}) <> '')`
        })
        if (missing.length === 0) continue
        ors.push(`(i.type = ? AND (${missing.join(' OR ')}))`)
        // the type parameter comes before its field parameters in the SQL text
        params.splice(params.length - fields.filter((f) => f !== 'title' && f !== 'text').length, 0, type)
      }
      where.push(ors.length ? `(${ors.join(' OR ')})` : '0')
    }
    if (q.gaps) {
      // items that break a coverage rule; the rules come from the schema through the workspace
      const ors = (q.rules ?? []).map((r) => gapSql(r, params))
      where.push(ors.length ? `(${ors.join(' OR ')})` : '0')
    }
    if (q.document !== undefined) {
      // the document is the first folder of the path; '' = files directly in requirements/
      // stored at indexing time (0.18.0; before: a range on the path)
      where.push('i.doc = ?')
      params.push(q.document)
    }
    if (q.parent !== undefined) {
      if (q.parent === null) {
        // the top level: also items whose parent is in another document or missing — a file copied by hand from
        // another document keeps its old parent and would otherwise have no place; stored as
        // `top` so this is an index lookup (the subquery cost 0.5 s at 50,000 items on CI)
        where.push('i.top = 1')
      } else {
        // children in the parent's own document only: a hand-moved child shows at its own document's top level,
        // not also under its old parent
        where.push('i.parent = ? AND i.doc IN (SELECT p.doc FROM items p WHERE p.id = ?)')
        params.push(q.parent, q.parent)
      }
    }
    return { whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '', params }
  }

  return {
    sync: (repo) => doSync(repo, false),

    async syncPaths(repo, paths) {
      await syncChain // after a running sync (its chunks must not be interleaved)
      useSchema(repo)
      const unique = [...new Set(paths)]
      const results = await mapLimit(unique, 16, async (path) => {
        const s = await stat(join(repo.folder, path)).catch(() => null)
        return { path, s, r: s ? await repo.readItemFile(path, { allKeysAsFields: true }) : null }
      })
      transaction(() => {
        touched.clear()
        for (const { path, s, r } of results) {
          removePath(path)
          if (!s || !r) {
            stmt.deleteFile.run(path)
            continue
          }
          if (r.ok) insertItem(path, r.item)
          stmt.upsertFile.run(path, s.mtimeMs, s.size, r.ok ? 1 : 0)
        }
        if (touched.size > 0) stmt.setTopFor.run(JSON.stringify([...touched]))
        touched.clear()
      })
    },

    repositoryIssues(): ItemIssue[] {
      const issues: ItemIssue[] = []
      for (const r of db.prepare('SELECT id, COUNT(*) AS n FROM items GROUP BY id HAVING n > 1').all() as { id: string; n: number }[]) {
        // usually a file copied by hand: "Give the copy a new ID"
        issues.push({ itemId: r.id, path: 'id', message: T.validate.sameIdFiles(r.n, r.id), severity: 'error', fix: 'copy-id' })
      }
      const broken = db
        .prepare('SELECT l.source, l.type, l.target FROM links l WHERE l.target <> l.source AND NOT EXISTS (SELECT 1 FROM items t WHERE t.id = l.target) ORDER BY l.source')
        .all() as { source: string; type: string; target: string }[]
      for (const r of broken) {
        issues.push({ itemId: r.source, path: 'links', message: `"${r.type}" link to ${r.target}, which does not exist.`, severity: 'error' })
      }
      const orphans = db
        .prepare('SELECT i.id, i.parent FROM items i WHERE i.parent IS NOT NULL AND i.parent <> i.id AND NOT EXISTS (SELECT 1 FROM items p WHERE p.id = i.parent) ORDER BY i.id')
        .all() as { id: string; parent: string }[]
      for (const r of orphans) {
        issues.push({ itemId: r.id, path: 'parent', message: T.coreMsg.parentMissing(r.parent as string), severity: 'error' })
      }
      const misnamed = db
        .prepare("SELECT id, path FROM items WHERE path <> id || '.md' AND substr(path, -length(id) - 4) <> '/' || id || '.md' ORDER BY id")
        .all() as { id: string; path: string }[]
      for (const r of misnamed) {
        issues.push({ itemId: r.id, path: 'file-name', message: T.coreMsg.fileNameWrong(r.path, r.id), severity: 'warning', fix: 'file-name' })
      }
      for (const r of db.prepare('SELECT path FROM files WHERE ok = 0 ORDER BY path').all() as { path: string }[]) {
        issues.push({ itemId: r.path, path: 'file', message: T.coreMsg.fileUnreadable, severity: 'error' })
      }
      return issues
    },
    rebuild: (repo) => doSync(repo, true),

    query(q: ItemQuery): QueryResult {
      const { whereSql, params } = whereOf(q)

      const by = q.sort?.by ?? 'id'
      const dir = q.sort?.descending ? 'DESC' : 'ASC'
      let orderSql: string
      const orderParams: string[] = []
      const fts = q.text?.trim() ? toFtsQuery(q.text) : null
      if (by === 'relevance' && q.text?.trim()) {
        // Exact ID first, then the best full-text matches. bm25 weights: ID ×4, title ×10, text ×1,
        // so a heading whose title matches beats a long text that mentions the words in passing.
        const exact = q.text.trim().toUpperCase()
        orderSql = "CASE WHEN i.id = ? THEN 0 WHEN i.id LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END"
        orderParams.push(exact, `${likeEscape(exact)}%`)
        if (fts) {
          orderSql += `, (SELECT bm25(items_fts, 4.0, 10.0, 1.0) FROM items_fts WHERE items_fts MATCH ? AND rowid = i.rid) ASC NULLS LAST`
          orderParams.push(fts)
        }
        orderSql += ', length(i.title), i.id'
      } else if (by === 'relevance') {
        orderSql = 'i.id'
      } else if (by.startsWith('field:')) {
        orderSql = `json_extract(i.fields_json, ?) IS NULL, json_extract(i.fields_json, ?) COLLATE NOCASE ${dir}, i.id`
        const pathExpr = `$."${by.slice(6).replace(/"/g, '')}"`
        orderParams.push(pathExpr, pathExpr)
      } else {
        const col = {
          id: 'i.id',
          type: 'i.type',
          title: 'i.title COLLATE NOCASE',
          order: 'i.ord IS NULL, i.ord',
          text: 'i.text COLLATE NOCASE',
          links: `(json_array_length(i.links_json) + (SELECT COUNT(*) FROM links l WHERE l.target = i.id))`
        }[by as 'id']
        orderSql = `${col} ${dir}, i.id`
        // All documents, top level, document order: one document after the other, each in its own order
        if (by === 'order' && q.parent === null && q.document === undefined) orderSql = `i.doc, ${orderSql}`
      }

      const total = (db.prepare(`SELECT COUNT(*) AS n FROM items i ${whereSql}`).get(...params) as { n: number }).n
      const limit = Math.max(0, Math.min(q.limit ?? 200, 10_000))
      const offset = Math.max(0, q.offset ?? 0)
      const rows = db
        .prepare(`SELECT i.*, ${COUNTS} FROM items i ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
        .all(...params, ...orderParams, limit, offset) as unknown as ItemRow[]
      return { total, items: rows.map((r) => shaped(r, q)) }
    },

    matching(q: ItemQuery): { rid: number; id: string }[] {
      const { whereSql, params } = whereOf(q)
      return db.prepare(`SELECT i.rid AS rid, i.id AS id FROM items i ${whereSql}`).all(...params) as { rid: number; id: string }[]
    },

    rows(rids: number[], shape: Pick<ItemQuery, 'brief' | 'textUpTo'> = {}): IndexedItem[] {
      if (rids.length === 0) return []
      const found = new Map<number, ItemRow>()
      // in slices well below SQLite's parameter limit
      for (let k = 0; k < rids.length; k += 5_000) {
        const part = rids.slice(k, k + 5_000)
        const got = db.prepare(`SELECT i.*, ${COUNTS} FROM items i WHERE i.rid IN (${part.map(() => '?').join(',')})`).all(...part) as unknown as (ItemRow & { rid: number })[]
        for (const r of got) found.set(r.rid, r)
      }
      return rids.flatMap((rid) => {
        const r = found.get(rid)
        return r ? [shaped(r, shape)] : []
      })
    },

    pathsOf: (id) => (db.prepare('SELECT path FROM items WHERE id = ? ORDER BY path').all(id) as { path: string }[]).map((r) => r.path),
    get(id) {
      const r = stmt.getById.get(id) as ItemRow | undefined
      return r ? rowToItem(r, fieldIds) : undefined
    },

    incomingLinks(id): LinkRef[] {
      return (stmt.incoming.all(id) as unknown as { id: string; type: string; suspect: number }[]).map((r) => ({ id: r.id, type: r.type, suspect: r.suspect === 1 }))
    },

    fingerprint(id) {
      return (stmt.fingerprint.get(id) as { fp: string } | undefined)?.fp
    },

    count: () => (stmt.count.get() as { n: number }).n,

    fieldValues: (field, limit) =>
      (db.prepare('SELECT trim(value) AS v, COUNT(*) AS n FROM item_fields WHERE field = ? AND trim(value) <> \'\' GROUP BY trim(value) ORDER BY n DESC, v LIMIT ?').all(field, limit) as { v: string }[]).map((r) => r.v),

    revision: () => revision,

    documentCounts: () => {
      // one pass for every document (PERF-02): '' = files directly in requirements/
      const rows = db.prepare('SELECT doc AS d, COUNT(*) AS n FROM items GROUP BY doc').all() as { d: string; n: number }[]
      return Object.fromEntries(rows.map((r) => [r.d, r.n]))
    },
    coverage(rules, document) {
      const docSql = document !== undefined ? ' AND i.doc = ?' : ''
      const docParams = document !== undefined ? [document] : []
      return rules.map((rule) => {
        const total = (db.prepare(`SELECT COUNT(*) AS n FROM items i WHERE i.type = ? AND ${NOT_OBSOLETE('i')}${docSql}`).get(rule.type, ...docParams) as { n: number }).n
        const params: (string | number | null)[] = []
        const sql = gapSql(rule, params)
        const gapCount = (db.prepare(`SELECT COUNT(*) AS n FROM items i WHERE ${sql}${docSql}`).get(...params, ...docParams) as { n: number }).n
        // the view lists the first ones; the table's filter shows them all
        const gaps = db.prepare(`SELECT i.id, i.title, i.doc FROM items i WHERE ${sql}${docSql} ORDER BY i.doc, i.ord, i.id LIMIT ${GAPS_LISTED}`).all(...params, ...docParams) as { id: string; title: string; doc: string }[]
        return { rule, total, gapCount, gaps: gaps.map((g) => ({ id: g.id, title: g.title, document: g.doc })) }
      })
    },
    typeUsage: () => ({
      items: Object.fromEntries((db.prepare('SELECT type AS t, COUNT(*) AS n FROM items GROUP BY type').all() as { t: string; n: number }[]).map((r) => [r.t, r.n])),
      links: Object.fromEntries((db.prepare('SELECT type AS t, COUNT(*) AS n FROM links GROUP BY type').all() as { t: string; n: number }[]).map((r) => [r.t, r.n]))
    }),

    structure: () =>
      (db.prepare('SELECT id, parent, ord, path FROM items ORDER BY ord IS NULL, ord, id').all() as { id: string; parent: string | null; ord: string | null; path: string }[]).map((r) => ({
        id: r.id,
        document: documentOfPath(r.path),
        ...(r.parent !== null ? { parent: r.parent } : {}),
        ...(r.ord !== null ? { order: r.ord } : {})
      })),

    close() {
      db.close()
    }
  }
}

