// QA 1.0.3: edge cases for kept copies, the end-of-action flush, PDF print parts, multi-line commit messages, Copy results.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore, type RepositoryStore } from '../src/modules/repository-store'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'

const R = join(__dirname, '..')
const schemaFile = join(R, 'config', 'default-schema.yaml')
const base = mkdtempSync(join(tmpdir(), 'rq-qa103-'))
// every workspace is closed before the folder goes: Windows refuses to delete an open (memory-mapped) index file
// (the 1.0.3 test build: EBUSY)
const opened: { close?: () => Promise<void> | void }[] = []
afterAll(async () => {
  for (const ws of opened) await ws.close?.()
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined }
const ago = (n: number): Date => new Date(Date.now() - n * 60_000)

async function mk(name: string, wrap?: (s: RepositoryStore) => RepositoryStore, notify?: (m: string) => void) {
  const root = join(base, name)
  const raw = createFileRepositoryStore(schemaFile)
  const repo = await raw.initialize(root)
  const a = repo.createItem('system-requirement', new Set(), { title: 'Alpha' })
  await repo.writeItem(a)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: root })
  const store = wrap ? wrap(raw) : raw
  const ws = createWorkspace({ store, git: createSystemGitAdapter(), openIndex: (r: string) => createSqliteIndexCache(join(base, 'cache', cacheFileName(r))), userDir: join(base, 'user-' + name), log: quiet, watchFiles: false, notify })
  opened.push(ws)
  await ws.open(root)
  return { root, ws, repo, a, folder: repo.folder, aPath: repo.itemPath(a.id, a.document) }
}

describe('kept copies - edges', () => {
  it('a symlink named like a kept copy is not listed and cannot be used to delete outside', async () => {
    const { repo, aPath, folder } = await mk('sym')
    const outside = join(base, 'outside.txt')
    await writeFile(outside, 'precious')
    const link = `${aPath}.deadbeef.tmp`
    symlinkSync(outside, join(folder, link))
    expect((await repo.keptCopies?.({ minAgeMs: 0 }))?.map((c) => c.path)).not.toContain(link)
    await repo.removeKeptCopy?.(link).catch(() => undefined)
    expect(existsSync(outside)).toBe(true)
  })
  it('refuses traversal and upper-case hex names', async () => {
    const { repo, aPath } = await mk('names')
    for (const p of [`../x.md.0a1b2c3d.tmp`, `${aPath}.0A1B2C3D.tmp`, `a/b/c.md.0a1b2c3d.tmp`, `.reqochet/other.yaml.0a1b2c3d.tmp`, `${aPath}.0a1b2c3d.tmp.tmp`]) {
      await expect(repo.removeKeptCopy?.(p)).rejects.toThrow()
    }
  })
  it('discarding a copy that is already gone is an error result, not a crash', async () => {
    const { ws, aPath } = await mk('gone')
    const r = await ws.discardKeptCopy(`${aPath}.0a1b2c3d.tmp`)
    expect(typeof r.ok).toBe('boolean')
  })
  it('restore: copy whose target was deleted meanwhile recreates the item; copy removed afterwards', async () => {
    const { ws, repo, a, aPath, folder } = await mk('restore-del')
    const text = await readFile(join(folder, aPath), 'utf8')
    const copy = `${aPath}.0a1b2c3d.tmp`
    await writeFile(join(folder, copy), text.replace('Alpha', 'Alpha edited'))
    await utimes(join(folder, copy), ago(2), ago(2))
    rmSync(join(folder, aPath))
    const r = await ws.restoreKeptCopy(copy)
    expect(r.ok).toBe(true)
    expect(existsSync(join(folder, copy))).toBe(false)
    expect((await repo.readItem(a.id))?.ok).toBe(true)
  })
  it('restore: a copy whose header ID differs from its target name must not leave the copy deleted with the target untouched', async () => {
    const { ws, folder, aPath } = await mk('restore-id')
    const text = await readFile(join(folder, aPath), 'utf8')
    const copy = `${aPath}.0a1b2c3d.tmp`
    await writeFile(join(folder, copy), text.replace(/^id: .*$/m, 'id: REQ-ZZZZZZZ').replace('Alpha', 'Other'))
    await utimes(join(folder, copy), ago(2), ago(2))
    const before = await readFile(join(folder, aPath), 'utf8')
    const r = await ws.restoreKeptCopy(copy)
    // either refused (copy kept) or restored into the target; never both "ok" and target unchanged
    if (r.ok) expect(await readFile(join(folder, aPath), 'utf8')).not.toBe(before)
    else expect(existsSync(join(folder, copy))).toBe(true)
  })
  it('restore of an empty or binary-garbage copy is refused and keeps the file', async () => {
    const { ws, folder, aPath } = await mk('restore-bad')
    const copy = `${aPath}.0a1b2c3d.tmp`
    await writeFile(join(folder, copy), Buffer.from([0, 255, 254, 1, 2]))
    await utimes(join(folder, copy), ago(2), ago(2))
    const r = await ws.restoreKeptCopy(copy)
    expect(r.ok).toBe(false)
    expect(existsSync(join(folder, copy))).toBe(true)
    await writeFile(join(folder, copy), '')
    await utimes(join(folder, copy), ago(2), ago(2))
    expect((await ws.restoreKeptCopy(copy)).ok).toBe(false)
  })
  it('a kept copy of schema.yaml is listed as "other" and not restorable', async () => {
    const { repo, ws, folder } = await mk('schema')
    const rel = `${repo.metaDir}/schema.yaml.0a1b2c3d.tmp`
    await writeFile(join(folder, rel), 'x: 1')
    await utimes(join(folder, rel), ago(2), ago(2))
    const c = (await ws.keptCopies(false)).find((k) => k.path === rel)
    expect(c).toMatchObject({ kind: 'other', restorable: false })
    expect((await ws.restoreKeptCopy(rel)).ok).toBe(false)
  })
  it('a kept copy in an Arabic-named document folder is found', async () => {
    const { repo, folder, a } = await mk('arabic')
    await mkdir(join(folder, 'مواصفات'), { recursive: true })
    const rel = `مواصفات/${a.id}.md.0a1b2c3d.tmp`
    await writeFile(join(folder, rel), 'x')
    await utimes(join(folder, rel), ago(2), ago(2))
    expect((await repo.keptCopies?.())?.map((c) => c.path)).toContain(rel)
  })
})

