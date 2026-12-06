// 1.0.5 (security review SEC-WP4-01, SEC-WP4-02): a zip file (.reqifz, .xlsx, a Word template) is unpacked with a
// counter, before anything uses it: its parts are streamed in small chunks and the unpacking stops as soon as the total
// passes the limit — a small file that unpacks to gigabytes is refused without filling the memory. The sizes written in
// the zip's own header are not trusted (a file can lie about them).
import JSZip from 'jszip'

export class ZipTooLargeError extends Error {
  constructor(readonly limit: number) {
    super(`unpacks to more than ${Math.round(limit / 1_000_000)} MB`)
    this.name = 'ZipTooLargeError'
  }
}

/** Opens a zip and checks, by unpacking with a counter, that all its files together stay within `maxBytes`. */
export async function loadZipWithin(data: Uint8Array, maxBytes: number, only?: (name: string) => boolean): Promise<JSZip> {
  const zip = await JSZip.loadAsync(data)
  let total = 0
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || (only && !only(entry.name))) continue
    await new Promise<void>((resolve, reject) => {
      // a Node stream of the unpacked bytes, in small chunks
      const stream = entry.nodeStream('nodebuffer')
      stream.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > maxBytes) {
          stream.pause()
          stream.removeAllListeners('data')
          reject(new ZipTooLargeError(maxBytes))
        }
      })
      stream.on('error', reject)
      stream.on('end', () => resolve())
    })
  }
  return zip
}
