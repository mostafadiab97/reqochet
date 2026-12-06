import { useEffect, useRef, useState } from 'react'
import type { HookQuestion } from '../../../shared/api'
import { T } from '../../../shared/text'
import { errorMessage } from '../lib/hooks'

/**
 * 1.0.5 (the owner, X-3): may this project's Git hooks run? Asked before the first Commit, Push or Pull (and when the
 * scripts changed), and from the scripts badge on the home screen or Settings. The answer is kept on this PC.
 */
export function HooksDialog(props: { question: HookQuestion; onDone: (choice: 'run' | 'off' | null) => void }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLButtonElement | null>(null)
  useEffect(() => first.current?.focus(), [])
  const choose = async (choice: 'run' | 'off'): Promise<void> => {
    setBusy(true)
    try {
      await window.reqochet.setHookChoice(props.question.root, choice)
      props.onDone(choice)
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }
  const tx = T.hooks
  return (
    <div className="modal modal--top" role="presentation">
      <div
        className="modal__panel modal__panel--narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hooks-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            props.onDone(null)
          }
        }}
      >
        <header className="modal__header">
          <h2 className="modal__title" id="hooks-title">
            {tx.title}
          </h2>
        </header>
        <div className="modal__body">
          <p>{tx.intro}</p>
          <p>
            <strong>{tx.scripts(props.question.names.join(', '))}</strong>{' '}
            <button type="button" className="link-btn" onClick={() => void window.reqochet.showHookScripts(props.question.root)}>
              {tx.show}
            </button>
          </p>
          <p className="muted">{tx.remembered}</p>
          <p className="muted">{tx.cancelHint}</p>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="modal__footer actions">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void choose('run')}>
            {tx.run}
          </button>
          <button ref={first} type="button" className="btn" disabled={busy} onClick={() => void choose('off')}>
            {tx.off}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => props.onDone(null)}>
            {T.common.cancel}
          </button>
        </footer>
      </div>
    </div>
  )
}
