// 1.1.0 Rich text (3a): Mermaid diagrams. Mermaid is large, so it is loaded the first time a diagram is shown. Strict
// mode: no scripts, no click handlers, no HTML in labels; the SVG comes back sanitised.
import { T } from '../../../shared/text'

type MermaidApi = { initialize: (c: Record<string, unknown>) => void; render: (id: string, text: string) => Promise<{ svg: string }> }
let mermaid: Promise<MermaidApi> | null = null
let next = 0
let lastTheme = ''

const theme = (): string => (document.documentElement.dataset['theme'] === 'light' || !document.documentElement.dataset['theme'] ? 'default' : 'dark')

/** Draws a diagram into `into` (a problem shows as a short note; the code stays as typed). */
export async function renderDiagram(source: string, into: HTMLElement): Promise<void> {
  if (!source.trim()) {
    into.replaceChildren()
    return
  }
  try {
    mermaid ??= import('mermaid').then((m) => m.default as unknown as MermaidApi)
    const api = await mermaid
    if (theme() !== lastTheme) {
      lastTheme = theme()
      api.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        // a diagram's own %%{init}%% line may not change these (SEC-110-04: no style or font from the text)
        secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'themeCSS', 'themeVariables', 'fontFamily', 'altFontFamily'], theme: lastTheme, layout: 'dagre', htmlLabels: false, flowchart: { htmlLabels: false } })
    }
    const { svg } = await api.render(`rq-diagram-${++next}`, source)
    into.innerHTML = svg
    into.classList.remove('rich__diagram-picture--problem')
  } catch (e) {
    into.classList.add('rich__diagram-picture--problem')
    into.textContent = T.richText.diagramProblem(e instanceof Error ? e.message.split('\n')[0] ?? '' : String(e))
  }
}
