import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import type { ExportProgress } from '../../../shared/api'
import { T } from '../../../shared/text'
import { useLanguage } from '../lib/language'

/** Shown only when an export takes longer than this (a quick CSV should not flash a window). */
const SHOW_AFTER_MS = 300

/**
 * 1.0.5 (the owner: long exports must never freeze the window): the export's progress — the step it is on, a bar
 * (printing: part n of N), and Cancel, which stops it without writing a file. Hidden while the save dialog is open.
 */
export function ExportProgressWindow() {
  useLanguage()
  const [progress, setProgress] = useState<ExportProgress | null>(null)
  const [visible, setVisible] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const cancelButton = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    const off = window.reqochet.onExportProgress((p) => {
      if (p.step === 'done') {
        window.clearTimeout(timer.current)
        timer.current = undefined
        setProgress(null)
        setVisible(false)
        setCancelling(false)
        return
      }
      setProgress(p)
      if (p.step === 'choose') return setVisible(false)
      if (timer.current === undefined) timer.current = window.setTimeout(() => setVisible(true), SHOW_AFTER_MS)
      else if (p.step !== 'collect') setVisible(true)
    })
    return () => {
      off()
      window.clearTimeout(timer.current)
    }
  }, [])
  useEffect(() => {
    if (visible) cancelButton.current?.focus()
  }, [visible])

  if (!progress || !visible || progress.step === 'choose') return null
  const tx = T.exportProgress
  const label =
    progress.step === 'print' && progress.total
      ? tx.print(Math.min(progress.done ?? 0, progress.total), progress.total)
      : progress.step === 'join'
        ? tx.join
        : progress.step === 'write'
          ? tx.write
          : tx.collect
  const cancel = (): void => {
    setCancelling(true)
    void window.reqochet.cancelExport()
  }
  // Esc cancels; Tab stays on the window's one button (the Export dialog behind it is not reachable)
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (!cancelling) cancel()
    } else if (e.key === 'Tab') {
      e.preventDefault()
      cancelButton.current?.focus()
    }
  }
  const determinate = progress.step === 'print' && !!progress.total
  return (
    // above the dialog that started the export (the Export dialog stays open behind it)
    <div className="modal modal--top" role="presentation">
      <div className="modal__panel modal__panel--narrow export-progress" role="dialog" aria-modal="true" aria-labelledby="export-progress-title" onKeyDown={onKeyDown}>
        <header className="modal__header">
          <h2 className="modal__title" id="export-progress-title">
            {tx.title}
          </h2>
        </header>
        <div className="modal__body">
          <p role="status" id="export-progress-status">{cancelling ? tx.cancelling : label}</p>
          {determinate ? (
            <progress className="export-progress__bar" max={progress.total} value={progress.done ?? 0} aria-labelledby="export-progress-status" />
          ) : (
            <progress className="export-progress__bar" aria-labelledby="export-progress-status" />
          )}
          <p className="muted">{tx.keepWorking}</p>
        </div>
        <footer className="modal__footer actions">
          <button
            ref={cancelButton}
            type="button"
            className="btn"
            disabled={cancelling}
            onClick={cancel}
          >
            {T.common.cancel}
          </button>
        </footer>
      </div>
    </div>
  )
}
