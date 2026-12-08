import { useState } from 'react'
import { T } from '../../../shared/text'
import { COMMIT_ALL_KEY } from '../workspace/ChangesView'

/** Settings → Environment → Committing (1.0.6): the "commit everything when nothing is staged" choice, on this PC. */
export function CommittingCard() {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(COMMIT_ALL_KEY) === '1'
    } catch {
      return false
    }
  })
  return (
    <section className="card" aria-labelledby="committing-title">
      <h2 id="committing-title">{T.staging.settingTitle}</h2>
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked)
            try {
              localStorage.setItem(COMMIT_ALL_KEY, e.target.checked ? '1' : '0')
            } catch {
              // private window: not remembered
            }
          }}
        />
        <span>{T.staging.settingCommitAll}</span>
      </label>
      <p className="hint">{T.staging.settingCommitAllHint}</p>
    </section>
  )
}
