// 1.0.3 (CTO go, 26 Nov 2026): bulk writes are flushed to the disk once, at the end of the queued action — on the
// Windows runner +27% for 10,000 files instead of +470% for a flush per file (tests/measure-flush-1.0.3). A failed flush
// is logged and shown in the window, never silent; the action's own result stays as it is.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

const flushed = vi.hoisted(() => ({ files: [] as string[], failWith: null as string | null }))
vi.mock('../src/modules/safe-files', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/modules/safe-files')>()
  return {
    ...real,
    flushFile: async (file: string) => {
      if (flushed.failWith) throw new Error(flushed.failWith)
      flushed.files.push(String(file).split('\\').join('/'))
      return real.flushFile(file)
    }
  }
})

const { createSystemGitAdapter } = await import('../src/modules/git-adapter')
const { createSqliteIndexCache } = await import('../src/modules/index-cache')
const { createFileRepositoryStore } = await import('../src/modules/repository-store')
const { generateItems } = await import('../src/modules/sample-data')
const { cacheFileName, createWorkspace } = await import('../src/modules/workspace')
const { T } = await import('../src/shared/text')

const schemaFile = join(__dirname, '..', 'config', 'default-schema.yaml')
const base = mkdtempSync(join(tmpdir(), 'rq-bulkflush-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

describe('the repository remembers unflushed writes (1.0.3)', () => {
  it('flushes each bulk-written file once, skips the flushed save, and forgets them afterwards', async () => {
    const store = createFileRepositoryStore(schemaFile)
    const repo = await store.initialize(join(base, 'store'))
    const items = generateItems(repo.schema, { count: 4 })
    flushed.files.length = 0
    for (const item of items) await repo.writeItem(item)
    // the editor's save is flushed at once: not again at the end
    await repo.writeItem({ ...items[0]!, title: 'typed' }, { flush: true })
    // a file deleted later in the same action is nothing to flush
    await unlink(join(repo.folder, repo.itemPath(items[3]!.id, items[3]!.document)))
    const report = await repo.flushWrites?.()
    expect(report).toEqual({ flushed: 3, failed: [] })
    expect(flushed.files.map((f) => f.split('/').pop()).sort()).toEqual([`${items[1]!.id}.md`, `${items[2]!.id}.md`, `${items[3]!.id}.md`].sort())
    expect(await repo.flushWrites?.()).toEqual({ flushed: 0, failed: [] })
  })
})

describe('the workspace flushes at the end of a queued action (1.0.3)', () => {
  const setup = async (name: string) => {
    const root = join(base, name)
    const store = createFileRepositoryStore(schemaFile)
    const repo = await store.initialize(root)
    for (const item of generateItems(repo.schema, { count: 6 })) await repo.writeItem(item)
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
    const userDir = join(base, `${name}-user`)
    const errors: string[] = []
    const notices: string[] = []
    const ws = createWorkspace({
      store,
      git: createSystemGitAdapter(),
      openIndex: (r: string) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(r))),
      userDir,
      log: { info: () => undefined, warn: () => undefined, error: (m: string) => void errors.push(m) },
      watchFiles: false,
      notify: (m: string) => void notices.push(m)
    })
    await ws.open(root)
    const ids = ws.query({ limit: 3 }).items.map((i) => i.id)
    return { ws, ids, errors, notices }
  }

  it('"change many" ends with every changed file flushed', async () => {
    const { ws, ids, errors, notices } = await setup('ok')
    try {
      flushed.files.length = 0
      const r = await ws.changeItems(ids, { kind: 'set', field: 'owner', value: 'Team A' })
      expect(r).toMatchObject({ ok: true, changed: 3 })
      expect(flushed.files.map((f) => f.split('/').pop()!.replace('.md', '')).sort()).toEqual([...ids].sort())
      expect(errors).toEqual([])
      expect(notices).toEqual([])
    } finally {
      await ws.close?.()
    }
  })

  it('a failed flush is logged and shown, and the action still reports what it wrote', async () => {
    const { ws, ids, errors, notices } = await setup('fail')
    try {
      flushed.failWith = 'EIO: i/o error, fsync'
      const r = await ws.changeItems(ids, { kind: 'set', field: 'owner', value: 'Team B' })
      expect(r).toMatchObject({ ok: true, changed: 3 })
      expect(errors).toHaveLength(1)
      expect(errors[0]).toContain('EIO')
      expect(notices).toHaveLength(1)
      expect(notices[0]).toBe(T.wsMsg.flushFailed(3, notices[0]!.split('(first: ')[1]!.split(' — ')[0]!, 'EIO: i/o error, fsync'))
      // the files are written all the same
      const got = await ws.getItem(ids[0]!)
      expect(got?.item.fields['owner']).toBe('Team B')
      // QA-2: the disk keeps failing — logged again, but the notice is not repeated within a minute
      await ws.changeItems(ids, { kind: 'set', field: 'owner', value: 'Team C' })
      expect(errors).toHaveLength(2)
      expect(notices).toHaveLength(1)
    } finally {
      flushed.failWith = null
      await ws.close?.()
    }
  })
})
