import type { ProjectHooks } from '../../../shared/api'
import { T } from '../../../shared/text'
import { Icon } from './icons'

/**
 * 1.0.5 (the owner): a project's scripts (Git hooks) — on, off or not decided yet — as an icon and a word (never colour
 * alone). Shown only when the project has active hooks; a click opens the hooks window.
 */
export function ScriptsBadge(props: { hooks: ProjectHooks; project: string; onClick: () => void }) {
  if (props.hooks.state === 'none') return null
  const tx = T.hooks
  const [icon, word, kind] = props.hooks.state === 'on' ? (['scriptsOn', tx.on, 'on'] as const) : props.hooks.state === 'off' ? (['scriptsOff', tx.offState, 'off'] as const) : (['scriptsAsk', tx.ask, 'ask'] as const)
  return (
    <button type="button" className={`scripts-badge scripts-badge--${kind}`} title={tx.badge(word, props.project)} aria-label={tx.badge(word, props.project)} onClick={props.onClick}>
      <Icon name={icon} />
      <span>{word}</span>
    </button>
  )
}
