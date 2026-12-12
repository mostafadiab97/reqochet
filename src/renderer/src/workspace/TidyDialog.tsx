import { useEffect, useRef, useState } from 'react'
import type { TidyChange } from '../../../shared/api'
import { T } from '../../../shared/text'
import { Icon } from '../components/icons'
import { errorMessage, useModalKeys } from '../lib/hooks'
import { canonical } from '../rich/canonical'

/** How many texts are put into the editor's form before the window gets a moment to draw (keeps it responsive). */
const SLICE = 250

/**
 * "Tidy all texts" (1.1.0, the owner's R-03): every item text is put once into the form the new editor writes, by
 * reqochet's own fixed rule (`canonical`). A text the rule cannot keep word for word is left alone and counted.
 * The written texts are ordinary changes: reviewed in Changes, committed by the user.
 */
/**
 * `onWritten` runs once the texts are written (the window refreshes); `onDone(true)` closes the dialog and opens the
 * Changes view, `onDone(false)` only closes it. The result stays in the dialog until the user closes it, so it is read
 * even while the Changes view opens (12 Dec 2026: it was a notice hidden behind that view).
 */
export function TidyDialog(props: { onWritten: () => void; onDone: (openChanges: boolean) => void }) {
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 })
  const [plan, setPlan] = useState<{ changes: TidyChange[]; total: number; refused: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = (): void => {
    if (!busy) props.onDone(false)
  }
  useModalKeys(panel, close)

  useEffect(() => {
    let stop = false
    void (async () => {
      try {
        const all = await window.reqochet.allTexts()
        const changes: TidyChange[] = []
        const refused: string[] = []
        for (let i = 0; i < all.length && !stop; i += SLICE) {
          for (const t of all.slice(i, i + SLICE)) {
            if (t.text === '') continue
            const c = canonical(t.text)
            if (!c.ok) refused.push(t.id)
            else if (c.text !== t.text) changes.push({ id: t.id, from: t.text, to: c.text })
          }
          setProgress({ done: Math.min(i + SLICE, all.length), total: all.length })
          await new Promise((r) => setTimeout(r, 0))
        }
        if (!stop) setPlan({ changes, total: all.length, refused })
      } catch (e) {
        if (!stop) setError(errorMessage(e))
      }
    })()
    return () => {
      stop = true
    }
  }, [])

  const run = async (): Promise<void> => {
    if (!plan) return
    setBusy(true)
    const r = await window.reqochet.tidyTexts(plan.changes).catch((e: unknown) => ({ ok: false as const, message: errorMessage(e) }))
    setBusy(false)
    if (r.ok) {
      setResult(r.message)
      props.onWritten()
    } else setError(r.message)
  }

  const t = T.richText
  return (
    <div className="modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={panel} tabIndex={-1} className="modal__panel modal__panel--narrow" role="dialog" aria-modal="true" aria-labelledby="tidy-title">
        <header className="modal__header">
          <div>
            <h2 className="modal__title" id="tidy-title">
              {t.tidyTitle}
            </h2>
            <p className="muted">{t.tidyIntro}</p>
          </div>
          <button type="button" className="icon-btn" aria-label={T.common.close} onClick={close} disabled={busy}>
            <Icon name="close" />
          </button>
        </header>
        <div className="modal__body">
          {error && <p className="error">{error}</p>}
          {!plan && !error && (
            <p>
              <progress className="tidy__progress" max={progress.total || 1} value={progress.done} aria-label={t.tidyChecking(progress.done, progress.total)} /> {t.tidyChecking(progress.done, progress.total)}
            </p>
          )}
          {/* only the result is read out, not every step (UX-10) */}
          <p aria-live="polite">{result ?? (plan ? (plan.changes.length === 0 ? t.tidyNothing : t.tidySummary(plan.changes.length, plan.total)) : busy ? t.tidyBusy : '')}</p>
          {plan && plan.refused.length > 0 && (
            <details>
              <summary>{t.tidyRefused(plan.refused.length)}</summary>
              <p className="muted" dir="ltr">
                {plan.refused.join(', ')}
              </p>
            </details>
          )}
        </div>
        <footer className="modal__footer actions">
          {result !== null ? (
            <>
              <button type="button" className="btn" onClick={() => props.onDone(false)}>
                {T.common.close}
              </button>
              <button type="button" className="btn btn--primary" autoFocus onClick={() => props.onDone(true)}>
                {t.tidyShowChanges}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn" onClick={close} disabled={busy}>
                {T.common.cancel}
              </button>
              <button type="button" className="btn btn--primary" onClick={() => void run()} disabled={busy || !plan || plan.changes.length === 0}>
                {busy ? t.tidyBusy : t.tidyButton(plan?.changes.length ?? 0)}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  )
}
