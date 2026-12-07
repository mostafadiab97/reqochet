// 1.0.5 (the owner, X-3): a Git action that answers "decide about the project's hooks first" shows the hooks window,
// and after the answer runs again. One place for every Commit, Push and Pull the window starts (useGit, the commit
// window); the window itself is HooksGateHost in the app.
import { useSyncExternalStore } from 'react'
import type { GitResult, HookQuestion } from '../../../shared/api'

let pending: { question: HookQuestion; answer: (ok: boolean) => void } | null = null
const listeners = new Set<() => void>()
const notify = (): void => {
  for (const l of listeners) l()
}

/** Runs a Git action; when it needs the hooks decision, asks, then runs it once more (Cancel: the first answer stays). */
export async function withHooksAnswer(op: () => Promise<GitResult>): Promise<GitResult> {
  const r = await op()
  if (r.ok || !r.hooks) return r
  const question = r.hooks
  const decided = await new Promise<boolean>((resolve) => {
    pending = { question, answer: resolve }
    notify()
  })
  return decided ? op() : r
}

/** The question waiting for an answer (HooksGateHost shows it). */
export function useHooksQuestion(): { question: HookQuestion; answer: (ok: boolean) => void } | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => pending
  )
}

export function answerHooks(ok: boolean): void {
  const p = pending
  pending = null
  notify()
  p?.answer(ok)
}