describe('end-of-action flush - edges', () => {
  it('a throwing flushWrites notifies once and the action keeps its result', async () => {
    const msgs: string[] = []
    const { ws, a } = await mk('flushfail', (s) => ({
      ...s,
      open: async (...x: Parameters<RepositoryStore['open']>) => {
        const r = await s.open(...x)
        return { ...r, flushWrites: async () => { throw new Error('disk gone') } }
      }
    }) as RepositoryStore, (m) => msgs.push(m))
    const cur = await ws.getItem(a.id)
    expect(cur).toBeTruthy()
    const r = await ws.discardKeptCopy('x.md.0a1b2c3d.tmp')
    expect(typeof r.ok).toBe('boolean')
    expect(msgs.length).toBeGreaterThan(0)
    expect(msgs.join('')).toContain('disk gone')
  })
  it('flushWrites returns an empty report when nothing is waiting, twice in a row', async () => {
    const { repo } = await mk('flushempty')
    await repo.flushWrites?.()
    expect(await repo.flushWrites?.()).toEqual({ flushed: 0, failed: [] })
    expect(await repo.flushWrites?.()).toEqual({ flushed: 0, failed: [] })
  })
  it('a file deleted before the flush is reported as failed, not thrown, and later flushes are clean', async () => {
    const { repo, a, folder, aPath } = await mk('flushdeleted')
    await repo.writeItem({ ...a, title: 'B' })
    rmSync(join(folder, aPath))
    const rep = await repo.flushWrites?.()
    expect((rep?.flushed ?? 0) + (rep?.failed.length ?? 0)).toBe(1)
    expect((await repo.flushWrites?.())?.failed).toEqual([])
  })
})

