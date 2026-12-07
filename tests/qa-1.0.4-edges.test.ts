// QA 1.0.4: edge cases for the "listed" shortcut in readItemFile, the unflushed atomic write, the PDF join on bad input, update-log helpers.
import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createFileRepositoryStore } from '../src/modules/repository-store'
import { writeFileAtomic } from '../src/modules/safe-files'
import { isPrivateDevFeed, shortError } from '../src/modules/updater'
import { joinPdfParts, parsePdf } from '../src/main/pdfJoin'

const R = join(__dirname, '..')
const schemaFile = join(R, 'config', 'default-schema.yaml')
const base = mkdtempSync(join(tmpdir(), 'rq-qa104-'))
afterAll(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

async function repoWith(name: string) {
  const root = join(base, name)
  const repo = await createFileRepositoryStore(schemaFile).initialize(root)
  const a = repo.createItem('system-requirement', new Set(), { title: 'Alpha' })
  await repo.writeItem(a)
  return { repo, a, file: repo.itemPath(a.id, a.document) }
}

describe('readItemFile with a listing entry (one check per file)', () => {
  it('a file that grew past the limit after listing is still refused', async () => {
    const { repo, file } = await repoWith('grew')
    const [info] = await repo.listItemFiles()
    // the file becomes huge between the listing and the read
    await writeFile(join(repo.folder, file), '---\nid: X\n---\n' + 'x'.repeat(6_000_000))
    const r = await repo.readItemFile(file, { listed: info })
    expect(r.ok).toBe(false)
  })

  it('a file swapped for a link after listing is not followed', async () => {
    const { repo, file } = await repoWith('swapped')
    const [info] = await repo.listItemFiles()
    const outside = join(base, 'outside.md')
    writeFileSync(outside, '---\nid: REQ-OUTSIDE\ntype: system-requirement\ntitle: Out\n---\n')
    rmSync(join(repo.folder, file))
    try {
      symlinkSync(outside, join(repo.folder, file))
    } catch {
      return // no symlink right on this system
    }
    const r = await repo.readItemFile(file, { listed: info })
    expect(r.ok).toBe(false)
  })

  it('a listing entry of another path is ignored (checked again)', async () => {
    const { repo, file } = await repoWith('otherpath')
    const [info] = await repo.listItemFiles()
    await mkdir(join(repo.folder, 'sub'), { recursive: true })
    const r = await repo.readItemFile(file, { listed: { ...info!, path: 'other.md', size: 1 } })
    expect(r.ok).toBe(true)
  })

  it('a file deleted after listing gives a message, not a crash', async () => {
    const { repo, file } = await repoWith('gone')
    const [info] = await repo.listItemFiles()
    rmSync(join(repo.folder, file))
    const r = await repo.readItemFile(file, { listed: info })
    expect(r.ok).toBe(false)
  })
})

describe('writeFileAtomic without flush', () => {
  it('writes text, bytes and creates the folder; leaves no temporary file', async () => {
    const f = join(base, 'w', 'deep', 'a.txt')
    await writeFileAtomic(f, 'héllo ✓', { mkdir: true, flush: false })
    expect(await readFile(f, 'utf8')).toBe('héllo ✓')
    await writeFileAtomic(f, new Uint8Array([1, 2, 3]), { flush: false })
    expect([...(await readFile(f))]).toEqual([1, 2, 3])
    expect(readdirSync(join(base, 'w', 'deep'))).toEqual(['a.txt'])
  })
  it('a failed write (target folder missing) leaves nothing behind and throws', async () => {
    const f = join(base, 'nofolder', 'a.txt')
    await expect(writeFileAtomic(f, 'x', { flush: false })).rejects.toThrow()
    expect(existsSync(join(base, 'nofolder'))).toBe(false)
  })
  it('overwrites an existing file with an empty string', async () => {
    const f = join(base, 'empty.txt')
    await writeFileAtomic(f, 'full', { flush: false })
    await writeFileAtomic(f, '', { flush: false })
    expect(await readFile(f, 'utf8')).toBe('')
  })
})

describe('PDF join on bad input', () => {
  const bad: [string, Uint8Array][] = [
    ['empty', new Uint8Array()],
    ['text', Buffer.from('not a pdf')],
    ['startxref without number', Buffer.from('%PDF-1.4\nstartxref\nabc\n%%EOF')],
    ['startxref beyond the file', Buffer.from('%PDF-1.4\nstartxref\n999999\n%%EOF')],
    ['xref loop', Buffer.from('%PDF-1.4\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 /Prev 9 >>\nstartxref\n9\n%%EOF')]
  ]
  for (const [name, bytes] of bad)
    it(`${name}: throws an error (does not hang)`, () => {
      expect(() => parsePdf(bytes)).toThrow()
    })
  it('joining with no parts does not crash the process', () => {
    try {
      const r = joinPdfParts([], [])
      expect(r.pages).toBe(0)
    } catch (e) {
      expect(e).toBeInstanceOf(Error)
    }
  })
  it('one bad part among good ones throws, never returns a partial file', () => {
    expect(() => joinPdfParts([Buffer.from('junk')], ['<section class="item" id="REQ-1">'])).toThrow()
  })
})

describe('update log helpers', () => {
  it('shortError: first line only, capped, any value', () => {
    expect(shortError(new Error('a\r\nb'))).toBe('a')
    expect(shortError(new Error('x'.repeat(500))).length).toBe(201)
    expect(shortError('plain')).toBe('plain')
    expect(shortError(undefined)).toBe('undefined')
    expect(shortError(null)).toBe('null')
    expect(shortError(new Error(''))).toBe('')
    expect(shortError({ message: 'obj' })).toBe('[object Object]')
  })
  it('shortError: a message starting with a newline logs an empty line', () => {
    // the first line is empty, so the real reason is lost
    expect(shortError(new Error('\nHTTP 404 real reason'))).not.toBe('')
  })
  it('isPrivateDevFeed: only the dev repository, case-insensitive', () => {
    expect(isPrivateDevFeed('Claude_WorkSpace')).toBe(true)
    expect(isPrivateDevFeed('reqochet')).toBe(false)
    // SEC-104-07 (builder, 5 Dec 2026): every feed but the public "reqochet" counts as private — no private name in the code
    expect(isPrivateDevFeed(' claude_workspace')).toBe(true)
    expect(isPrivateDevFeed(' reqochet ')).toBe(false)
    expect(isPrivateDevFeed('')).toBe(false)
  })
})
