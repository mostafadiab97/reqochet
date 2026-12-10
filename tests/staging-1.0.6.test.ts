// 1.0.6 (the owner, 7 Dec 2026): a staging list like VS Code. Staging is Git's real index, so it matches the command
// line and survives a restart. Commit takes only what is staged; discard (from the list) touches only what is not
// staged; a file staged outside the requirements folder is neither committed nor unstaged.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Item } from '../src/shared/domain'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'

const base = mkdtempSync(join(tmpdir(), 'rq-staging-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined }

async function project(name: string) {
  const root = join(base, name)
  const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
  const repo = await store.initialize(root)
  const sh = (...a: string[]): string => execFileSync('git', a, { cwd: root, encoding: 'utf8' })
  sh('init', '-q', '-b', 'main')
  sh('config', 'user.name', 'T')
  sh('config', 'user.email', 't@example.invalid')
  const userDir = join(base, `${name}-user`)
  const make = () => createWorkspace({ store, git: createSystemGitAdapter(), openIndex: (r: string) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(r))), userDir, log: quiet, watchFiles: false })
  let ws = make()
  await ws.open(root)
  const ids: string[] = []
  for (const title of ['One', 'Two', 'Three']) {
    const item = repo.createItem('system-requirement', new Set(ids), { title })
    expect((await ws.saveItem(item, null)).ok).toBe(true)
    ids.push(item.id)
  }
  expect((await ws.commit('start')).ok).toBe(true)
  const retitle = async (id: string, title: string) => {
    const got = await ws.getItem(id)
    const item = { ...(got?.item as Item), title }
    expect((await ws.saveItem(item, got?.revision ?? null)).ok).toBe(true)
  }
  const changes = async () => (await ws.gitState()).changes
  const pathOf = async (id: string) => (await changes()).find((c) => c.id === id)?.path as string
  const reopen = async () => {
    ws.close()
    ws = make()
    await ws.open(root)
    return ws
  }
  return { root, sh, ids, retitle, changes, pathOf, reopen, get ws() { return ws } }
}

