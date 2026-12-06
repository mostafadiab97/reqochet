// QA 1.0.5: edge cases around Git hooks (X-3), the zip counter (SEC-WP4-01) and the rescue copy (D-7).
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterAll, describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { loadZipWithin, ZipTooLargeError } from '../src/modules/import-export'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'

const base = mkdtempSync(join(tmpdir(), 'rq-qa105-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined }

async function project(name: string, hookName: string | null, userName = 'user') {
  const root = join(base, name)
  const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
  const repo = await store.initialize(root)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: root })
  execFileSync('git', ['config', 'user.email', 't@example.invalid'], { cwd: root })
  const marker = join(base, `${name}.ran`)
  const installHook = (hn: string) => {
    const file = join(root, '.git', 'hooks', hn)
    mkdirSync(join(root, '.git', 'hooks'), { recursive: true })
    writeFileSync(file, `#!/bin/sh\necho ${hn} >> "${marker.replace(/\\/g, '/')}"\n`)
    chmodSync(file, 0o755)
  }
  if (hookName) installHook(hookName)
  const userDir = join(base, userName)
  const open = async () => {
    const ws = createWorkspace({ store, git: createSystemGitAdapter(), openIndex: (r: string) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(r))), userDir, log: quiet, watchFiles: false })
    await ws.open(root)
    return ws
  }
  const ws = await open()
  const item = repo.createItem('system-requirement', new Set(), { title: 'One' })
  expect((await ws.saveItem(item, null)).ok).toBe(true)
  return { root, ws, open, marker, userDir, installHook }
}

describe('QA: Git hooks are asked about only for Commit, Push, Pull (1.0.5)', () => {
  it('switching branch with a post-checkout hook and no answer yet does not run the hook', async () => {
    const p = await project('ungated-switch', null)
    expect((await p.ws.commit('first')).ok).toBe(true)
    p.installHook('post-checkout')
    expect((await p.ws.projectHooks(p.root)).state).toBe('ask')
    expect((await p.ws.createBranch('other')).ok).toBe(true)
    await p.ws.switchBranch('main', 'take')
    await p.ws.switchBranch('other', 'take')
    // the user was never asked, so no script of the repository may have run
    expect(existsSync(p.marker)).toBe(false)
    p.ws.close()
  })

  it('"Don\'t run them" is still respected after a restart, before the next Commit', async () => {
    const p = await project('off-after-restart', 'pre-commit')
    await p.ws.setHookChoice(p.root, 'off')
    expect((await p.ws.commit('first')).ok).toBe(true)
    p.installHook('post-checkout')
    // post-checkout changes the fingerprint, so the user would be asked again: use a fresh choice
    await p.ws.setHookChoice(p.root, 'off')
    p.ws.close()
    const again = await p.open() // new session: Git adapter has forgotten "off"
    expect((await again.projectHooks(p.root)).state).toBe('off')
    await again.createBranch('b2')
    await again.switchBranch('main', 'take')
    expect(existsSync(p.marker)).toBe(false)
    again.close()
  })

  it('a hooks answer file that is a JSON array is not silently lost', async () => {
    const p = await project('array-file', 'pre-commit', 'user-array')
    p.ws.close()
    mkdirSync(p.userDir, { recursive: true })
    writeFileSync(join(p.userDir, 'git-hooks.json'), '[]')
    const ws = await p.open()
    await ws.setHookChoice(p.root, 'run')
    ws.close()
    const again = await p.open()
    expect((await again.projectHooks(p.root)).state).toBe('on')
    again.close()
  })

  it('a repository that sets core.hooksPath to its own folder is still switched off by "Don\'t run them"', async () => {
    const p = await project('hookspath', null)
    mkdirSync(join(p.root, '.githooks'))
    const f = join(p.root, '.githooks', 'pre-commit')
    writeFileSync(f, `#!/bin/sh\necho x >> "${p.marker.replace(/\\/g, '/')}"\n`)
    chmodSync(f, 0o755)
    execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: p.root })
    expect((await p.ws.projectHooks(p.root)).names).toEqual(['pre-commit'])
    await p.ws.setHookChoice(p.root, 'off')
    expect((await p.ws.commit('first')).ok).toBe(true)
    expect(existsSync(p.marker)).toBe(false)
    p.ws.close()
  })
})

describe('QA: zip counter edge cases (1.0.5)', () => {
  it('two parts that are each within the limit but together over it are refused', async () => {
    const zip = new JSZip()
    zip.file('a.bin', new Uint8Array(3_000_000))
    zip.file('b.bin', new Uint8Array(3_000_000))
    const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
    await expect(loadZipWithin(data, 5_000_000)).rejects.toBeInstanceOf(ZipTooLargeError)
  })
  it('a part that the filter skips is not counted (and not unpacked)', async () => {
    const zip = new JSZip()
    zip.file('big.bin', new Uint8Array(10_000_000))
    zip.file('doc.reqif', '<x/>')
    const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
    const loaded = await loadZipWithin(data, 1_000, (n) => n.endsWith('.reqif'))
    expect(await loaded.file('doc.reqif')!.async('string')).toBe('<x/>')
  })
  it('an empty zip and a damaged file give a normal error, not a hang or a size error', async () => {
    const empty = await new JSZip().generateAsync({ type: 'uint8array' })
    expect(Object.keys((await loadZipWithin(empty, 1000)).files)).toEqual([])
    const err = await loadZipWithin(new Uint8Array([1, 2, 3, 4, 5]), 1000).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(ZipTooLargeError)
  })
  it('a truncated zip is refused promptly', async () => {
    const zip = new JSZip()
    zip.file('doc.reqif', new Uint8Array(200_000).fill(65))
    const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
    const cut = data.slice(0, Math.floor(data.length / 2))
    await expect(loadZipWithin(cut, 10_000_000)).rejects.toBeInstanceOf(Error)
  }, 10_000)
})

describe('QA: rescue copy (1.0.5)', () => {
  it('works for an item inside a document folder and restores it there', async () => {
    const p = await project('rescue-doc', null, 'user-rescue')
    const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
    const repo = await store.open(p.root)
    const a = repo.createItem('system-requirement', new Set(), { title: 'In a folder', document: 'Alpha' })
    expect((await p.ws.saveItem(a, null)).ok).toBe(true)
    const got = await p.ws.getItem(a.id)
    const typed = { ...got!.item, title: 'In a folder, edited' }
    const kept = await p.ws.keepRescueCopy(typed)
    expect(kept.ok).toBe(true)
    const list = await p.ws.keptCopies(true)
    expect(list).toHaveLength(1)
    expect(list[0]!.path.startsWith('Alpha/') || list[0]!.path.includes('/Alpha/')).toBe(true)
    expect((await p.ws.restoreKeptCopy(list[0]!.path)).ok).toBe(true)
    expect((await p.ws.getItem(a.id))?.item.title).toBe('In a folder, edited')
    p.ws.close()
  })
})
