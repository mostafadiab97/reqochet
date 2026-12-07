import { T } from '../../../shared/text'
import { dismissProblem, useProblems } from '../lib/problems'
import { Icon } from './icons'

/** The problems no screen showed in place (1.0.5): each with what went wrong and a Close button. */
export function ProblemBanner() {
  const problems = useProblems()
  if (problems.length === 0) return null
  return (
    <div className="problem-banner">
      {problems.map((p) => (
        <p key={p.id} className="notice notice--error problem-banner__item" role="alert">
          <span>{T.common.actionFailed(p.message)}</span>
          <button type="button" className="icon-btn icon-btn--small" aria-label={T.common.close} title={T.common.close} onClick={() => dismissProblem(p.id)}>
            <Icon name="close" />
          </button>
        </p>
      ))}
    </div>
  )
}
