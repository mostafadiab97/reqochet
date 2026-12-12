// 1.1.0 Rich text (3a), the owner's R-03: "Tidy all texts" writes each text in the editor's form once, only if the
// file still has the text the window was given (NFR-05); everything else in the file stays; nothing is committed.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { generateItems } from '../src/modules/sample-data'
import { cacheFileName, createWorkspace } from '../src/modules/workspace'
import { T } from '../src/shared/text'
import * as v from '../src/main/validate'

const schemaFile = join(__dirname, '..', 'config', 'default-schema.yaml')
const base = mkdtempSync(join(tmpdir(), 'rq-tidy-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

async function setup(name: string) {
  const root = join(base, name)
  const store = createFileRepositoryStore(schemaFile)
  const repo = await store.initialize(root)
  const items = generateItems(repo.schema, { count: 3 })
  items[0]!.text = 'Intro\n* one\n* two'
  items[1]!.text = 'Already tidy.'
  items[2]!.text = 'Third\n* a'
  for (const item of items) await repo.writeItem(item)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '-A'], { cwd: root })
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'start'], { cwd: root })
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

describe('Tidy all texts (1.1.0, R-03)', () => {
  it('hands out every text, writes the changed ones, skips a text changed meanwhile, commits nothing', async () => {
    const { ws, root, repo, items } = await setup('tidy')
    try {
      const all = await ws.allTexts()
      expect(all.map((t) => t.id).sort()).toEqual(items.map((i) => i.id).sort())
      expect(all.find((t) => t.id === items[0]!.id)?.text).toBe('Intro\n* one\n* two')

      // someone changes the third item after the window read the texts
      const third = await repo.readItem(items[2]!.id)
      if (!third?.ok) throw new Error('unreadable')
      await repo.writeItem({ ...third.item, text: 'Changed by hand' }, { expectedRevision: third.revision })

      const r = await ws.tidyTexts([
        { id: items[0]!.id, from: 'Intro\n* one\n* two', to: 'Intro\n\n- one\n- two' },
        { id: items[2]!.id, from: 'Third\n* a', to: 'Third\n\n- a' }
      ])
      expect(r).toEqual({ ok: true, written: 1, skipped: [items[2]!.id], message: T.richText.tidied(1, 1) })

      const first = await ws.getItem(items[0]!.id)
      expect(first?.item.text).toBe('Intro\n\n- one\n- two')
      expect(first?.item.title).toBe(items[0]!.title) // the rest of the file is kept
      expect((await ws.getItem(items[2]!.id))?.item.text).toBe('Changed by hand')
      // the index shows the new text at once (the table and search)
      expect((await ws.allTexts()).find((t) => t.id === items[0]!.id)?.text).toBe('Intro\n\n- one\n- two')
      // nothing committed: two changed files wait in the working tree
      const status = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })
      expect(status.trim().split('\n')).toHaveLength(2)
      expect(readFileSync(join(repo.folder, repo.itemPath(items[1]!.id, items[1]!.document)), 'utf8')).toContain('Already tidy.')
    } finally {
      await ws.close?.()
    }
  })

  it('links that were up to date with a tidied text stay up to date (CR110-05)', async () => {
    const { ws, repo, items } = await setup('links')
    try {
      const target = items[0]!
      const src = await repo.readItem(items[1]!.id)
      if (!src?.ok) throw new Error('unreadable')
      const { contentFingerprint } = await import('../src/modules/items')
      await repo.writeItem({ ...src.item, links: [{ type: 'refines', target: target.id, confirmed: contentFingerprint(target) }] }, { expectedRevision: src.revision })
      await ws.refresh()
      const r = await ws.tidyTexts([{ id: target.id, from: target.text, to: 'Intro\n\n- one\n- two' }])
      expect(r.written).toBe(1)
      const after = await ws.getItem(items[1]!.id)
      expect(after?.item.links[0]?.confirmed).toBe(contentFingerprint({ ...target, text: 'Intro\n\n- one\n- two' }))
    } finally {
      await ws.close?.()
    }
  })

  it('an unknown ID is skipped, not created', async () => {
    const { ws } = await setup('unknown')
    try {
      const r = await ws.tidyTexts([{ id: 'REQ-ZZZZZZZ', from: 'x', to: 'y' }])
      expect(r).toMatchObject({ ok: true, written: 0, skipped: ['REQ-ZZZZZZZ'] })
      expect(await ws.getItem('REQ-ZZZZZZZ')).toBeNull()
    } finally {
      await ws.close?.()
    }
  })

  it('the window call checks its input', () => {
    expect(v.tidyChanges([{ id: 'REQ-0000001', from: 'a', to: 'b' }])).toEqual([{ id: 'REQ-0000001', from: 'a', to: 'b' }])
    expect(() => v.tidyChanges('x')).toThrow()
    expect(() => v.tidyChanges([{ id: '../x', from: 'a', to: 'b' }])).toThrow()
    expect(() => v.tidyChanges([{ id: 'REQ-0000001', from: 1, to: 'b' }])).toThrow()
    expect(() => v.tidyChanges([{ id: 'REQ-0000001', from: 'a' }])).toThrow()
  })
})
