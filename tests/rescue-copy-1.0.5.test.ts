// D-7 (the owner, 5 Dec 2026): "Reload" after a conflict keeps the typed version as a kept copy first — it is listed
// like a copy a failed save leaves, and restoring it brings the typed text back (checked against the current file).
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'

const base = mkdtempSync(join(tmpdir(), 'rq-rescue-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined }

describe('rescue copy on Reload after a conflict (1.0.5)', () => {
  it('keeps the typed version as a listed copy that can be restored', async () => {
    const root = join(base, 'p')
    const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
    const repo = await store.initialize(root)
    const a = repo.createItem('system-requirement', new Set(), { title: 'Brakes stop the car' })
    await repo.writeItem(a)
    const ws = createWorkspace({ store, git: createSystemGitAdapter(), openIndex: (r: string) => createSqliteIndexCache(join(base, 'cache', cacheFileName(r))), userDir: join(base, 'user'), log: quiet, watchFiles: false })
    await ws.open(root)
    const opened = await ws.getItem(a.id)
    // someone else changes the file meanwhile; our save is refused as a conflict
    const file = join(repo.folder, repo.itemPath(a.id, a.document))
    await writeFile(file, (await readFile(file, 'utf8')).replace('Brakes stop the car', 'Brakes stop the car (colleague)'))
    const typed = { ...opened!.item, title: 'Brakes stop the car within 40 m' }
    const saved = await ws.saveItem(typed, opened!.revision)
    expect(saved.ok).toBe(false)
    // "Reload": the typed version is kept first
    const kept = await ws.keepRescueCopy(typed)
    expect(kept.ok).toBe(true)
    const list = await ws.keptCopies(true)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ kind: 'item', id: a.id })
    const restored = await ws.restoreKeptCopy(list[0]!.path)
    expect(restored.ok).toBe(true)
    expect((await ws.getItem(a.id))?.item.title).toBe('Brakes stop the car within 40 m')
    expect(await ws.keptCopies(true)).toEqual([])
    ws.close()
  })
})
