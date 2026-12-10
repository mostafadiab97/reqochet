// tools/sample-hook.mjs (the owner, 7 Dec 2026): installs a harmless pre-commit hook and removes it; never touches a
// hook that is not the sample. On POSIX, a commit runs it and writes the log line.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
// @ts-expect-error — a plain Node script without types
import { hookFile, sampleHook } from '../tools/sample-hook.mjs'

const base = mkdtempSync(join(tmpdir(), 'rq-sample-hook-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

function repo(name: string): string {
  const root = join(base, name)
  execFileSync('git', ['init', '-q', root])
  execFileSync('git', ['-C', root, 'config', 'user.name', 'T'])
  execFileSync('git', ['-C', root, 'config', 'user.email', 't@example.invalid'])
  return root
}

describe('sample hook', () => {
  it('installs, runs on a commit, and is removed', () => {
    const root = repo('a')
    expect(sampleHook(root)).toMatch(/Installed/)
    const file = hookFile(root) as string
    expect(existsSync(file)).toBe(true)
    if (process.platform !== 'win32') {
      writeFileSync(join(root, 'x.txt'), 'x')
      execFileSync('git', ['-C', root, 'add', '.'])
      execFileSync('git', ['-C', root, 'commit', '-q', '-m', 'x'])
      expect(readFileSync(join(root, '.git', 'reqochet-sample-hook.log'), 'utf8')).toMatch(/reqochet sample hook ran/)
    }
    expect(sampleHook(root, true)).toMatch(/Removed/)
    expect(existsSync(file)).toBe(false)
  })

  it('never replaces or removes a hook that is not the sample', () => {
    const root = repo('b')
    const file = hookFile(root) as string
    writeFileSync(file, '#!/bin/sh\nexit 0\n')
    expect(() => sampleHook(root)).toThrow(/not the sample/)
    expect(() => sampleHook(root, true)).toThrow(/not the sample/)
    expect(readFileSync(file, 'utf8')).toBe('#!/bin/sh\nexit 0\n')
  })

  it('installing twice is fine; removing when there is none says so', () => {
    const root = repo('c')
    sampleHook(root)
    expect(sampleHook(root)).toMatch(/Installed/)
    sampleHook(root, true)
    expect(sampleHook(root, true)).toMatch(/nothing to remove/)
  })
})
