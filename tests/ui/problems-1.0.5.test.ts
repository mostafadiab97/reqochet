// 1.0.5 (the owner: "a clear error, never silence"): failed actions nobody handled are shown in one banner.
import { describe, expect, it } from 'vitest'
import { currentProblems, dismissProblem, showProblem } from '../../src/renderer/src/lib/problems'

describe('problem banner store (1.0.5)', () => {
  it('shows each problem once, keeps the last three, and closes one by one', () => {
    showProblem('one')
    showProblem('one') // the same text twice in a row: once
    showProblem('two')
    showProblem('three')
    showProblem('four')
    showProblem('   ') // nothing to say: nothing shown
    expect(currentProblems().map((p) => p.message)).toEqual(['two', 'three', 'four'])
    dismissProblem(currentProblems()[0]!.id)
    expect(currentProblems().map((p) => p.message)).toEqual(['three', 'four'])
  })
})
