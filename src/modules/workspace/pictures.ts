// 1.1.0 Rich text (3a), the owner's R-05: pictures in an item's text are files in requirements/attachments/<ID>/, linked
// from the text as `/requirements/attachments/<ID>/<file>` (a repository-root path: GitHub shows it too). They are staged,
// committed and discarded with their item (compare.ts) and deleted with it only when the user says so.
import { lstat, readdir, readFile, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ATTACHMENTS_DIR, isSafeFileId } from '../repository-store'
import { removeFile, writeFileAtomic } from '../safe-files'
import { T } from '../../shared/text'
import type { WorkspaceContext } from './context'

const ATTACHMENTS = ATTACHMENTS_DIR
/** Above this a picture is refused (the window asks before 5 MB already); a requirement is not a photo album. */
export const MAX_PICTURE_BYTES = 25_000_000
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
/** A picture link in a text, as the editor writes it. */
export const PICTURE_PATH = /^\/requirements\/attachments\/([^/\\:]+)\/([^/\\:]+)$/

/** The first bytes of the picture types (Q-11: an empty or non-picture file is refused). */
function looksLikePicture(b: Uint8Array): boolean {
  const at = (bytes: number[], from = 0): boolean => bytes.every((x, i) => b[from + i] === x)
  return at([0x89, 0x50, 0x4e, 0x47]) || at([0xff, 0xd8, 0xff]) || at([0x47, 0x49, 0x46, 0x38]) || (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8))
}

/** A file name that is safe on every system and still says what it is ("Screenshot 1.png" → "Screenshot-1.png"). */
export function pictureFileName(name: string, type: string): string {
  const ext = Object.entries(TYPES).find(([, t]) => t === type)?.[0] ?? (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase()
  const base =
    name
      .replace(/\.[^.]*$/, '')
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 60) || 'picture'
  // names Windows keeps for devices get a suffix (Q-10)
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(base)) return `${base}-picture.${ext === 'jpeg' ? 'jpg' : ext}`
  return `${base}.${ext === 'jpeg' ? 'jpg' : ext}`
}

export function createPictureOps(ctx: WorkspaceContext) {
  /**
   * The item's pictures folder, or null when `attachments` or the item's folder is not a real folder (SEC-110-01: a
   * repository from someone else may hold a link there that points outside the project). Missing folders are fine.
   */
  const folderOf = async (id: string): Promise<string | null> => {
    const top = join(ctx.need().repo.folder, ATTACHMENTS)
    const dir = join(top, id)
    for (const f of [top, dir]) {
      const info = await lstat(f).catch(() => null)
      if (info && (info.isSymbolicLink() || !info.isDirectory())) return null
    }
    return dir
  }
  return {
    /** Saves a picture for an item; the answer is the link to put into the text. */
    async addPicture(id: string, name: string, type: string, bytes: Uint8Array): Promise<{ ok: true; path: string } | { ok: false; message: string }> {
      if (!isSafeFileId(id)) return { ok: false, message: T.richText.pictureRefused }
      const file = pictureFileName(name, type)
      if (!TYPES[file.split('.').pop() ?? '']) return { ok: false, message: T.richText.pictureType }
      if (!looksLikePicture(bytes)) return { ok: false, message: T.richText.pictureType }
      if (bytes.byteLength > MAX_PICTURE_BYTES) return { ok: false, message: T.richText.pictureTooLarge(MAX_PICTURE_BYTES / 1_000_000) }
      const dir = await folderOf(id)
      if (!dir) return { ok: false, message: T.richText.pictureRefused }
      // compared without case: on Windows A.png and a.png are one file (Q-09)
      const taken = new Set((await readdir(dir).catch(() => [] as string[])).map((n) => n.toLowerCase()))
      let chosen = file
      for (let n = 2; taken.has(chosen.toLowerCase()); n++) chosen = file.replace(/(\.[^.]+)$/, `-${n}$1`)
      await writeFileAtomic(join(dir, chosen), bytes, { mkdir: true })
      ctx.log.info(`Picture saved for ${id}: ${chosen} (${bytes.byteLength} bytes)`)
      return { ok: true, path: `/requirements/${ATTACHMENTS}/${id}/${chosen}` }
    },

    /** A picture of the project for showing (a data address; the window loads nothing from disk itself). */
    async readPicture(path: string): Promise<string | null> {
      const m = PICTURE_PATH.exec(path)
      if (!m || !isSafeFileId(m[1]!) || m[2]!.startsWith('.')) return null
      const type = TYPES[(m[2]!.split('.').pop() ?? '').toLowerCase()]
      if (!type) return null
      const dir = await folderOf(m[1]!)
      if (!dir) return null
      const file = join(dir, m[2]!)
      const info = await lstat(file).catch(() => null)
      if (!info || !info.isFile() || info.size > MAX_PICTURE_BYTES) return null
      return `data:${type};base64,${(await readFile(file)).toString('base64')}`
    },

    /** The item's pictures, as links. */
    async itemPictures(id: string): Promise<string[]> {
      if (!isSafeFileId(id)) return []
      const dir = await folderOf(id)
      const names = dir ? await readdir(dir).catch(() => [] as string[]) : []
      return names.filter((n) => !n.startsWith('.')).sort().map((n) => `/requirements/${ATTACHMENTS}/${id}/${n}`)
    },

    /** Deletes the item's pictures (asked when the item is deleted). */
    async deletePictures(id: string): Promise<number> {
      if (!isSafeFileId(id)) return 0
      const dir = await folderOf(id)
      if (!dir) return 0
      let count = 0
      for (const n of (await readdir(dir).catch(() => [] as string[])).filter((x) => !x.startsWith('.'))) {
        // only plain files: a link or a folder inside is left alone
        const info = await lstat(join(dir, n)).catch(() => null)
        if (!info?.isFile()) continue
        await removeFile(join(dir, n))
        count++
      }
      await rmdir(dir).catch(() => undefined)
      return count
    }
  }
}
