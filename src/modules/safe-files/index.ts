// PUBLIC ENTRY of the safe-files module. Other code may import only from this file.
// Responsibility: writing, renaming and deleting files so that a crash never leaves a half-written file
// (write to a temporary file, then rename it over the target) and so that the short locks Windows often
// puts on files (antivirus scanners, the search indexer, OneDrive, an editor) do not make an operation fail.
import { randomBytes } from 'node:crypto'
import { lstat, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Error codes Windows returns while another program briefly holds a file. */
const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES', 'EAGAIN', 'ENOTEMPTY'])
/** Waits between attempts (ms): about 1.5 s in total before giving up. */
const BACKOFF = [10, 20, 40, 80, 150, 250, 400, 600]

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export const isTransient = (e: unknown): boolean => TRANSIENT.has(String((e as NodeJS.ErrnoException)?.code))

/** Runs `fn`, retrying with a short back-off while the error looks like a temporary Windows lock. */
export async function withRetry<T>(fn: () => Promise<T>, waits: readonly number[] = BACKOFF): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (e) {
      const wait = waits[attempt]
      if (wait === undefined || !isTransient(e)) throw e
      await sleep(wait)
    }
  }
}

export interface AtomicWriteOptions {
  /** Create the parent folder if needed. */
  mkdir?: boolean
  /** For tests: the retry waits. */
  waits?: readonly number[]
  /**
   * Flush the file to the disk before the rename (default true, A-07). Bulk writes pass false: a flush costs ~6 ms per
   * file on Windows (an import of 10,000 items took 76 s instead of 9 s — the 1.0.2 release run), and a bulk change can
   * be redone, while a single save is what the user just typed.
   */
  flush?: boolean
}

/**
 * Writes `content` to `file` atomically: first to `<file>.<random>.tmp` in the same folder, flushed to the disk
 * (1.0.2, A-07: without the flush a power cut right after the rename can leave an empty file on some file systems),
 * then renames it over the target (retried while Windows holds a lock). If the final rename still fails, the
 * temporary file is KEPT so nothing typed is lost, and the error message names it.
 */
export async function writeFileAtomic(file: string, content: string | Uint8Array, options: AtomicWriteOptions = {}): Promise<void> {
  if (options.mkdir) await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
  try {
    if (options.flush === false) {
      // 1.0.4: without a flush exactly 1.0.1's write (the owner's PC wrote 10,000 items in 7 s with it)
      await (typeof content === 'string' ? writeFile(tmp, content, 'utf8') : writeFile(tmp, content))
    } else {
      const handle = await open(tmp, 'w')
      try {
        await (typeof content === 'string' ? handle.writeFile(content, 'utf8') : handle.writeFile(content))
        await handle.sync()
      } finally {
        await handle.close()
      }
    }
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {})
    throw e
  }
  try {
    await withRetry(() => rename(tmp, file), options.waits)
  } catch (e) {
    const err = new Error(`${(e as Error).message} — the new content was kept in ${tmp}`)
    ;(err as NodeJS.ErrnoException).code = (e as NodeJS.ErrnoException).code
    throw err
  }
}

/**
 * Writes an already written file through to the disk (1.0.3: bulk writes are flushed once at the end of the action —
 * on Windows a flush right after writing costs ~7 ms per file, a flush at the end ~0.3 ms; tests/measure-flush-1.0.3).
 * A file that is gone by now is fine (moved or deleted later in the same action): nothing to flush.
 */
export async function flushFile(file: string): Promise<void> {
  let handle
  try {
    // CR103-03: retried while Windows (antivirus, indexer) still holds the file it just saw written
    handle = await withRetry(() => open(file, 'r+'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
    throw e
  }
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** Deletes a file (no error if it does not exist), retried while Windows holds a lock. */
export const removeFile = (file: string, waits?: readonly number[]): Promise<void> => withRetry(() => rm(file, { force: true }), waits)

/** Renames a file, retried while Windows holds a lock. */
export const renameFile = (from: string, to: string, waits?: readonly number[]): Promise<void> => withRetry(() => rename(from, to), waits)

/** Raised by readPlainFile: the file is a link or a folder, or larger than allowed. */
export class NotReadableError extends Error {
  constructor(
    readonly reason: 'not-plain' | 'too-large',
    readonly limit: number
  ) {
    super(reason === 'not-plain' ? 'not a plain file' : `larger than ${limit} bytes`)
    this.name = 'NotReadableError'
  }
}

/**
 * A text file from a repository, read the way item files are (1.0.5, SEC-WP4-03): only a plain file (a committed link
 * is not followed) and only up to `maxBytes`. Other errors (a missing file) come through as they are.
 */
export async function readPlainFile(file: string, maxBytes: number): Promise<string> {
  const info = await lstat(file)
  if (!info.isFile()) throw new NotReadableError('not-plain', maxBytes)
  if (info.size > maxBytes) throw new NotReadableError('too-large', maxBytes)
  return readFile(file, 'utf8')
}
