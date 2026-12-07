import { useCallback, useEffect, useState } from 'react'
import type { ProjectHooks } from '../../../shared/api'
import { T } from '../../../shared/text'
import { HooksDialog } from './HooksDialog'
import { ScriptsBadge } from './ScriptsBadge'

/** Settings → Privacy and access (1.0.5, the owner): each recent project's Git hooks, and a way to change the answer. */
export function ProjectHooksSettings() {
  const [list, setList] = useState<{ name: string; hooks: ProjectHooks }[] | null>(null)
  const [asking, setAsking] = useState<ProjectHooks | null>(null)
  const load = useCallback(() => {
    void window.reqochet.getRecentRepositories().then(async (recent) => {
      const all = await Promise.all(recent.map(async (r) => ({ name: r.name, hooks: await window.reqochet.projectHooks(r.root).catch(() => null) })))
      setList(all.flatMap((x) => (x.hooks && x.hooks.state !== 'none' ? [{ name: x.name, hooks: x.hooks }] : [])))
    })
  }, [])
  useEffect(load, [load])
  return (
    <div>
      <h2 className="privacy__title">{T.hooks.settingsTitle}</h2>
      <p className="hint">{T.hooks.intro}</p>
      {list !== null && list.length === 0 && <p className="muted">{T.hooks.settingsNone}</p>}
      {list && list.length > 0 && (
        <ul className="privacy__list privacy__hooks">
          {list.map((x) => (
            <li key={x.hooks.root}>
              <span>{x.name}</span> <ScriptsBadge hooks={x.hooks} project={x.name} onClick={() => setAsking(x.hooks)} />
            </li>
          ))}
        </ul>
      )}
      {asking && (
        <HooksDialog
          question={{ root: asking.root, names: asking.names }}
          onDone={() => {
            setAsking(null)
            load()
          }}
        />
      )}
    </div>
  )
}
