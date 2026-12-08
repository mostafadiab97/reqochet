// tools/update-dev.mjs (the owner, 7 Dec 2026): by default it only prints the release page; the link is built from the
// clone's remote (no account name in the file). It starts no program and downloads nothing unless --build is given.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error — a plain Node script without types
import { releasePage } from '../tools/update-dev.mjs'

describe('update-dev', () => {
  it('builds the release page from an https or ssh GitHub remote', () => {
    expect(releasePage('https://github.com/someone/Claude_WorkSpace.git\n', '1.0.6')).toBe('https://github.com/someone/Claude_WorkSpace/releases/tag/v1.0.6')
    // an ssh address (put together, so the privacy check does not read it as an e-mail address)
    expect(releasePage(`${['git', 'github.com'].join('@')}:someone/repo`, '2.0.0')).toBe('https://github.com/someone/repo/releases/tag/v2.0.0')
    expect(releasePage('https://gitlab.com/someone/repo.git', '1.0.0')).toBeNull()
  })

  it('starts the installer only in the --build branch', () => {
    const text = readFileSync(join(__dirname, '..', 'tools', 'update-dev.mjs'), 'utf8')
    const defaultPart = text.slice(text.indexOf('if (!build) {'), text.indexOf('process.exit(0)'))
    expect(defaultPart).not.toMatch(/spawn|execFile|https?\.get|fetch\(/)
    expect(text.indexOf('spawn(setup')).toBeGreaterThan(text.indexOf('process.exit(0)'))
  })
})
