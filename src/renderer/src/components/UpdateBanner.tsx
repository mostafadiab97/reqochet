import { useState } from 'react'
import type { UpdateStatus } from '../../../shared/api'
import { T } from '../../../shared/text'

/**
 * Shown above the content when a new version is offered, while it downloads and when it is ready. 1.1.1 (the owner,
 * 12 Dec 2026): nothing is downloaded before **Download** and nothing installed before **Restart and update**.
 */
export function UpdateBanner({ status }: { status: UpdateStatus | null }) {
  // Later hides the offer for this version until the app starts again (the check keeps running; Settings shows it)
  const [later, setLater] = useState<string | null>(null)
  if (status?.state === 'available' && later !== status.version) {
    return (
      <div className="banner banner--ready" role="region" aria-label={T.updates.availableRegion}>
        <span role="status">{T.updates.available(status.version)}</span>
        {status.notesUrl && (
          <a className="link-btn" href={status.notesUrl} target="_blank" rel="noreferrer">
            {T.updates.whatsNew}
          </a>
        )}
        <button type="button" className="btn btn--primary" onClick={() => void window.reqochet.downloadUpdate()}>
          {T.updates.download}
        </button>
        <button type="button" className="btn" onClick={() => setLater(status.version)}>
          {T.updates.later}
        </button>
      </div>
    )
  }
  if (status?.state === 'downloading') {
    return (
      <div className="banner" role="status">
        {T.updates.downloading(status.version, status.percent)}
      </div>
    )
  }
  if (status?.state === 'ready') {
    return (
      <div className="banner banner--ready" role="status">
        <span>{T.updates.ready(status.version)}</span>
        <button type="button" className="btn btn--primary" onClick={() => void window.reqochet.installUpdate()}>
          {T.updates.restart}
        </button>
      </div>
    )
  }
  return null
}

export function describeUpdate(status: UpdateStatus | null): string {
  switch (status?.state) {
    case undefined:
    case 'idle':
      return T.updates.notChecked
    case 'disabled':
      return T.updates.off(status.reason)
    case 'checking':
      return T.common.checking
    case 'up-to-date':
      return T.updates.upToDate(new Date(status.checkedAt).toLocaleTimeString())
    case 'available':
      return T.updates.availableShort(status.version)
    case 'downloading':
      return T.updates.downloadingShort(status.version, status.percent)
    case 'ready':
      return T.updates.readyShort(status.version)
    case 'error':
      return status.message
    case 'held':
      return T.updates.heldShort(status.version)
  }
}
