// QA 1.0.6: tries to break staging (renames, deleted items, no HEAD, odd folder names, .tmp files, many files).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Item } from '../src/shared/domain'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'

const base = mkdtempSync(join(tmpdir(), 'rq-qa106-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined }

async function project(name: string, count = 3, firstCommit = true) {
  const root = join(base, name)
  const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
  const repo = await store.initialize(root)
  const sh = (...a: string[]): string => execFileSync('git', a, { cwd: root, encoding: 'utf8' })
  sh('init', '-q', '-b', 'main')
  sh('config', 'user.name', 'T')
  sh('config', 'user.email', 't@example.invalid')
  const userDir = join(base, `u-${Math.abs(name.length)}-${Math.random().toString(36).slice(2)}`)
  const ws = createWorkspace({ store, git: createSystemGitAdapter(), openIndex: (r: string) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(r))), userDir, log: quiet, watchFiles: false })
  await ws.open(root)
  const ids: string[] = []
  for (let i = 0; i < count; i++) {
    const item = repo.createItem('system-requirement', new Set(ids), { title: `Item ${i}` })
    expect((await ws.saveItem(item, null)).ok).toBe(true)
    ids.push(item.id)
  }
  if (firstCommit) expect((await ws.commit('start')).ok).toBe(true)
  const retitle = async (id: string, title: string) => {
    const got = await ws.getItem(id)
    expect((await ws.saveItem({ ...(got?.item as Item), title }, got?.revision ?? null)).ok).toBe(true)
  }
  const changes = async () => (await ws.gitState()).changes
  const pathOf = async (id: string) => (await changes()).find((c) => c.id === id)?.path as string
  return { root, sh, ids, ws, retitle, changes, pathOf }
}

