// Contrast of two colours (WCAG 2): the theme editor warns when text gets hard to read (0.24.0). Same formula as the
// contrast test (tests/theme-contrast-0.15.test.ts).

/** #rgb, #rgba, #rrggbb or #rrggbbaa (1.0.5, T-3: CSS accepts the forms with alpha, so the editor does too). */
export const isHexColour = (v: string): boolean => /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v.trim())

/** [r, g, b, a] with r, g, b in 0…255 and a in 0…1; NaN for anything else. */
const parse = (hex: string): [number, number, number, number] => {
  let h = hex.trim().slice(1)
  if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('')
  if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(h)) return [NaN, NaN, NaN, NaN]
  const n = (i: number): number => parseInt(h.slice(i, i + 2), 16)
  return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1]
}

/** `top` laid over `under` (alpha compositing). */
const over = (top: [number, number, number, number], under: [number, number, number]): [number, number, number] =>
  [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])) as [number, number, number]

const luminance = ([r, g, b]: [number, number, number]): number => {
  const [lr, lg, lb] = [r, g, b].map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

/**
 * 1 … 21; 4.5 is the usual minimum for text, 3 for large text, edges and icons. `a` is the text (or edge) colour, `b` the
 * colour under it: a see-through `a` is laid over `b`, a see-through `b` over white (the page).
 */
export function contrastRatio(a: string, b: string): number {
  const back = over(parse(b), [255, 255, 255])
  const front = over(parse(a), back)
  const [x, y] = [luminance(front), luminance(back)].sort((p, q) => q - p) as [number, number]
  return (x + 0.05) / (y + 0.05)
}
