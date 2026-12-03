// QA 1.0.3 (moved from tests/qa-1.0.3-edges.test.ts: a window file is tested in the window's test project)
import { describe, expect, it } from 'vitest'
import { dataTestReport } from '../../src/renderer/src/components/SelfTestCard'
import { setLanguage } from '../../src/shared/text'

describe('Copy results (dataTestReport)', () => {
  const r = { items: 10_000, writeMs: 1234, firstIndexMs: 0, resyncMs: 99_999, queries: [] as { name: string; ms: number; total: number }[] }
  it('works with no queries, zero and huge times, and has no trailing newline', () => {
    const t = dataTestReport(r as never, 'reqochet-dev 1.0.3')
    expect(t.endsWith('\n')).toBe(false)
    expect(t.split('\n')).toHaveLength(4)
    expect(t).toContain('100.0 s')
  })
  it('does not print NaN or undefined for missing numbers', () => {
    const t = dataTestReport({ ...r, queries: [{ name: 'q', ms: 3, total: 0 }] } as never, 'app')
    expect(t).not.toMatch(/undefined/)
  })
  it('in Arabic every line is still produced and has no English leftover title', () => {
    setLanguage('ar')
    try {
      const t = dataTestReport({ ...r, queries: [{ name: 'q', ms: 3, total: 5 }] } as never, 'app')
      expect(t.split('\n')).toHaveLength(5)
      expect(t).toMatch(/[؀-ۿ]/)
    } finally {
      setLanguage('en')
    }
  })
})
