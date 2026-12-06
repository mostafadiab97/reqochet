// X-3 (the owner, 5 Dec 2026): a project's Git hooks run only when the user said so — asked before the first Commit
// (Push, Pull), remembered on this PC (never in the repository) with a fingerprint, asked again when they change.
// Covers: no hooks, hooks run, hooks off, hooks changed.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'

const base = mkdtempSync(join(tmpdir(), 'rq-hooks-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined }

async function project(name: string, hook: string | null) {
  const root = join(base, name)
  const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
  const repo = await store.initialize(root)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 't@example.invalid'], { cwd: root })
  const marker = join(base, `${name}.ran`)
  if (hook !== null) {
    const file = join(root, '.git', 'hooks', 'pre-commit')
    writeFileSync(file, `#!/bin/sh\necho ${hook} >> "${marker.replace(/\\/g, '/')}"\n`)
    chmodSync(file, 0o755)
  }
  const userDir = join(base, 'user') // one PC: the choices file is shared by the projects
  const ws = createWorkspace({ store, git: createSystemGitAdapter(), openIndex: (r: string) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(r))), userDir, log: quiet, watchFiles: false })
  await ws.open(root)
  const add = async (title: string) => {
    const item = repo.createItem('system-requirement', new Set(), { title })
    expect((await ws.saveItem(item, null)).ok).toBe(true)
  }
  return { root, ws, add, marker, userDir }
}

describe('Git hooks asked per project (1.0.5)', () => {
  it('no hooks: commits without asking', async () => {
    const p = await project('none', null)
    await p.add('One')
    expect((await p.ws.projectHooks(p.root)).state).toBe('none')
    expect((await p.ws.commit('first')).ok).toBe(true)
    p.ws.close()
  })

  it('hooks: the first commit asks and does nothing; "Run them" commits and runs the hook', async () => {
    const p = await project('run', 'v1')
    await p.add('One')
    const asked = await p.ws.commit('first')
    expect(asked.ok).toBe(false)
    expect(!asked.ok && asked.hooks?.names).toEqual(['pre-commit'])
    expect(existsSync(p.marker)).toBe(false)
    expect((await p.ws.projectHooks(p.root)).state).toBe('ask')
    await p.ws.setHookChoice(p.root, 'run')
    expect((await p.ws.commit('first')).ok).toBe(true)
    expect(readFileSync(p.marker, 'utf8')).toContain('v1')
    // remembered on the PC, never in the repository
    expect(readFileSync(join(p.userDir, 'git-hooks.json'), 'utf8')).toContain('"run"')
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: p.root, encoding: 'utf8' })).not.toContain('git-hooks')
    p.ws.close()
  })

  it('"Don\'t run them": commits with the hook off (only in reqochet)', async () => {
    const p = await project('off', 'v1')
    await p.add('One')
    await p.ws.setHookChoice(p.root, 'off')
    expect((await p.ws.projectHooks(p.root)).state).toBe('off')
    expect((await p.ws.commit('first')).ok).toBe(true)
    expect(existsSync(p.marker)).toBe(false)
    // the user's own Git still runs it
    writeFileSync(join(p.root, 'x.txt'), 'x')
    execFileSync('git', ['add', 'x.txt'], { cwd: p.root })
    execFileSync('git', ['commit', '-q', '-m', 'outside'], { cwd: p.root })
    expect(readFileSync(p.marker, 'utf8')).toContain('v1')
    p.ws.close()
  })

  it('hooks changed: asked again', async () => {
    const p = await project('changed', 'v1')
    await p.add('One')
    await p.ws.setHookChoice(p.root, 'run')
    expect((await p.ws.commit('first')).ok).toBe(true)
    writeFileSync(join(p.root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho v2\n')
    await p.add('Two')
    const asked = await p.ws.commit('second')
    expect(!asked.ok && asked.hooks).toBeTruthy()
    expect((await p.ws.projectHooks(p.root)).state).toBe('ask')
    p.ws.close()
  })

  it('a folder that is neither open nor recent is not looked at', async () => {
    const p = await project('stranger', 'v1')
    expect((await p.ws.projectHooks(join(base, 'somewhere-else'))).state).toBe('none')
    await expect(p.ws.setHookChoice(join(base, 'somewhere-else'), 'run')).rejects.toThrow()
    p.ws.close()
  })
})
