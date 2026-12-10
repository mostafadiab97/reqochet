// 1.1.0 Rich text (3a): "Tidy all texts" (the owner, 10 Dec 2026). The editor's form is made in the window (it holds
// the Tiptap rules); this side hands out every item's text and writes back the ones that changed — each only if its
// text is still what the window was given (NFR-05: a text someone changed meanwhile is left alone and counted).
import { ConflictError } from '../repository-store'
import { contentFingerprint } from '../items'
import { T } from '../../shared/text'
import type { WorkspaceContext } from './context'

import type { TidyChange, TidyResult } from '../../shared/api'

export function createTidyOps(ctx: WorkspaceContext) {
  return {
    /** Every item's ID and text (from the index: no file is opened). */
    allTexts(): { id: string; text: string }[] {
      const s = ctx.need()
      const rids = s.index.matching({}).map((r) => r.rid)
      return s.index.rows(rids).map((r) => ({ id: r.id, text: r.text ?? '' }))
    },

    async tidyTexts(changes: TidyChange[]): Promise<TidyResult> {
      const s = ctx.need()
      const skipped: string[] = []
      const paths: string[] = []
      // CR110-05: a tidied text means the same; links that were up to date with it stay up to date (not suspect)
      const moved: { id: string; from: string; to: string }[] = []
      for (const c of changes) {
        const read = await s.repo.readItem(c.id)
        if (!read || !read.ok || read.item.text !== c.from) {
          skipped.push(c.id)
          continue
        }
        try {
          // not flushed one by one: the queued action flushes all its writes once at the end (1.0.3)
          await s.repo.writeItem({ ...read.item, text: c.to }, { expectedRevision: read.revision })
          paths.push(s.repo.itemPath(c.id, read.item.document))
          const from = contentFingerprint(read.item)
          const to = contentFingerprint({ ...read.item, text: c.to })
          if (from !== to) moved.push({ id: c.id, from, to })
        } catch (e) {
          if (!(e instanceof ConflictError)) ctx.log.error(`Tidying ${c.id} failed`, e)
          skipped.push(c.id)
        }
      }
      const written = paths.length
      for (const m of moved) {
        for (const ref of s.index.incomingLinks(m.id).filter((l) => !l.suspect)) {
          const src = await s.repo.readItem(ref.id)
          if (!src?.ok) continue
          let changed = false
          const links = src.item.links.map((l) => {
            if (l.target !== m.id || l.confirmed !== m.from) return l
            changed = true
            return { ...l, confirmed: m.to }
          })
          if (!changed) continue
          try {
            await s.repo.writeItem({ ...src.item, links }, { expectedRevision: src.revision })
            paths.push(s.repo.itemPath(ref.id, src.item.document))
          } catch (e) {
            if (!(e instanceof ConflictError)) ctx.log.error(`Keeping the link review of ${ref.id} failed`, e)
          }
        }
      }
      if (paths.length > 0) await s.index.syncPaths(s.repo, [...new Set(paths)])
      ctx.log.info(`Tidy all texts: ${written} written (${paths.length - written} link reviews kept), ${skipped.length} left as they were`)
      return { ok: true, written, skipped, message: T.richText.tidied(written, skipped.length) }
    }
  }
}
