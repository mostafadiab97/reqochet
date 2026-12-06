import { answerHooks, useHooksQuestion } from '../lib/hooksGate'
import { HooksDialog } from './HooksDialog'

/** Shows the hooks window when a Git action is waiting for that decision (lib/hooksGate). */
export function HooksGateHost() {
  const pending = useHooksQuestion()
  if (!pending) return null
  return <HooksDialog question={pending.question} onDone={(choice) => answerHooks(choice !== null)} />
}
