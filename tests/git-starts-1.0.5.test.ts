// 1.0.5 (deep search A3): fewer Git process starts — on a slow, antivirus-scanned PC each start costs tens of
// milliseconds. A pull that combines changes to many items, and restoring many files, start a fixed number of Git
// processes, however many items there are (counted with gitTimeSoFar, the counter the release self-test shows per step).
import { execFileSync } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSystemGitAdapter, gitTimeSoFar } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { createWorkspace, type WorkspaceService } from '../src/modules/workspace'

const quiet = { info: () => {}, warn: () => {}, error: () => {} }
const sh = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' })
const N = Number(process.env['GIT_STARTS_N'] ?? 120)

async function pc(base: string, name: string): Promise<{ ws: WorkspaceService; root: string }> {
  const root = join(base, name)
  sh(base, 'clone', '-q', join(base, 'remote.git'), root)
  sh(root, 'config', 'user.name', name)
  sh(root, 'config', 'user.email', `${name}@example.invalid`)
  const userDir = await mkdtemp(join(tmpdir(), `rq-starts-${name}-`))
  const ws = createWorkspace({ store: createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml')), git: createSystemGitAdapter(), openIndex: () => createSqliteIndexCache(join(userDir, 'index.sqlite')), userDir, log: quiet, watchFiles: false })
  return { ws, root }
}

async function editAll(ws: WorkspaceService, ids: string[], change: 'title' | 'status'): Promise<void> {
  for (const id of ids) {
    const d = await ws.getItem(id)
    const item = structuredClone(d!.item)
    if (change === 'title') item.title = `${item.title} (changed)`
    else item.fields = { ...item.fields, status: 'Approved' }
    expect((await ws.saveItem(item, d!.revision)).ok).toBe(true)
  }
}

describe('Git process starts per action (1.0.5)', () => {
  it(`a pull that combines changes to ${N} items starts a fixed number of Git processes`, { timeout: 300_000 }, async () => {
    const base = await mkdtemp(join(tmpdir(), 'rq-starts-'))
    sh(base, 'init', '-q', '--bare', '-b', 'main', join(base, 'remote.git'))
    const a = await pc(base, 'a')
    await a.ws.initialize(a.root)
    const ids: string[] = []
    for (let i = 0; i < N; i++) {
      const it = a.ws.newItem('system-requirement')
      it.title = `Item ${i}`
      it.text = `Text ${i}`
      expect((await a.ws.saveItem(it, null)).ok).toBe(true)
      ids.push(it.id)
    }
    expect((await a.ws.commit('start')).ok).toBe(true)
    expect((await a.ws.push()).ok).toBe(true)
    const b = await pc(base, 'b')
    await b.ws.open(b.root)
    // A changes every title, B every status (the next line in the file: Git sees a conflict, reqochet combines them)
    await editAll(a.ws, ids, 'title')
    expect((await a.ws.commit('titles')).ok).toBe(true)
    expect((await a.ws.push()).ok).toBe(true)
    await editAll(b.ws, ids, 'status')
    expect((await b.ws.commit('status')).ok).toBe(true)
    const before = gitTimeSoFar().commands
    const r = await b.ws.pull()
    const starts = gitTimeSoFar().commands - before
    expect(r.ok, r.message).toBe(true)
    expect(r.message).toMatch(new RegExp(`${N} combined automatically`))
    console.log(`[git starts] pull combining ${N} items: ${starts} Git processes`)
    // measured: 280 starts before 1.0.5 at 120 items (2 per combined item), 42 now — the same 42 at 30 items
    expect(starts).toBeLessThan(60)
    a.ws.close()
    b.ws.close()
  })
})
