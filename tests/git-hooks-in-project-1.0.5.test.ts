// SEC-105-02 / CR105-11 (reviews of 1.0.5): hooks kept in the project (husky style, core.hooksPath=.husky/_).
// The small wrapper calls a script beside it; a pull or a branch switch can bring new scripts. Changed scripts must be
// asked about again, and an action that changes the files must not run scripts it just brought.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'

const base = mkdtempSync(join(tmpdir(), 'rq-hooks-inproj-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined }
const posix = process.platform !== 'win32'

async function project(name: string) {
  const root = join(base, name)
  const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
  const repo = await store.initialize(root)
  const sh = (...a: string[]): string => execFileSync('git', a, { cwd: root, encoding: 'utf8' })
  sh('init', '-q', '-b', 'main')
  sh('config', 'user.name', 'T')
  sh('config', 'user.email', 't@example.invalid')
  const marker = join(base, `${name}.ran`).replace(/\\/g, '/')
  // husky's layout: .husky/_/<hook> is a wrapper that runs .husky/<hook>
  const script = (hook: string, body: string): void => {
    mkdirSync(join(root, '.husky', '_'), { recursive: true })
    const wrapper = join(root, '.husky', '_', hook)
    writeFileSync(wrapper, `#!/bin/sh\n. "$(dirname "$0")/../${hook}"\n`)
    chmodSync(wrapper, 0o755)
    writeFileSync(join(root, '.husky', hook), `#!/bin/sh\n${body}\n`)
  }
  script('pre-commit', 'true')
  sh('config', 'core.hooksPath', '.husky/_')
  const userDir = join(base, `${name}-user`)
  const ws = createWorkspace({ store, git: createSystemGitAdapter(), openIndex: (r: string) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(r))), userDir, log: quiet, watchFiles: false })
  await ws.open(root)
  const item = repo.createItem('system-requirement', new Set(), { title: 'One' })
  expect((await ws.saveItem(item, null)).ok).toBe(true)
  return { root, ws, sh, marker, script }
}

describe('Git hooks kept in the project (1.0.5)', { timeout: 60_000 }, () => {
  it('changing the script behind a husky wrapper asks again', async () => {
    const p = await project('wrapped')
    expect((await p.ws.projectHooks(p.root)).state).toBe('ask')
    await p.ws.setHookChoice(p.root, 'run')
    expect((await p.ws.projectHooks(p.root)).state).toBe('on')
    p.script('pre-commit', `echo changed >> "${p.marker}"`)
    expect((await p.ws.projectHooks(p.root)).state).toBe('ask')
    const r = await p.ws.commit('first')
    expect(r.ok).toBe(false)
    expect((r as { hooks?: unknown }).hooks).toBeDefined()
    expect(existsSync(p.marker)).toBe(false)
    p.ws.close()
  })

  it.runIf(posix)('a branch switch that brings a new post-checkout script does not run it unasked', async () => {
    const p = await project('switch')
    await p.ws.setHookChoice(p.root, 'run')
    expect((await p.ws.commit('first')).ok).toBe(true)
    expect((await p.ws.createBranch('other')).ok).toBe(true)
    // on "other", someone adds a post-checkout script (committed with plain Git, hooks off)
    p.script('post-checkout', `echo ran >> "${p.marker}"`)
    p.sh('-c', 'core.hooksPath=/nonexistent', 'add', '-A')
    p.sh('-c', 'core.hooksPath=/nonexistent', 'commit', '-q', '-m', 'new hook')
    p.sh('-c', 'core.hooksPath=/nonexistent', 'checkout', '-q', 'main')
    await p.ws.refresh(false)
    await p.ws.switchBranch('other', 'take')
    expect(existsSync(p.marker)).toBe(false)
    // and it is asked about before the next commit
    expect((await p.ws.projectHooks(p.root)).state).toBe('ask')
    p.ws.close()
  })
})
