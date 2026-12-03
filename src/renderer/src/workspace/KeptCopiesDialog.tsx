import { useEffect, useRef, useState } from 'react'
import type { RepoInfo } from '../../../shared/api'
import type { KeptCopy } from '../../../shared/domain'
import { T } from '../../../shared/text'
import { Icon } from '../components/icons'
import { errorMessage, useModalKeys } from '../lib/hooks'

/** A copy's date as the user reads it: local date and time, without seconds. */
const shown = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/** One copy's sentence: whose edit, from when. */
const describe = (c: KeptCopy): string =>
  c.kind === 'item' && c.restorable && c.id ? T.kept.item(c.id, c.title || T.common.noTitle, shown(c.date)) : c.kind === 'item' ? T.kept.unreadable(c.path, shown(c.date)) : T.kept.other(c.target, shown(c.date))

/**
 * CR102-16 (the owner, 23 Nov 2026): a save that did not finish left a copy of the edit — shown when a project opens and
 * right after a failed save, one row per copy (newest first): Restore it (the normal conflict-checked save), Show the
 * file, Discard it (asks again). "Later" closes it; the copies stay in the Problems list until handled.
 */
export function KeptCopiesDialog(props: { copies: KeptCopy[]; onChanged: (info: RepoInfo | null, message?: string) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The copy whose Restore or Discard is waiting for "yes". */
  const [asking, setAsking] = useState<{ path: string; what: 'restore' | 'discard' } | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  // UX-2/UX-3 (UI/UX review 1.0.3): the buttons are swapped for the question, so the focus goes into it — and back to
  // the button that asked when the question is cancelled
  const askRef = useRef<HTMLDivElement>(null)
  const back = useRef<{ path: string; what: 'restore' | 'discard' } | null>(null)
  useEffect(() => {
    if (asking) askRef.current?.querySelector('button')?.focus()
    else if (back.current) {
      const { path, what } = back.current
      back.current = null
      panel.current?.querySelector<HTMLButtonElement>(`li[data-path="${CSS.escape(path)}"] button[data-action="${what}"]`)?.focus()
    }
  }, [asking])
  const cancel = (): void => {
    back.current = asking
    setAsking(null)
  }
  const close = (): void => {
    if (!busy) props.onClose()
  }
  useModalKeys(panel, close)

  const run = async (c: KeptCopy, what: 'restore' | 'discard'): Promise<void> => {
    setError(null)
    setAsking(null)
    setBusy(true)
    try {
      if (what === 'restore') {
        const r = await window.reqochet.restoreKeptCopy(c.path)
        if (r.ok) props.onChanged(r.info, T.kept.restored(r.id))
        else setError(r.message)
      } else {
        const r = await window.reqochet.discardKeptCopy(c.path)
        if (r.ok) props.onChanged(r.info)
        else setError(r.message)
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  // Restore asks first only when the file changed after the copy; Discard always asks (the edit is lost)
  const restore = (c: KeptCopy): void => (c.changedSince ? setAsking({ path: c.path, what: 'restore' }) : void run(c, 'restore'))

  return (
    <div className="modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={panel} tabIndex={-1} className="modal__panel" role="dialog" aria-modal="true" aria-labelledby="kept-title">
        <header className="modal__header">
          <div>
            <h2 className="modal__title" id="kept-title">
              {T.kept.title}
            </h2>
            <p className="muted">{T.kept.intro}</p>
          </div>
          <button type="button" className="icon-btn" aria-label={T.common.close} onClick={close} disabled={busy}>
            <Icon name="close" />
          </button>
        </header>
        <div className="modal__body">
          <ul className="kept">
            {props.copies.map((c, i) => (
              // UX-1: each row holds a group named by its sentence, so its buttons say which copy they act on (the group
              // sits inside the list item: a list item itself may not be a group)
              <li key={c.path} data-path={c.path}>
                <div className="kept__row" role="group" aria-labelledby={`kept-${i}`}>
                <p className="kept__what" id={`kept-${i}`}>
                  {describe(c)}
                </p>
                {c.sameAsSaved && <p className="muted">{T.kept.same}</p>}
                {!c.sameAsSaved && c.changedSince && <p className="muted">{T.kept.changed}</p>}
                {asking?.path === c.path ? (
                  <div ref={askRef} className="kept__ask" role="group" aria-label={asking.what === 'restore' ? T.kept.restore : T.kept.discard}>
                    <p>{asking.what === 'restore' ? T.kept.askRestore(c.id ?? c.target) : T.kept.askDiscard}</p>
                    <div className="actions">
                      <button type="button" className="btn" disabled={busy} onClick={cancel}>
                        {T.common.cancel}
                      </button>
                      <button type="button" className={asking.what === 'discard' ? 'btn btn--danger' : 'btn btn--primary'} disabled={busy} onClick={() => void run(c, asking.what)}>
                        {asking.what === 'restore' ? T.kept.yesRestore : T.kept.yesDiscard}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="actions">
                    {c.restorable && (
                      <button type="button" className="btn btn--primary" data-action="restore" disabled={busy} onClick={() => restore(c)}>
                        {T.kept.restore}
                      </button>
                    )}
                    <button type="button" className="btn" disabled={busy} onClick={() => void window.reqochet.showKeptCopy(c.path)}>
                      {T.kept.show}
                    </button>
                    <button type="button" className="btn" data-action="discard" disabled={busy} onClick={() => setAsking({ path: c.path, what: 'discard' })}>
                      {T.kept.discard}
                    </button>
                  </div>
                )}
                </div>
              </li>
            ))}
          </ul>
          {error && (
            <p className="notice notice--error" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="modal__footer actions">
          <button type="button" className="btn" onClick={close} disabled={busy}>
            {T.kept.later}
          </button>
        </footer>
      </div>
    </div>
  )
}
