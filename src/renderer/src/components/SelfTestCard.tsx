import { useEffect, useRef, useState } from 'react'
import { useSessionState } from '../lib/sessionState'
import { withActivity } from '../lib/activity'
import type { DataSelfTestResult } from '../../../shared/api'
import { T } from '../../../shared/text'

const SIZES = [1_000, 10_000, 50_000]

// QA-3 (1.0.3): a time that is missing shows "—", never "NaN s"
const seconds = (ms: number): string => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : '—')

/** The whole results table as text, for "Copy results" (the owner, 3 Dec 2026), like the release self-test's report. */
export function dataTestReport(r: DataSelfTestResult, app: string): string {
  return [T.settings.dataTest.reportTitle(app, r.items), ...resultRows(r).map(([name, value, note]) => `${name}: ${value}${note ? ` ${note}` : ''}`)].join('\n')
}

/** The rows of the results table (name, value, note) — the table and "Copy results" show the same. */
function resultRows(r: DataSelfTestResult): [string, string, string, boolean?][] {
  const tx = T.settings.dataTest
  const perFile = (ms: number, files: number): string => (files > 0 && Number.isFinite(ms) ? `(${tx.perFile(ms / files)})` : '')
  return [
    [tx.writing(r.items), seconds(r.writeMs), perFile(r.writeMs, r.items)],
    // 1.0.4: the same disk without reqochet's checks — shows whether the time goes to the PC or to reqochet
    ...(r.plainFiles && r.plainWriteMs !== undefined ? [[tx.plainWrite(r.plainFiles), seconds(r.plainWriteMs), perFile(r.plainWriteMs, r.plainFiles), true] as [string, string, string, boolean]] : []),
    [tx.firstIndex, seconds(r.firstIndexMs), ''],
    [tx.reopen, seconds(r.resyncMs), ''],
    ...r.queries.map((q): [string, string, string] => [tx.query(q.name), `${q.ms} ms`, tx.matches(q.total)])
  ]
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

  // UI-7 (UI/UX review 1.0.4): the "Copied" timer is cleared on a new copy, a new run and when the page closes
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const run = async (): Promise<void> => {
    window.clearTimeout(timer.current)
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
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied('no'), 4000)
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
        {state.kind === 'done' && (
          <button type="button" className="btn" onClick={() => void copy(state.r)}>
            {copied === 'yes' ? T.common.copied : T.settings.dataTest.copyResults}
          </button>
        )}
        <span role="status" className={copied === 'failed' ? 'error-text' : 'sr-only'}>
          {copied === 'yes' ? T.common.copied : copied === 'failed' ? T.common.copyFailed : ''}
        </span>
      </div>

      {state.kind === 'failed' && <p className="error-text">{T.settings.dataTest.failed(state.message)}</p>}
      {/* 1.0.4 (the owner): results fold away like the release self-test's; Copy results sits next to Run */}
      {state.kind === 'done' && (
        <details className="results-fold">
          <summary>{T.settings.dataTest.results}</summary>
          <table className="results">
            <tbody>
              {/* UI-9: the comparison row reads as a baseline, not as one more measurement */}
              {resultRows(state.r).map(([name, value, note, baseline]) => (
                <tr key={name} className={baseline ? 'results__row--baseline' : undefined}>
                  <th scope="row">{name}</th>
                  <td>
                    {value} {note && <span className="muted-inline">{note}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  )
}
