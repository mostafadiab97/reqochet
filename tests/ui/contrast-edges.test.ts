// Edge cases: contrastRatio / isHexColour with short, long and bad input.
import { describe, expect, it } from 'vitest'
import { contrastRatio, isHexColour } from '../../src/renderer/src/lib/contrast'

describe('contrast', () => {
  it('black on white is 21, same colour is 1, order does not matter', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#ffffff', '#000')).toBeCloseTo(21, 5)
    expect(contrastRatio('#abc', '#abc')).toBeCloseTo(1, 10)
  })
  it('#rgb equals #rrggbb, upper case and spaces are fine', () => {
    expect(contrastRatio('#f80', '#000')).toBeCloseTo(contrastRatio('#ff8800', '#000000'), 10)
    expect(contrastRatio(' #FFF ', '#000')).toBeCloseTo(21, 5)
  })
  it('isHexColour', () => {
    for (const ok of ['#fff', '#FFFFFF', ' #123abc ']) expect(isHexColour(ok)).toBe(true)
    for (const no of ['', '#', '#ff', '#fffff', '#fffffff', 'fff', '#ggg', 'red', 'rgb(0,0,0)', '#12345g', '#fff;'])
      expect(isHexColour(no)).toBe(false)
  })
  it('bad input gives NaN, never a throw (the caller must check isHexColour first)', () => {
    expect(() => contrastRatio('red', '#fff')).not.toThrow()
    expect(Number.isNaN(contrastRatio('red', '#fff'))).toBe(true)
    expect(Number.isNaN(contrastRatio('', ''))).toBe(true)
  })
  // T-3 (fixed in 1.0.5): CSS accepts #rgba / #rrggbbaa, so the editor does too; see-through text is laid over its
  // background before the contrast is measured
  it('#rgba / #rrggbbaa are hex colours; a see-through text colour is measured over its background', () => {
    expect(isHexColour('#ffff')).toBe(true)
    expect(isHexColour('#11223344')).toBe(true)
    expect(contrastRatio('#000000ff', '#ffffff')).toBeCloseTo(21, 5)
    // half-transparent black on white is mid grey: far less contrast than black
    const half = contrastRatio('#00000080', '#ffffff')
    expect(half).toBeGreaterThan(3)
    expect(half).toBeLessThan(5)
    expect(contrastRatio('#0000', '#ffffff')).toBeCloseTo(1, 5)
  })
})
