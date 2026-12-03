// CR102-16 (the owner, 23 Nov 2026; built for 1.0.3): a save that did not finish keeps its temporary file
// `<file>.<8 hex>.tmp` — the only copy of that edit. The store finds these copies, the workspace restores one through
// the normal save or discards it, and nothing outside a kept copy's name is ever touched.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'
import { keptCopyPath } from '../src/main/validate'
import { T } from '../src/shared/text'

const schemaFile = join(__dirname, '..', 'config', 'default-schema.yaml')
const base = mkdtempSync(join(tmpdir(), 'rq-kept-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined }
const minutesAgo = (n: number): Date => new Date(Date.now() - n * 60_000)

/** A project with two items, and a kept copy of the first with another title, written two minutes ago. */
async function project(name: string) {
  const root = join(base, name)
  const store = createFileRepositoryStore(schemaFile)
  const repo = await store.initialize(root)
  const a = repo.createItem('system-requirement', new Set(), { title: 'Brakes stop the car' })
  const b = repo.createItem('system-requirement', new Set([a.id]), { title: 'Lights work' })
  await repo.writeItem(a)
  await repo.writeItem(b)
  const aPath = repo.itemPath(a.id, a.document)
  const aFile = join(repo.folder, aPath)
  const typed = (await readFile(aFile, 'utf8')).replace('Brakes stop the car', 'Brakes stop the car within 40 m')
  const copy = `${aPath}.0a1b2c3d.tmp`
  await writeFile(join(repo.folder, copy), typed)
  await utimes(join(repo.folder, copy), minutesAgo(2), minutesAgo(2))
  await utimes(aFile, minutesAgo(3), minutesAgo(3))
  return { root, store, repo, a, b, aPath, copy }
}

describe('finding kept copies (store)', () => {
  it('lists a kept item copy with its ID, title, date and target; leaves out young copies and other .tmp names', async () => {
    const { repo, a, aPath, copy } = await project('find')
    await writeFile(join(repo.folder, 'notes.tmp'), 'not ours')
    const young = `${aPath}.ffffffff.tmp`
    await writeFile(join(repo.folder, young), 'a save in progress')
    const found = await repo.keptCopies?.()
    expect(found).toHaveLength(1)
    expect(found?.[0]).toMatchObject({ path: copy, target: aPath, kind: 'item', id: a.id, title: 'Brakes stop the car within 40 m', restorable: true, sameAsSaved: false, changedSince: false })
    // right after a failed save the young one counts too (it is unreadable as an item: Show and Discard only)
    // a copy whose time is a little ahead of the clock (Windows, right after writing) still counts with no minimum age
    const ahead = new Date(Date.now() + 2_000)
    await utimes(join(repo.folder, young), ahead, ahead)
    const all = await repo.keptCopies?.({ minAgeMs: 0 })
    expect(all?.map((c) => [c.path, c.restorable])).toEqual(expect.arrayContaining([[copy, true], [young, false]]))
  })

  it('marks a copy that equals the saved file, and one whose file changed after it', async () => {
    const { repo, a, aPath, copy } = await project('flags')
    await writeFile(join(repo.folder, `${aPath}.11111111.tmp`), await readFile(join(repo.folder, aPath), 'utf8'))
    await utimes(join(repo.folder, `${aPath}.11111111.tmp`), minutesAgo(5), minutesAgo(5))
    await repo.writeItem({ ...a, title: 'changed later' })
    const found = await repo.keptCopies?.()
    const byPath = new Map(found?.map((c) => [c.path, c]))
    expect(byPath.get(copy)?.changedSince).toBe(true)
    expect(byPath.get(`${aPath}.11111111.tmp`)).toMatchObject({ changedSince: true, sameAsSaved: false })
    // newest first
    expect(found?.[0]?.path).toBe(copy)
  })

  it("lists the schema's kept copy as 'other' (Show and Discard only)", async () => {
    const { repo } = await project('schema')
    const rel = `${repo.metaDir}/schema.yaml.22222222.tmp`
    await writeFile(join(repo.folder, rel), 'version: 1\n')
    await utimes(join(repo.folder, rel), minutesAgo(2), minutesAgo(2))
    const c = (await repo.keptCopies?.())?.find((x) => x.path === rel)
    expect(c).toMatchObject({ kind: 'other', target: `${repo.metaDir}/schema.yaml`, restorable: false })
  })

  it('removes only a kept copy; refuses any other path', async () => {
    const { repo, aPath, copy } = await project('remove')
    for (const bad of [aPath, `../${aPath}.0a1b2c3d.tmp`, 'items/../../x.md.0a1b2c3d.tmp', 'notes.tmp', 'x.txt.0a1b2c3d.tmp']) {
      await expect(repo.removeKeptCopy?.(bad)).rejects.toThrow()
    }
    expect(existsSync(join(repo.folder, aPath))).toBe(true)
    await repo.removeKeptCopy?.(copy)
    expect(existsSync(join(repo.folder, copy))).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('refuses a copy in a linked folder, and a linked copy (SEC-103-03/13)', async () => {
    const { repo } = await project('links')
    const { mkdirSync, symlinkSync, writeFileSync: wfs, existsSync: ex } = await import('node:fs')
    const outside = join(base, 'outside-links')
    mkdirSync(outside, { recursive: true })
    wfs(join(outside, 'victim.md.0a1b2c3d.tmp'), 'keep me')
    symlinkSync(outside, join(repo.folder, 'linked'), 'dir')
    await expect(repo.removeKeptCopy?.('linked/victim.md.0a1b2c3d.tmp')).rejects.toThrow()
    wfs(join(outside, 'target.txt'), 'keep me too')
    symlinkSync(join(outside, 'target.txt'), join(repo.folder, 'REQ-LINKED.md.0a1b2c3d.tmp'))
    await expect(repo.removeKeptCopy?.('REQ-LINKED.md.0a1b2c3d.tmp')).rejects.toThrow()
    expect(ex(join(outside, 'victim.md.0a1b2c3d.tmp')) && ex(join(outside, 'target.txt'))).toBe(true)
  })

  it('the window call checks the path before the core does', () => {
    expect(keptCopyPath('items/REQ-ABCDEFG.md.0a1b2c3d.tmp')).toBe('items/REQ-ABCDEFG.md.0a1b2c3d.tmp')
    for (const bad of ['../x.md.0a1b2c3d.tmp', 'a/b/c.md.0a1b2c3d.tmp', 'items/REQ.md', 42, 'C:\\x.md.0a1b2c3d.tmp', 'x:y.md.0a1b2c3d.tmp', 'x.md:s.0a1b2c3d.tmp', 'CON.md.0a1b2c3d.tmp', 'items/nul.md.0a1b2c3d.tmp', 'COM¹.md.0a1b2c3d.tmp', 'CONIN$.md.0a1b2c3d.tmp', 'x\u0001.md.0a1b2c3d.tmp']) expect(() => keptCopyPath(bad)).toThrow()
  })
})

describe('restoring and discarding (workspace)', () => {
  const open = async (name: string) => {
    const p = await project(name)
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: p.root })
    const userDir = join(base, `${name}-user`)
    const ws = createWorkspace({
      store: p.store,
      git: createSystemGitAdapter(),
      openIndex: (r: string) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(r))),
      userDir,
      log: quiet,
      watchFiles: false
    })
    await ws.open(p.root)
    return { ...p, ws }
  }

  it('Restore writes the copy through the normal save, deletes the copy and shows the new title', async () => {
    const { ws, repo, a, copy } = await open('restore')
    try {
      expect(await ws.keptCopies()).toHaveLength(1)
      const r = await ws.restoreKeptCopy(copy)
      expect(r).toMatchObject({ ok: true, id: a.id })
      expect((await ws.getItem(a.id))?.item.title).toBe('Brakes stop the car within 40 m')
      expect(ws.query({ text: 'within' }).total).toBe(1)
      expect(existsSync(join(repo.folder, copy))).toBe(false)
      expect(await ws.keptCopies()).toEqual([])
      // gone now: a second Restore says so
      expect(await ws.restoreKeptCopy(copy)).toEqual({ ok: false, message: T.kept.gone })
    } finally {
      await ws.close?.()
    }
  })

  it('a copy whose file changed (or was deleted) since is marked, and Restore (after the window asked) writes it through', async () => {
    const { ws, repo, a, aPath, copy } = await open('changed')
    try {
      await repo.writeItem({ ...a, title: 'changed later' })
      expect((await ws.keptCopies()).find((c) => c.path === copy)?.changedSince).toBe(true)
      expect(await ws.restoreKeptCopy(copy)).toMatchObject({ ok: true })
      expect((await ws.getItem(a.id))?.item.title).toBe('Brakes stop the car within 40 m')
      // a target deleted since counts as changed too (CR103-05)
      const again = `${aPath}.44444444.tmp`
      const { writeFile: wf, unlink } = await import('node:fs/promises')
      await wf(join(repo.folder, again), await readFile(join(repo.folder, aPath), 'utf8'))
      await unlink(join(repo.folder, aPath))
      expect((await ws.keptCopies(true)).find((c) => c.path === again)?.changedSince).toBe(true)
    } finally {
      await ws.close?.()
    }
  })

  it('a copy that cannot be read as an item is not restored', async () => {
    const { ws, repo, aPath } = await open('unreadable')
    try {
      const bad = `${aPath}.33333333.tmp`
      await writeFile(join(repo.folder, bad), '---\nnot: [an item\n')
      expect(await ws.restoreKeptCopy(bad)).toEqual({ ok: false, message: T.kept.notRestorable })
      expect(existsSync(join(repo.folder, bad))).toBe(true)
    } finally {
      await ws.close?.()
    }
  })

  it('Discard deletes the copy and leaves the item as it was', async () => {
    const { ws, repo, a, copy } = await open('discard')
    try {
      expect((await ws.discardKeptCopy(copy)).ok).toBe(true)
      expect(existsSync(join(repo.folder, copy))).toBe(false)
      expect((await ws.getItem(a.id))?.item.title).toBe('Brakes stop the car')
      expect(await ws.keptCopyFile('../x.md.0a1b2c3d.tmp')).toBeNull()
      // CR103-11: only a copy the store lists — a .tmp somewhere else is not shown
      expect(await ws.keptCopyFile('.reqochet/x.md.0a1b2c3d.tmp')).toBeNull()
    } finally {
      await ws.close?.()
    }
  })
})
