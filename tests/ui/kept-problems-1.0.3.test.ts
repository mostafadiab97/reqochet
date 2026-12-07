// CR102-16 (1.0.3): copies kept after a save did not finish come first in the Problems list, as warnings whose
// button opens the kept-copies window.
import { describe, expect, it } from 'vitest'
import { problemsOf } from '../../src/renderer/src/workspace/screen/problemList'
import { T } from '../../src/shared/text'

describe('the Problems list (window)', () => {
  it('lists kept copies first, as warnings that open the kept-copies window', () => {
    const list = problemsOf(
      { schemaProblems: [], issues: [{ itemId: 'REQ-1', path: 'links', message: 'broken', severity: 'error' }] },
      [{ path: 'items/REQ-2.md.0a1b2c3d.tmp', target: 'items/REQ-2.md', kind: 'item', id: 'REQ-2', title: 't', date: '2026-11-27T10:00:00.000Z', restorable: true, sameAsSaved: false, changedSince: false }]
    )
    expect(list[0]).toMatchObject({ group: 'kept', severity: 'warning', fix: 'kept-copy', subject: 'REQ-2', message: T.kept.problem })
    expect(list).toHaveLength(2)
  })
})
