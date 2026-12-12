// 1.1.0 Rich text (3a), the owner's R-05: pictures are files in requirements/attachments/<ID>/, linked from the text,
// listed and staged with their item, never a document, deleted only when asked.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore, isDocumentName } from '../src/modules/repository-store'
import { generateItems } from '../src/modules/sample-data'
import { cacheFileName, createWorkspace, pictureFileName } from '../src/modules/workspace'
import * as v from '../src/main/validate'

const schemaFile = join(__dirname, '..', 'config', 'default-schema.yaml')
const base = mkdtempSync(join(tmpdir(), 'rq-pictures-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' })

async function setup(name: string) {
  const root = join(base, name)
  const store = createFileRepositoryStore(schemaFile)
  const repo = await store.initialize(root)
  const items = generateItems(repo.schema, { count: 2 })
  for (const item of items) await repo.writeItem(item)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'start')
  const userDir = join(base, `${name}-user`)
  const ws = createWorkspace({
    store,
    git: createSystemGitAdapter(),
    openIndex: (r: string) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(r))),
    userDir,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    watchFiles: false
  })
  await ws.open(root)
  return { ws, root, repo, items }
}

describe('pictures of an item (1.1.0, R-05)', () => {
  it('a picture is saved under attachments/<ID>/, read back, listed, and a second one gets its own name', async () => {
    const { ws, root, items } = await setup('save')
    try {
      const id = items[0]!.id
      const a = await ws.addPicture(id, 'Screenshot 1.png', 'image/png', PNG)
      expect(a).toEqual({ ok: true, path: `/requirements/attachments/${id}/Screenshot-1.png` })
      const b = await ws.addPicture(id, 'Screenshot 1.png', 'image/png', PNG)
      expect(b).toEqual({ ok: true, path: `/requirements/attachments/${id}/Screenshot-1-2.png` })
      expect(existsSync(join(root, 'requirements', 'attachments', id, 'Screenshot-1.png'))).toBe(true)
      expect(await ws.readPicture(`/requirements/attachments/${id}/Screenshot-1.png`)).toBe(`data:image/png;base64,${Buffer.from(PNG).toString('base64')}`)
      expect(await ws.itemPictures(id)).toEqual([`/requirements/attachments/${id}/Screenshot-1-2.png`, `/requirements/attachments/${id}/Screenshot-1.png`])
      // the attachments folder is not a document
      expect((await ws.refresh()).documents.map((d) => d.name)).not.toContain('attachments')
    } finally {
      await ws.close?.()
    }
  })

  it('refuses other files and paths outside the attachments folder', async () => {
    const { ws, items } = await setup('refuse')
    try {
      const id = items[0]!.id
      expect(await ws.addPicture(id, 'run.exe', 'application/octet-stream', PNG)).toMatchObject({ ok: false })
      expect(await ws.addPicture('../x', 'a.png', 'image/png', PNG)).toMatchObject({ ok: false })
      expect(await ws.readPicture('/requirements/../package.json')).toBeNull()
      expect(await ws.readPicture(`/requirements/attachments/${id}/../../${id}.md`)).toBeNull()
      expect(await ws.readPicture('/requirements/attachments/x/a.svg')).toBeNull()
      // Q-11: not a picture inside; Q-09: another case of a taken name gets its own name
      expect(await ws.addPicture(id, 'z.png', 'image/png', new TextEncoder().encode('hello'))).toMatchObject({ ok: false })
      await ws.addPicture(id, 'A.png', 'image/png', PNG)
      expect(await ws.addPicture(id, 'a.png', 'image/png', PNG)).toEqual({ ok: true, path: `/requirements/attachments/${id}/a-2.png` })
    } finally {
      await ws.close?.()
    }
  })

  it('in the Changes view a picture belongs to its item: staging the item stages the picture', async () => {
    const { ws, root, repo, items } = await setup('stage')
    try {
      const id = items[0]!.id
      const r = await ws.addPicture(id, 'door.png', 'image/png', PNG)
      if (!r.ok) throw new Error(r.message)
      const d = await ws.getItem(id)
      await ws.saveItem({ ...d!.item, text: `${d!.item.text}\n\n![door](${r.path})` }, d!.revision)
      const changes = await ws.compareVersions('HEAD', 'WORKING')
      const entry = changes.entries.find((e) => e.id === id)
      expect(entry?.paths).toContain(`requirements/attachments/${id}/door.png`)
      expect(changes.otherFiles).toEqual([])
      await ws.stageChanges(entry!.paths)
      expect(git(root, 'diff', '--cached', '--name-only').trim().split('\n').sort()).toEqual([`requirements/attachments/${id}/door.png`, `requirements/${repo.itemPath(id, items[0]!.document)}`].sort())
    } finally {
      await ws.close?.()
    }
  })

  it('a linked attachments folder is never followed (SEC-110-01)', async () => {
    const { ws, root, items } = await setup('symlink')
    try {
      const outside = join(base, 'outside')
      mkdirSync(outside, { recursive: true })
      writeFileSync(join(outside, 'keep.png'), PNG)
      mkdirSync(join(root, 'requirements', 'attachments'), { recursive: true })
      symlinkSync(outside, join(root, 'requirements', 'attachments', items[0]!.id), 'dir')
      expect(await ws.deletePictures(items[0]!.id)).toBe(0)
      expect(existsSync(join(outside, 'keep.png'))).toBe(true)
      expect(await ws.readPicture(`/requirements/attachments/${items[0]!.id}/keep.png`)).toBeNull()
      expect(await ws.addPicture(items[0]!.id, 'x.png', 'image/png', PNG)).toMatchObject({ ok: false })
    } finally {
      await ws.close?.()
    }
  })

  it('pictures are deleted only when asked', async () => {
    const { ws, root, items } = await setup('delete')
    try {
      const id = items[1]!.id
      await ws.addPicture(id, 'a.png', 'image/png', PNG)
      await ws.addPicture(id, 'b.jpg', 'image/jpeg', PNG)
      expect(await ws.deletePictures(id)).toBe(2)
      expect(existsSync(join(root, 'requirements', 'attachments', id))).toBe(false)
    } finally {
      await ws.close?.()
    }
  })

  it('file names and inputs are checked', () => {
    expect(pictureFileName('Bildschirmfoto 2026-12-10 um 14.05.png', 'image/png')).toBe('Bildschirmfoto-2026-12-10-um-14.05.png')
    expect(pictureFileName('', 'image/jpeg')).toBe('picture.jpg')
    expect(pictureFileName('../../evil.png', 'image/png')).toBe('evil.png')
    expect(isDocumentName('attachments')).toBe(false)
    expect(isDocumentName('Attachments')).toBe(true) // CR110-08: an existing document of that name keeps working
    expect(pictureFileName('CON.png', 'image/png')).toBe('CON-picture.png')
    expect(() => v.bytes('x', 10)).toThrow()
    expect(() => v.bytes(new Uint8Array(11), 10)).toThrow()
  })
})
