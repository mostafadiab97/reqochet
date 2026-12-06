// 1.0.5 (the owner: "a clear error, never silence"; review D-1…D-5): a window call that fails and is not handled where it
// was made is shown in one banner under the top bar — never only in the log. Screens that handle an error themselves
// show it in place; everything else ends up here (the global unhandled-rejection handler in main.tsx calls showProblem).
import { useSyncExternalStore } from 'react'

export interface Problem {
  id: number
  message: string
}

let problems: Problem[] = []
let next = 1
const listeners = new Set<() => void>()
const notify = (): void => {
  for (const l of listeners) l()
}

/** Shows a problem in the banner (each text once: an earlier equal one moves to the end). At most three are kept. */
export function showProblem(message: string): void {
  const text = message.trim()
  if (!text || problems.at(-1)?.message === text) return
  problems = [...problems.filter((p) => p.message !== text), { id: next++, message: text }].slice(-3)
  notify()
}

export function dismissProblem(id: number): void {
  problems = problems.filter((p) => p.id !== id)
  notify()
}

/** The problems shown now (the banner reads them through useProblems). */
export const currentProblems = (): Problem[] => problems

export function useProblems(): Problem[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => problems
  )
}
