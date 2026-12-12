// "Tidy all texts" on a repository from the command line (12 Dec 2026, the owner: tidy Claude_SandBox for him). It runs
// the app's own code — the editor's rule (`canonical`, in a page made by jsdom) and the workspace's `allTexts` /
// `tidyTexts` — not a second implementation. Nothing is committed.
//
//   npx tsx tools/tidy-repo.mts <repository folder> [--dry-run]
import { JSDOM } from 'jsdom'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const dom = new JSDOM('<!doctype html><html><body></body></html>')
const g = globalThis as Record<string, unknown>
for (const key of ['window', 'document', 'navigator', 'Node', 'HTMLElement', 'Element', 'DocumentFragment', 'getComputedStyle', 'MutationObserver']) {
  if (g[key] === undefined) g[key] = key === 'window' ? dom.window : (dom.window as unknown as Record<string, unknown>)[key]
}

const root = process.argv[2]
const dryRun = process.argv.includes('--dry-run')
if (!root) {
  console.error('Usage: npx tsx tools/tidy-repo.mts <repository folder> [--dry-run]')
  process.exit(2)
}

const { canonical } = await import('../src/renderer/src/rich/canonical')
const { createSystemGitAdapter } = await import('../src/modules/git-adapter')
const { createSqliteIndexCache } = await import('../src/modules/index-cache')
const { createFileRepositoryStore } = await import('../src/modules/repository-store')
const { cacheFileName, createWorkspace } = await import('../src/modules/workspace')

const userDir = mkdtempSync(join(tmpdir(), 'rq-tidy-repo-'))
const ws = createWorkspace({
  store: createFileRepositoryStore(resolve('config', 'default-schema.yaml')),
  git: createSystemGitAdapter(),
  openIndex: (r: string) => createSqliteIndexCache(join(userDir, cacheFileName(r))),
  userDir,
  log: { info: () => undefined, warn: (m: string) => console.warn(m), error: (m: string) => console.error(m) },
  watchFiles: false
})
try {
  const t0 = performance.now()
  await ws.open(resolve(root))
  const all = await ws.allTexts()
  const t1 = performance.now()
  const changes: { id: string; from: string; to: string }[] = []
  const refused: string[] = []
  for (const t of all) {
    if (t.text === '') continue
    const c = canonical(t.text)
    if (!c.ok) refused.push(`${t.id} (${c.reason})`)
    else if (c.text !== t.text) changes.push({ id: t.id, from: t.text, to: c.text })
  }
  const t2 = performance.now()
  console.log(`${all.length} texts: ${changes.length} change, ${refused.length} left as they are; opening ${Math.round(t1 - t0)} ms, rule ${Math.round(t2 - t1)} ms`)
  if (refused.length) console.log(`Left as they are: ${refused.slice(0, 20).join(', ')}${refused.length > 20 ? ', …' : ''}`)
  if (!dryRun && changes.length) {
    const r = await ws.tidyTexts(changes)
    console.log(`Written ${r.written}, skipped ${r.skipped.length}; writing ${Math.round(performance.now() - t2)} ms`)
  }
} finally {
  await ws.close?.()
  rmSync(userDir, { recursive: true, force: true })
}
