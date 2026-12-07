// 1.0.3 (the owner's PDF export took 61 s, 58 s of it printing): the PDF's source comes in parts — Chromium's print time
// grows faster than the document, so the window prints each part and joins them (src/main/pdf.ts). These tests hold
// the parts to what the join needs: whole pages each, every item once, and links that survive the join.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSystemGitAdapter } from '../src/modules/git-adapter'
import { PRINT_PART_ITEMS } from '../src/modules/import-export'
import { createSqliteIndexCache } from '../src/modules/index-cache'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { generateItems } from '../src/modules/sample-data'
import { cacheFileName, createWorkspace, type WorkspaceService } from '../src/modules/workspace'

const schemaFile = join(__dirname, '..', 'config', 'default-schema.yaml')
const base = mkdtempSync(join(tmpdir(), 'rq-pdfparts-'))
const COUNT = 1_200
let ws: WorkspaceService
let parts: string[]
let single: string

beforeAll(async () => {
  const root = join(base, 'repo')
  const store = createFileRepositoryStore(schemaFile)
  const repo = await store.initialize(root)
  for (const item of generateItems(repo.schema, { count: COUNT })) await repo.writeItem(item)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
  ws = createWorkspace({
    store,
    git: createSystemGitAdapter(),
    openIndex: (r: string) => createSqliteIndexCache(join(base, 'cache', cacheFileName(r))),
    userDir: join(base, 'user'),
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    watchFiles: false
  })
  await ws.open(root)
  const request = { scope: 'all' as const, columns: ['id', 'title', 'text', 'links', 'linkedFrom'], traceTable: true }
  parts = (await ws.exportItems({ ...request, format: 'pdf' })).content as string[]
  single = (await ws.exportItems({ ...request, format: 'html' })).content as string
}, 120_000)
afterAll(async () => {
  await ws?.close?.()
  rmSync(base, { recursive: true, force: true })
})

const all = (re: RegExp, s: string): string[] => [...s.matchAll(re)].map((m) => m[1] as string)
const sections = (s: string): string[] => all(/<section class="item" id="([^"]+)"/g, s)

describe('the PDF in print parts (1.0.3)', () => {
  it('title and contents first, then the items 500 at a time, then the trace table; each part a whole page without scripts', () => {
    const itemParts = Math.ceil(COUNT / PRINT_PART_ITEMS)
    expect(parts.length).toBeGreaterThan(1 + itemParts)
    expect(parts[0]).toContain('<header class="title">')
    expect(parts[0]).toContain('<nav ')
    expect(sections(parts[0] ?? '')).toEqual([])
    for (const p of parts) {
      expect(p.startsWith('<!doctype html>')).toBe(true)
      expect(p).not.toMatch(/<script/i)
      expect(p.trimEnd().endsWith('</body></html>')).toBe(true)
    }
    for (let k = 1; k <= itemParts; k++) expect(sections(parts[k] ?? '').length).toBe(Math.min(PRINT_PART_ITEMS, COUNT - (k - 1) * PRINT_PART_ITEMS))
    expect(parts.slice(1 + itemParts).every((p) => p.includes('<table class="trace">'))).toBe(true)
  })

  it('holds every item once, in the same order as the single page, and the trace table whole', () => {
    expect(parts.flatMap(sections)).toEqual(sections(single))
    const rows = (s: string): number => (s.match(/<tr><td>/g) ?? []).length
    expect(parts.reduce((n, p) => n + rows(p.slice(p.indexOf('<main>'))), 0)).toBe(rows(single.slice(single.indexOf('<main>'))))
  })

  it('every link has its target in its own part (an item, or a hidden stand-in), so printing never meets a missing one', () => {
    let crossPart = 0
    for (const p of parts) {
      const targets = new Set(all(/ id="([^"]+)"/g, p))
      const own = new Set(sections(p))
      for (const href of all(/href="#([^"]+)"/g, p)) {
        expect(targets.has(href)).toBe(true)
        if (!own.has(href)) crossPart++
      }
    }
    expect(crossPart).toBeGreaterThan(0)
  })

  it('an item linked from another part is also linked in its own, so its part writes the destination the join keeps', () => {
    const linkedIn = parts.map((p) => new Set(all(/href="#([^"]+)"/g, p)))
    parts.forEach((p, k) => {
      for (const id of sections(p)) {
        const elsewhere = linkedIn.some((l, j) => j !== k && l.has(id))
        if (elsewhere) expect(linkedIn[k]?.has(id)).toBe(true)
      }
    })
  })

  it('the stand-ins are hidden from readers and keyboard', () => {
    const withStandIns = parts.filter((p) => p.includes('class="anchors"'))
    expect(withStandIns.length).toBeGreaterThan(0)
    for (const p of withStandIns) {
      const block = p.slice(p.indexOf('<div class="anchors"'))
      expect(block.startsWith('<div class="anchors" aria-hidden="true">')).toBe(true)
      for (const a of block.match(/<a [^>]*>/g) ?? []) expect(a).toContain('tabindex="-1"')
    }
  })
})