describe('staging (1.0.6)', { timeout: 60_000 }, () => {
  it('a changed item is unstaged; + stages it; − takes it out again; the files keep their changes', async () => {
    const p = await project('flags')
    await p.retitle(p.ids[0] as string, 'One (changed)')
    const path = await p.pathOf(p.ids[0] as string)
    expect((await p.changes()).find((c) => c.path === path)).toMatchObject({ staged: false, unstaged: true })
    expect((await p.ws.stageChanges([path])).ok).toBe(true)
    expect((await p.changes()).find((c) => c.path === path)).toMatchObject({ staged: true, unstaged: false })
    expect(p.sh('diff', '--cached', '--name-only')).toContain(path)
    expect((await p.ws.unstageChanges([path])).ok).toBe(true)
    expect((await p.changes()).find((c) => c.path === path)).toMatchObject({ staged: false, unstaged: true })
    expect(readFileSync(join(p.root, path), 'utf8')).toContain('One (changed)')
    p.ws.close()
  })

  it('staging is the real index: it is still staged after closing and opening the project', async () => {
    const p = await project('restart')
    await p.retitle(p.ids[1] as string, 'Two (changed)')
    const path = await p.pathOf(p.ids[1] as string)
    await p.ws.stageChanges([path])
    const ws = await p.reopen()
    expect((await ws.gitState()).changes.find((c) => c.path === path)?.staged).toBe(true)
    ws.close()
  })

  it('Commit staged commits only the staged item; the others stay as uncommitted changes', async () => {
    const p = await project('commit')
    await p.retitle(p.ids[0] as string, 'One (changed)')
    await p.retitle(p.ids[1] as string, 'Two (changed)')
    const one = await p.pathOf(p.ids[0] as string)
    const two = await p.pathOf(p.ids[1] as string)
    await p.ws.stageChanges([one])
    const r = await p.ws.commit('only one', true)
    expect(r.ok, r.message).toBe(true)
    expect(p.sh('show', '--name-only', '--format=', 'HEAD').trim()).toBe(one)
    const left = await p.changes()
    expect(left.map((c) => c.path)).toEqual([two])
    expect(left[0]).toMatchObject({ staged: false, unstaged: true })
    p.ws.close()
  })

  it('Commit staged with nothing staged says so and commits nothing', async () => {
    const p = await project('nothing')
    await p.retitle(p.ids[0] as string, 'One (changed)')
    const head = p.sh('rev-parse', 'HEAD')
    const r = await p.ws.commit('nothing', true)
    expect(r.ok).toBe(false)
    expect(p.sh('rev-parse', 'HEAD')).toBe(head)
    // "Commit all" (the window's answer) still commits everything
    expect((await p.ws.commit('all')).ok).toBe(true)
    expect(await p.changes()).toEqual([])
    p.ws.close()
  })

  it('a file staged outside the requirements folder is neither committed nor unstaged', async () => {
    const p = await project('outside')
    writeFileSync(join(p.root, 'notes.txt'), 'mine\n')
    p.sh('add', 'notes.txt')
    await p.retitle(p.ids[0] as string, 'One (changed)')
    await p.ws.stageChanges([await p.pathOf(p.ids[0] as string)])
    expect((await p.ws.commit('item only', true)).ok).toBe(true)
    expect(p.sh('show', '--name-only', '--format=', 'HEAD')).not.toContain('notes.txt')
    expect(p.sh('diff', '--cached', '--name-only').trim()).toBe('notes.txt')
    p.ws.close()
  })

  it('changed again after staging: the commit takes the staged version; the newer change stays', async () => {
    const p = await project('both')
    await p.retitle(p.ids[0] as string, 'One (staged)')
    const path = await p.pathOf(p.ids[0] as string)
    await p.ws.stageChanges([path])
    await p.retitle(p.ids[0] as string, 'One (newer)')
    expect((await p.changes()).find((c) => c.path === path)).toMatchObject({ staged: true, unstaged: true })
    expect((await p.ws.commit('staged version', true)).ok).toBe(true)
    expect(p.sh('show', `HEAD:${path}`)).toContain('One (staged)')
    expect(readFileSync(join(p.root, path), 'utf8')).toContain('One (newer)')
    expect((await p.changes()).find((c) => c.path === path)).toMatchObject({ staged: false, unstaged: true })
    p.ws.close()
  })

  it('discard from the list keeps what is staged: back to the staged version; a staged-only item is not touched', async () => {
    const p = await project('discard')
    await p.retitle(p.ids[0] as string, 'One (staged)')
    await p.retitle(p.ids[1] as string, 'Two (staged)')
    const one = await p.pathOf(p.ids[0] as string)
    const two = await p.pathOf(p.ids[1] as string)
    await p.ws.stageChanges([one, two])
    await p.retitle(p.ids[0] as string, 'One (newer)')
    await p.retitle(p.ids[2] as string, 'Three (changed)')
    const three = await p.pathOf(p.ids[2] as string)
    // "Discard all" of the Changes group: every path in the list, keepStaged
    const r = await p.ws.discardChanges([one, two, three], true)
    expect(r.ok, r.message).toBe(true)
    expect(readFileSync(join(p.root, one), 'utf8')).toContain('One (staged)')
    expect(readFileSync(join(p.root, two), 'utf8')).toContain('Two (staged)')
    expect(readFileSync(join(p.root, three), 'utf8')).toContain('title: Three')
    expect(readFileSync(join(p.root, three), 'utf8')).not.toContain('Three (changed)')
    const left = await p.changes()
    expect(left.map((c) => c.path).sort()).toEqual([one, two].sort())
    expect(left.every((c) => c.staged && !c.unstaged)).toBe(true)
    p.ws.close()
  })

  it('a new item: + stages it, and discard of an unstaged new item deletes it', async () => {
    const p = await project('new')
    const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
    const repo = await store.open(p.root)
    const a = repo.createItem('system-requirement', new Set(p.ids), { title: 'New A' })
    const b = repo.createItem('system-requirement', new Set([...p.ids, a.id]), { title: 'New B' })
    await p.ws.saveItem(a, null)
    await p.ws.saveItem(b, null)
    const pa = await p.pathOf(a.id)
    const pb = await p.pathOf(b.id)
    expect((await p.changes()).find((c) => c.path === pa)).toMatchObject({ kind: 'added', staged: false, unstaged: true })
    await p.ws.stageChanges([pa])
    expect((await p.changes()).find((c) => c.path === pa)?.staged).toBe(true)
    await p.ws.discardChanges([pa, pb], true)
    expect(existsSync(join(p.root, pa))).toBe(true)
    expect(existsSync(join(p.root, pb))).toBe(false)
    p.ws.close()
  })

  // CR106-02 (code review 1.0.6): the first commit, with a file outside requirements/ staged and changed again
  it('first commit with staging: a file outside the folder staged and changed again stays out and stays staged', async () => {
    const root = join(base, 'first')
    const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
    const repo = await store.initialize(root)
    const sh = (...a: string[]): string => execFileSync('git', a, { cwd: root, encoding: 'utf8' })
    sh('init', '-q', '-b', 'main')
    sh('config', 'user.name', 'T')
    sh('config', 'user.email', 't@example.invalid')
    const userDir = join(base, 'first-user')
    const ws = createWorkspace({ store, git: createSystemGitAdapter(), openIndex: (r: string) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(r))), userDir, log: quiet, watchFiles: false })
    await ws.open(root)
    const item = repo.createItem('system-requirement', new Set(), { title: 'First' })
    await ws.saveItem(item, null)
    writeFileSync(join(root, 'notes.txt'), 'one\n')
    sh('add', 'notes.txt')
    writeFileSync(join(root, 'notes.txt'), 'two\n')
    const paths = (await ws.gitState()).changes.map((c) => c.path)
    await ws.stageChanges(paths)
    const r = await ws.commit('first', true)
    expect(r.ok, r.message).toBe(true)
    expect(sh('show', '--name-only', '--format=', 'HEAD')).not.toContain('notes.txt')
    expect(sh('diff', '--cached', '--name-only').trim()).toBe('notes.txt')
    ws.close()
  })
})
