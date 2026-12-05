// The owner's rule (3 Dec 2026): no .bat / .cmd / .ps1 / .vbs files in the repository or in the public copy — the company
// antivirus flagged the old update-dev.bat (copies itself to %TEMP%, starts an .exe) even inside .git/objects. The
// check next to the privacy check (CI, release, tools/public-copy.mjs) refuses them; this test holds it to that.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const tool = join(__dirname, '..', 'tools', 'check-no-scripts.mjs')
const base = mkdtempSync(join(tmpdir(), 'rq-noscripts-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

const repoWith = (name: string, files: Record<string, string>): string => {
  const dir = join(base, name)
  execFileSync('git', ['init', '-q', dir])
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text)
  return dir
}
const check = (dir: string) => spawnSync(process.execPath, [tool, dir], { encoding: 'utf8' })

describe('no batch or PowerShell files (the owner, 3 Dec 2026)', () => {
  it('this repository has none', () => {
    const tracked = execFileSync('git', ['ls-files'], { cwd: join(__dirname, '..'), encoding: 'utf8' }).split('\n')
    expect(tracked.filter((f) => /\.(bat|cmd|ps1|vbs)$/i.test(f))).toEqual([])
  })

  it.each(['update.bat', 'run.CMD', 'setup.ps1', 'x.vbs'])('the check fails on %s, even before it is committed', (file) => {
    const r = check(repoWith(file.replace(/\W/g, '-'), { 'README.md': 'hello', [file]: 'echo hi' }))
    expect(r.status).toBe(1)
    expect(r.stderr).toContain(file)
  })

  it('passes a folder with only allowed files (and the workflows and the public copy run it)', () => {
    const r = check(repoWith('clean', { 'README.md': 'hello', 'tool.mjs': 'console.log(1)' }))
    expect(r.status).toBe(0)
    const root = join(__dirname, '..')
    // tools/public-copy.mjs is private (not in the public copy, where this test also runs — 1.0.4-next.1)
    for (const f of ['.github/workflows/build.yml', '.github/workflows/release.yml', 'tools/public-copy.mjs'].filter((x) => existsSync(join(root, x)))) expect(readFileSync(join(root, f), 'utf8')).toContain('check-no-scripts.mjs')
  })
})