describe('commit with summary + details', () => {
  const msg = (summary: string, details: string) => (details.trim() ? `${summary.trim()}\n\n${details.trim()}` : summary.trim())
  it('keeps subject and body apart, also for a leading dash, Arabic, quotes and CRLF', async () => {
    const { ws, repo, a, root } = await mk('commit')
    await repo.writeItem({ ...a, title: 'Changed' })
    const m = msg('-n "quoted" مرحبا', 'line1\r\nline2 $(rm -rf x) `y`')
    const r = await ws.commit(m)
    expect(r.ok).toBe(true)
    const subject = execFileSync('git', ['log', '-1', '--format=%s'], { cwd: root, encoding: 'utf8' }).trim()
    const body = execFileSync('git', ['log', '-1', '--format=%b'], { cwd: root, encoding: 'utf8' })
    expect(subject).toBe('-n "quoted" مرحبا')
    expect(body).toContain('$(rm -rf x) `y`')
  })
  // 1.0.3: the test build failed here on Windows (a message on the command line breaks past ~32,000 characters); Git now
  // reads it from a file. 200,000 characters also break Linux's 128 KB limit for one argument, so this fails everywhere
  // if the message goes back on the command line.
  it('a 200,000-character message is accepted by git and kept whole', async () => {
    const { ws, repo, a, root } = await mk('commit-big')
    await repo.writeItem({ ...a, title: 'Changed' })
    const body = 'x'.repeat(199_000)
    expect((await ws.commit(msg('s', body))).ok).toBe(true)
    const { execFileSync } = await import('node:child_process')
    expect(execFileSync('git', ['log', '-1', '--format=%b'], { cwd: root, maxBuffer: 1e7 }).toString().trim()).toBe(body)
  })
})

describe('print parts - edges', () => {
  it('an export of one chosen item with no trace table is one part with the footer', async () => {
    const { ws, a } = await mk('p-one')
    const out = await ws.exportItems({ scope: 'chosen', ids: [a.id], columns: ['id', 'title'], traceTable: false, format: 'pdf' })
    const p = out.content as string[]
    expect(p.length).toBe(2) // title+contents, the item
    expect(p[p.length - 1]).toContain('<footer')
    expect(p.every((x) => x.trim().endsWith('</html>'))).toBe(true)
  })
  it('an export with nothing chosen does not crash and has one part with title and footer', async () => {
    const { ws } = await mk('p-empty')
    const out = await ws.exportItems({ scope: 'chosen', ids: [], columns: ['id', 'title'], traceTable: true, format: 'pdf' })
    const p = out.content as string[]
    expect(p.length).toBe(1)
    expect(p[0]).toContain('<footer')
    expect(out.count).toBe(0)
  })
  it('every internal link in every part has a target in the same part (stand-ins), with tiny parts', async () => {
    const { itemsToPrintParts } = await import('../src/modules/import-export')
    const { ws, repo, a } = await mk('p-links')
    let prev = a
    for (let i = 0; i < 6; i++) {
      const it = repo.createItem('system-requirement', new Set(), { title: `T${i} <b>&"x"` })
      await repo.writeItem({ ...it, links: [{ target: prev.id, type: 'derives-from', confirmed: '' }] } as typeof it)
      prev = it
    }
    const html = (await ws.exportItems({ scope: 'all', columns: ['id', 'title', 'links', 'linkedFrom'], traceTable: true, format: 'html' })).content as string
    expect(html.length).toBeGreaterThan(0)
    const out = (await ws.exportItems({ scope: 'all', columns: ['id', 'title', 'links', 'linkedFrom'], traceTable: true, format: 'pdf' })).content as string[]
    expect(out.length).toBeGreaterThanOrEqual(2)
    for (const part of out) {
      const ids = new Set([...part.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))
      for (const m of part.matchAll(/href="#([^"]+)"/g)) expect(ids.has(m[1] as string)).toBe(true)
    }
    expect(typeof itemsToPrintParts).toBe('function')
  })
  it('a link to an item that is not in the export (deleted target) still has a stand-in target', async () => {
    const { ws, repo, a } = await mk('p-dangling')
    await repo.writeItem({ ...a, links: [{ target: 'REQ-0000000', type: 'derives-from', confirmed: '' }] } as typeof a)
    const out = (await ws.exportItems({ scope: 'all', columns: ['id', 'title', 'links'], traceTable: true, format: 'pdf' })).content as string[]
    for (const part of out) {
      const ids = new Set([...part.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))
      for (const m of part.matchAll(/href="#([^"]+)"/g)) expect(ids.has(m[1] as string)).toBe(true)
    }
  })
})