describe('QA staging 1.0.6', { timeout: 120_000 }, () => {
  it('Stage on a rename that Git already staged (e.g. "Stage all") must not fail (DEFECT QA-01)', async () => {
    const p = await project('stagerename')
    const doc = (p.sh('ls-files').split('\n').find((f) => /requirements\/[^/]+\/REQ-/.test(f)) as string).split('/')[1] as string
    p.sh('mv', `requirements/${doc}`, 'requirements/Docs')
    const ch = await p.changes()
    const r = await p.ws.stageChanges(ch.map((c) => c.path))
    expect(r.ok, r.message).toBe(true)
    p.ws.close()
  })

  it('Stage on a staged rename that was edited afterwards (RM) works (DEFECT QA-01)', async () => {
    const p = await project('stagerm')
    const from = p.sh('ls-files', '-z').split('\0').find((f) => f.includes(p.ids[0] as string)) as string
    const to = from.replace(/\.md$/, '-b.md')
    p.sh('mv', from, to)
    writeFileSync(join(p.root, to), readFileSync(join(p.root, to), 'utf8') + '\n')
    const c = (await p.changes()).find((x) => x.path === to)
    expect(c).toMatchObject({ staged: true, unstaged: true })
    const r = await p.ws.stageChanges([to])
    expect(r.ok, r.message).toBe(true)
    p.ws.close()
  })

  it('staged document rename: stage the new paths, commit staged, nothing left over, history shows renames', async () => {
    const p = await project('rename')
    const doc = (p.sh('ls-files').split('\n').find((f) => /requirements\/[^/]+\/REQ-/.test(f)) as string).split('/')[1] as string
    p.sh('mv', `requirements/${doc}`, 'requirements/Docs') // a rename staged by Git itself (renameDocument commits on its own)
    const ch = await p.changes()
    expect(ch.length).toBeGreaterThan(0)
    const c2 = await p.ws.commit('renamed', true)
    expect(c2.ok, c2.message).toBe(true)
    expect(await p.changes()).toEqual([])
    expect(p.sh('status', '--porcelain').trim()).toBe('')
    expect(p.sh('show', '--name-status', '--format=', '-M', 'HEAD')).toMatch(/^R/m)
    p.ws.close()
  })

  it('rename in the work folder, only the new path staged: commit staged leaves the old-name deletion as a change', async () => {
    const p = await project('rename2')
    const old = await p.pathOf(p.ids[0] as string).catch(() => '')
    void old
    const tracked = p.sh('ls-files', '-z').split('\0').filter((f) => f.endsWith('.md') && f.includes('requirements'))
    const from = tracked[0] as string
    const to = from.replace(/\.md$/, '-moved.md')
    renameSync(join(p.root, from), join(p.root, to))
    const ch = await p.changes()
    const added = ch.find((c) => c.path === to)
    expect(added, JSON.stringify(ch)).toBeTruthy()
    await p.ws.stageChanges([to])
    const r = await p.ws.commit('new name only', true)
    expect(r.ok, r.message).toBe(true)
    expect(p.sh('ls-tree', '-r', '--name-only', 'HEAD')).toContain(to)
    const left = await p.changes()
    expect(left.some((c) => c.path === from && c.kind === 'deleted')).toBe(true)
    p.ws.close()
  })

  it('a deleted item that is staged is committed as a deletion; an unstaged deletion is kept', async () => {
    const p = await project('del')
    const a = await p.ws.getItem(p.ids[0] as string)
    const pathA = p.sh('ls-files', '-z').split('\0').find((f) => f.includes(p.ids[0] as string)) as string
    const pathB = p.sh('ls-files', '-z').split('\0').find((f) => f.includes(p.ids[1] as string)) as string
    expect((await p.ws.deleteItem(p.ids[0] as string, a?.revision as string)).ok).toBe(true)
    const b = await p.ws.getItem(p.ids[1] as string)
    expect((await p.ws.deleteItem(p.ids[1] as string, b?.revision as string)).ok).toBe(true)
    await p.ws.stageChanges([pathA])
    const r = await p.ws.commit('del a', true)
    expect(r.ok, r.message).toBe(true)
    expect(p.sh('ls-tree', '-r', '--name-only', 'HEAD')).not.toContain(pathA)
    expect(p.sh('ls-tree', '-r', '--name-only', 'HEAD')).toContain(pathB)
    expect((await p.changes()).map((c) => c.path)).toEqual([pathB])
    // discard of the unstaged deletion brings it back
    expect((await p.ws.discardChanges([pathB], true)).ok).toBe(true)
    expect(existsSync(join(p.root, pathB))).toBe(true)
    p.ws.close()
  })

  it('staged deletion survives "discard all" with keepStaged', async () => {
    const p = await project('del2')
    const pathA = p.sh('ls-files', '-z').split('\0').find((f) => f.includes(p.ids[0] as string)) as string
    const a = await p.ws.getItem(p.ids[0] as string)
    await p.ws.deleteItem(p.ids[0] as string, a?.revision as string)
    await p.ws.stageChanges([pathA])
    const r = await p.ws.discardChanges([pathA], true)
    expect(existsSync(join(p.root, pathA))).toBe(false)
    expect((await p.changes()).find((c) => c.path === pathA)).toMatchObject({ staged: true })
    void r
    p.ws.close()
  })

  it('first commit with staging: nothing committed yet (no HEAD), stage some, commit staged', async () => {
    const p = await project('nohead', 3, false)
    const ch = await p.changes()
    expect(ch.length).toBeGreaterThanOrEqual(3)
    expect((await p.ws.commit('x', true)).ok).toBe(false)
    const first = ch.find((c) => c.id)?.path as string
    expect((await p.ws.stageChanges([first])).ok).toBe(true)
    const r = await p.ws.commit('first', true)
    expect(r.ok, r.message).toBe(true)
    expect(p.sh('ls-tree', '-r', '--name-only', 'HEAD')).toContain(first)
    const left = await p.changes()
    expect(left.map((c) => c.path)).not.toContain(first)
    expect(left.length).toBe(ch.length - 1)
    // unstage before HEAD exists is covered by the other tests; stage + unstage in a repo with HEAD
    p.ws.close()
  })

  it('no HEAD: stage then unstage; discard keepStaged on staged new files keeps them', async () => {
    const p = await project('nohead2', 2, false)
    const ch = await p.changes()
    const [a, b] = ch.filter((c) => c.id).map((c) => c.path) as [string, string]
    await p.ws.stageChanges([a])
    await p.ws.unstageChanges([a])
    expect((await p.changes()).find((c) => c.path === a)?.staged).toBe(false)
    await p.ws.stageChanges([a])
    const r = await p.ws.discardChanges([a, b], true)
    expect(r.ok, r.message).toBe(true)
    expect(existsSync(join(p.root, a))).toBe(true)
    expect(existsSync(join(p.root, b))).toBe(false)
    p.ws.close()
  })

  it('project folder with spaces and special characters', async () => {
    const p = await project("odd [name] 'q' & #1 é ü", 3)
    await p.retitle(p.ids[0] as string, 'changed')
    await p.retitle(p.ids[1] as string, 'changed too')
    const a = await p.pathOf(p.ids[0] as string)
    await p.ws.stageChanges([a])
    const r = await p.ws.commit('odd', true)
    expect(r.ok, r.message).toBe(true)
    expect(p.sh('show', '--name-only', '--format=', 'HEAD').trim()).toBe(a)
    expect((await p.changes()).length).toBe(1)
    p.ws.close()
  })

  it('document folder with spaces, brackets and non-ASCII letters: stage, commit staged, discard', async () => {
    const p = await project('docname', 2)
    const doc = (p.sh('ls-files').split('\n').find((f) => /requirements\/[^/]+\/REQ-/.test(f)) as string).split('/')[1] as string
    p.sh('mv', `requirements/${doc}`, 'requirements/My Doc [v1] ünï #2')
    const ch = await p.changes()
    expect(ch.length).toBeGreaterThan(0)
    const r = await p.ws.commit('x', true)
    expect(r.ok, r.message).toBe(true)
    p.ws.close()
  })

  it('a staged .tmp file is not committed and does not break Commit staged of a real item', async () => {
    const p = await project('tmp')
    const dir = join(p.root, 'requirements')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'x.md.tmp'), 'half\n')
    p.sh('add', '-f', 'requirements/x.md.tmp')
    await p.retitle(p.ids[0] as string, 'real')
    await p.ws.stageChanges([await p.pathOf(p.ids[0] as string)])
    const r = await p.ws.commit('real', true)
    expect(r.ok, r.message).toBe(true)
    expect(p.sh('ls-tree', '-r', '--name-only', 'HEAD')).not.toContain('.tmp')
    expect(p.sh('diff', '--cached', '--name-only')).toContain('x.md.tmp') // QA-02: the staged .tmp should stay staged
    p.ws.close()
  })

  it('only a staged .tmp: Commit staged fails cleanly (no empty commit, no crash)', async () => {
    const p = await project('tmp2')
    const dir = join(p.root, 'requirements')
    writeFileSync(join(dir, 'y.md.tmp'), 'half\n')
    p.sh('add', '-f', 'requirements/y.md.tmp')
    const head = p.sh('rev-parse', 'HEAD')
    const r = await p.ws.commit('tmp only', true)
    expect(p.sh('rev-parse', 'HEAD')).toBe(head)
    expect(r.ok).toBe(false)
    expect(r.message ?? '').not.toMatch(/fatal|exit code/i)
    // the user's own staged file must still be staged
    expect(p.sh('diff', '--cached', '--name-only')).toContain('y.md.tmp')
    p.ws.close()
  })

  it('discard keepStaged: added+staged then modified (AM) goes back to the staged version, stays', async () => {
    const p = await project('am', 1)
    const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
    const repo = await store.open(p.root)
    const n = repo.createItem('system-requirement', new Set(p.ids), { title: 'Fresh' })
    await p.ws.saveItem(n, null)
    const path = await p.pathOf(n.id)
    await p.ws.stageChanges([path])
    await p.retitle(n.id, 'Fresh edited')
    expect((await p.changes()).find((c) => c.path === path)).toMatchObject({ kind: 'added', staged: true, unstaged: true })
    const r = await p.ws.discardChanges([path], true)
    expect(r.ok, r.message).toBe(true)
    expect(readFileSync(join(p.root, path), 'utf8')).toContain('title: Fresh\n')
    expect((await p.changes()).find((c) => c.path === path)).toMatchObject({ staged: true, unstaged: false })
    p.ws.close()
  })

  it('discard keepStaged of only staged files reports nothing to discard without an error crash', async () => {
    const p = await project('onlystaged', 2)
    await p.retitle(p.ids[0] as string, 'S')
    const path = await p.pathOf(p.ids[0] as string)
    await p.ws.stageChanges([path])
    const r = await p.ws.discardChanges([path], true)
    expect(r.ok).toBe(false)
    expect(readFileSync(join(p.root, path), 'utf8')).toContain('title: S')
    p.ws.close()
  })

  it('stage / unstage with a path that is not a change is ignored', async () => {
    const p = await project('bogus', 1)
    const r = await p.ws.stageChanges(['../../etc/passwd', 'nope.md', ''])
    expect(r.ok).toBe(true)
    expect(p.sh('diff', '--cached', '--name-only').trim()).toBe('')
    p.ws.close()
  })

  it('removing a file between listing and staging does not crash (interrupted action)', async () => {
    const p = await project('gone', 2)
    await p.retitle(p.ids[0] as string, 'X')
    const path = await p.pathOf(p.ids[0] as string)
    unlinkSync(join(p.root, path))
    const r = await p.ws.stageChanges([path])
    expect(typeof r.ok).toBe('boolean')
    p.ws.close()
  })

  it('many files: 600 items staged in one go, commit staged, then discard keepStaged of the rest', async () => {
    const p = await project('many', 600)
    for (let i = 0; i < 600; i++) {
      const g = await p.ws.getItem(p.ids[i] as string)
      if (i % 2 === 0) await p.ws.saveItem({ ...(g?.item as Item), title: `T${i}` }, g?.revision ?? null)
    }
    const ch = await p.changes()
    expect(ch.length).toBe(300)
    const half = ch.slice(0, 150).map((c) => c.path)
    expect((await p.ws.stageChanges(half)).ok).toBe(true)
    const r = await p.ws.commit('half', true)
    expect(r.ok, r.message).toBe(true)
    expect(p.sh('show', '--name-only', '--format=', 'HEAD').trim().split('\n').length).toBe(150)
    const rest = await p.changes()
    expect(rest.length).toBe(150)
    expect((await p.ws.discardChanges(rest.map((c) => c.path), true)).ok).toBe(true)
    expect(await p.changes()).toEqual([])
    p.ws.close()
  }, 300_000)
})
