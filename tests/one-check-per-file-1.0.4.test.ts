// 1.0.4 (tauri lesson "one lstat per file"): the index build and loadAll read files the folder listing has just checked,
// so readItemFile takes the listing's entry instead of checking again (on Windows every check opens the file). The
// listing's checks still decide: a link is left out, a file over 5 MB is not read.
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { generateItems } from '../src/modules/sample-data'

const schemaFile = join(__dirname, '..', 'config', 'default-schema.yaml')
const base = mkdtempSync(join(tmpdir(), 'rq-onecheck-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('one check per listed file (1.0.4)', () => {
  it('a listed file is read with the listing’s entry; the listing still leaves out links and large files', async () => {
    const repo = await createFileRepositoryStore(schemaFile).initialize(join(base, 'repo'))
    const [a, b, c] = generateItems(repo.schema, { count: 3 })
    for (const i of [a!, b!, c!]) await repo.writeItem(i)
    const pathB = join(repo.folder, repo.itemPath(b!.id))
    writeFileSync(pathB, readFileSync(pathB, 'utf8') + 'x'.repeat(6_000_000))
    if (process.platform !== 'win32') {
      const pathC = join(repo.folder, repo.itemPath(c!.id))
      const outside = join(base, 'outside.md')
      writeFileSync(outside, readFileSync(pathC, 'utf8'))
      rmSync(pathC)
      symlinkSync(outside, pathC)
    }
    const listed = await repo.listItemFiles()
    // the link is not listed at all
    expect(listed.map((f) => f.path).sort()).toEqual(process.platform !== 'win32' ? [repo.itemPath(a!.id), repo.itemPath(b!.id)].sort() : listed.map((f) => f.path).sort())
    const results = await Promise.all(listed.map((f) => repo.readItemFile(f.path, { listed: f })))
    const byPath = new Map(listed.map((f, k) => [f.path, results[k]!]))
    expect(byPath.get(repo.itemPath(a!.id))?.ok).toBe(true)
    // over 5 MB by the listing's size: not read
    expect(byPath.get(repo.itemPath(b!.id))).toMatchObject({ ok: false })
    const all = await repo.loadAll()
    // on Windows no link is made (it needs extra rights): c stays a normal item there
    expect(all.items.map((i) => i.id).sort()).toEqual((process.platform !== 'win32' ? [a!.id] : [a!.id, c!.id]).sort())
  })

  it('an entry for another path is ignored: that file is checked as before', async () => {
    const repo = await createFileRepositoryStore(schemaFile).initialize(join(base, 'repo2'))
    const [a] = generateItems(repo.schema, { count: 1 })
    await repo.writeItem(a!)
    const pathA = join(repo.folder, repo.itemPath(a!.id))
    writeFileSync(pathA, readFileSync(pathA, 'utf8') + 'x'.repeat(6_000_000))
    const r = await repo.readItemFile(repo.itemPath(a!.id), { listed: { path: 'other.md', mtimeMs: 0, size: 10 } })
    expect(r.ok).toBe(false)
  })
})
