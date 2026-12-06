// SEC-WP4-01, SEC-WP4-02 (security review 1.0.4): zip files are unpacked with a counter — a small file that unpacks to
// far more, or one whose header lies about the sizes, is refused while unpacking, with little memory used.
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { loadZipWithin, ZipTooLargeError } from '../src/modules/import-export'

async function bomb(bytes: number, lieAboutSize = false): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('doc.reqif', new Uint8Array(bytes))
  const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } })
  if (lieAboutSize) {
    // patch the uncompressed size in the local header and the central directory to 1,000 bytes
    const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
    for (let i = 0; i < out.length - 4; i++) {
      const sig = view.getUint32(i, true)
      if (sig === 0x04034b50) view.setUint32(i + 22, 1000, true)
      if (sig === 0x02014b50) view.setUint32(i + 24, 1000, true)
    }
  }
  return out
}

describe('zip files are unpacked with a counter (1.0.5)', () => {
  it('accepts a zip within the limit', async () => {
    const zip = await loadZipWithin(await bomb(1_000_000), 2_000_000)
    expect(Object.keys(zip.files)).toEqual(['doc.reqif'])
  })
  it('refuses a small file that unpacks to more than the limit, without unpacking it all', async () => {
    const data = await bomb(60_000_000)
    expect(data.length).toBeLessThan(200_000)
    const before = process.memoryUsage().rss
    await expect(loadZipWithin(data, 5_000_000)).rejects.toBeInstanceOf(ZipTooLargeError)
    expect(process.memoryUsage().rss - before).toBeLessThan(40_000_000)
  })
  it('refuses a zip whose header lies about the unpacked size', async () => {
    await expect(loadZipWithin(await bomb(20_000_000, true), 5_000_000)).rejects.toBeInstanceOf(ZipTooLargeError)
  })
})

describe('schema.yaml is read like an item file (SEC-WP4-03, 1.0.5)', () => {
  it('a schema that is a link, or larger than 1 MB, is not read', async () => {
    const { mkdtempSync, rmSync, symlinkSync, writeFileSync, renameSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { createFileRepositoryStore } = await import('../src/modules/repository-store')
    const base = mkdtempSync(join(tmpdir(), 'rq-schema-'))
    try {
      const store = createFileRepositoryStore(join(__dirname, '..', 'config', 'default-schema.yaml'))
      const repo = await store.initialize(join(base, 'p'))
      const schema = join(repo.folder, repo.metaDir, 'schema.yaml')
      writeFileSync(schema, `${'# padding\n'.repeat(120_000)}`)
      await expect(store.open(join(base, 'p'))).rejects.toThrow(/larger than 1 MB/)
      if (process.platform !== 'win32') {
        renameSync(schema, join(base, 'elsewhere.yaml'))
        symlinkSync(join(base, 'elsewhere.yaml'), schema)
        await expect(store.open(join(base, 'p'))).rejects.toThrow(/Not a plain file/)
      }
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
