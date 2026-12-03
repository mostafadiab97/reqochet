import { useState } from 'react'
import { useSessionState } from '../lib/sessionState'
import { withActivity } from '../lib/activity'
import type { DataSelfTestResult } from '../../../shared/api'
import { T } from '../../../shared/text'

const SIZES = [1_000, 10_000, 50_000]

// QA-3 (1.0.3): a time that is missing shows "—", never "NaN s"
const seconds = (ms: number): string => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : '—')

/** The whole results table as text, for "Copy results" (the owner, 3 Dec 2026), like the release self-test's report. */
export function dataTestReport(r: DataSelfTestResult, app: string): string {
  const tx = T.settings.dataTest
  return [
    tx.reportTitle(app, r.items),
    `${tx.writing(r.items)}: ${seconds(r.writeMs)}`,
    `${tx.firstIndex}: ${seconds(r.firstIndexMs)}`,
    `${tx.reopen}: ${seconds(r.resyncMs)}`,
    ...r.queries.map((q) => `${tx.query(q.name)}: ${q.ms} ms ${tx.matches(q.total)}`)
  ].join('\n')
}

/**
 * Lets a tester measure the data layer on their own PC: generates fictional items in a temporary folder,
 * indexes them, runs typical table queries, then deletes everything. Nothing in any real repository is touched.
 */
/** Kept for the whole window session, so leaving the page does not lose a running test (0.15.0 step 1). */
const IDLE = { kind: 'idle' } as const

export function SelfTestCard() {
  const [size, setSize] = useState(10_000)
  // UX-8/UX-11 (UI/UX review 1.0.3): the outcome is announced, a failure shown, and "Copied" goes back after a while
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no')
  const [state, setState] = useSessionState<{ kind: 'idle' } | { kind: 'running'; size: number } | { kind: 'done'; r: DataSelfTestResult } | { kind: 'failed'; message: string }>('selfTest.data', IDLE)

  const run = async (): Promise<void> => {
    setCopied('no')
    setState({ kind: 'running', size })
    try {
      setState({ kind: 'done', r: await withActivity(() => window.reqochet.runDataSelfTest(size)) })
    } catch (e) {
      setState({ kind: 'failed', message: e instanceof Error ? e.message : String(e) })
    }
  }

  const copy = async (r: DataSelfTestResult): Promise<void> => {
    try {
      const info = await window.reqochet.getAppInfo()
      await navigator.clipboard.writeText(dataTestReport(r, `${info.name} ${info.version}`))
      setCopied('yes')
    } catch {
      setCopied('failed')
    }
    window.setTimeout(() => setCopied('no'), 4000)
  }

  return (
    <section className="card" aria-labelledby="selftest-title">
      <h2 id="selftest-title">{T.settings.dataTest.title}</h2>
      <p className="hint hint--flush">{T.settings.dataTest.intro}</p>
      <div className="actions">
        <label className="select">
          <span>{T.settings.dataTest.items}</span>
          <select value={size} onChange={(e) => setSize(Number(e.target.value))} disabled={state.kind === 'running'}>
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s.toLocaleString('en')}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn--primary" onClick={() => void run()} disabled={state.kind === 'running'}>
          {state.kind === 'running' ? T.settings.dataTest.running(state.size) : T.settings.dataTest.run}
        </button>
      </div>

      {state.kind === 'failed' && <p className="error-text">{T.settings.dataTest.failed(state.message)}</p>}
      {state.kind === 'done' && (
        <table className="results">
          <tbody>
            <tr>
              <th scope="row">{T.settings.dataTest.writing(state.r.items)}</th>
              <td>{seconds(state.r.writeMs)}</td>
            </tr>
            <tr>
              <th scope="row">{T.settings.dataTest.firstIndex}</th>
              <td>{seconds(state.r.firstIndexMs)}</td>
            </tr>
            <tr>
              <th scope="row">{T.settings.dataTest.reopen}</th>
              <td>{seconds(state.r.resyncMs)}</td>
            </tr>
            {state.r.queries.map((q) => (
              <tr key={q.name}>
                <th scope="row">{T.settings.dataTest.query(q.name)}</th>
                <td>
                  {q.ms} ms <span className="muted-inline">{T.settings.dataTest.matches(q.total)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {state.kind === 'done' && (
        <div className="actions selftest__copy">
          <button type="button" className="btn" onClick={() => void copy(state.r)}>
            {copied === 'yes' ? T.common.copied : T.settings.dataTest.copyResults}
          </button>
          <span role="status" className={copied === 'failed' ? 'error-text' : 'sr-only'}>
            {copied === 'yes' ? T.common.copied : copied === 'failed' ? T.common.copyFailed : ''}
          </span>
        </div>
      )}
    </section>
  )
}
