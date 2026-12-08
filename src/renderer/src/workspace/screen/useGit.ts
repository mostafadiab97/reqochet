// The Git bar's state and actions (grouped out of WorkspaceScreen). No automatic pulls: Push first
// offers to pull.
import { useCallback, useEffect, useState } from 'react'
import type { GitResult, GitState, MergePlan } from '../../../../shared/api'
import { T } from '../../../../shared/text'
import { errorMessage } from '../../lib/hooks'
import { beginActivity } from '../../lib/activity'
import { withHooksAnswer } from '../../lib/hooksGate'
import type { GitNotice } from '../GitPanels'

export function useGit(opts: { dataVersion: number; dirty: boolean; afterChange: () => Promise<void> }) {
  const { dataVersion, dirty, afterChange } = opts
  const [state, setState] = useState<GitState | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<GitNotice | null>(null)
  const [pushOffer, setPushOffer] = useState(false)
  /** A pull that needs decisions (M8): the merge window is open while this is set. */
  const [plan, setPlan] = useState<MergePlan | null>(null)
  /** When the last pull in this window worked (status bar). */
  const [lastPull, setLastPull] = useState<Date | null>(null)

  // Git status follows every change of the data (saves, moves, links, refresh on window focus).
  useEffect(() => {
    let live = true
    const t = window.setTimeout(() => {
      void window.reqochet
        .getGitState()
        .then((st) => live && setState(st))
        .catch(() => {})
    }, 250)
    return () => {
      live = false
      window.clearTimeout(t)
    }
  }, [dataVersion])

  // the core's own messages that no single call returns (1.0.3: saved files the disk did not confirm) — shown here,
  // in the same notice line as Git's outcomes, so they cannot be missed
  useEffect(() => window.reqochet.onWorkspaceNotice((message) => setNotice({ ok: false, message })), [])

  const blocked = dirty ? T.git.blocked : null
  const dismiss = useCallback(() => setNotice(null), [])

  /** Runs a Git action that may change files and shows its outcome; true when it worked. */
  const perform = async (label: string, op: () => Promise<GitResult>): Promise<boolean> => {
    setBusy(label)
    setNotice(null)
    const endActivity = beginActivity() // the eyes look busy while Git works
    try {
      const r = await withHooksAnswer(op)
      setState(r.state)
      if (!r.ok && r.plan) {
        setPlan(r.plan) // the merge window asks; nothing changed yet
        return false
      }
      setNotice({ ok: r.ok, message: r.message, ...(r.neutral ? { neutral: true } : {}), ...(!r.ok && r.items ? { items: r.items } : {}) })
      if (r.ok) await afterChange() // a pull or a switch changes items; a push may tidy positions
      return r.ok
    } catch (e) {
      setNotice({ ok: false, message: errorMessage(e) })
      return false
    } finally {
      setBusy(null)
      endActivity()
    }
  }
  /** Runs pull or push; true when it worked. */
  const run = async (action: 'pull' | 'push'): Promise<boolean> => {
    const ok = await perform(action === 'pull' ? T.git.pulling : T.git.pushing, () => window.reqochet[action]())
    if (ok && action === 'pull') setLastPull(new Date())
    return ok
  }

  /** The merge window closed: finished (result) or cancelled (null). */
  const mergeDone = (r: GitResult | null): void => {
    setPlan(null)
    if (!r) return
    setState(r.state)
    setNotice({ ok: r.ok, message: r.message, ...(r.neutral ? { neutral: true } : {}), ...(!r.ok && r.items ? { items: r.items } : {}) })
    if (r.ok) {
      setLastPull(new Date())
      void afterChange()
    }
  }

  /** "Publish to GitHub": add the remote and push for the first time. */
  const publish = async (url: string): Promise<void> => {
    setBusy(T.git.pushing)
    setNotice(null)
    try {
      const r = await withHooksAnswer(() => window.reqochet.publishToRemote(url))
      setState(r.state)
      setNotice({ ok: r.ok, message: r.message, ...(r.neutral ? { neutral: true } : {}) })
    } catch (e) {
      setNotice({ ok: false, message: errorMessage(e) })
    } finally {
      setBusy(null)
    }
  }

  /** The Push button: offers to pull first when the branch is on the remote already (first push: nothing to pull). */
  const requestPush = (): void => {
    if (state?.upstream) {
      setNotice(null)
      setPushOffer(true)
    } else void run('push')
  }
  const answerPush = async (choice: 'pull-first' | 'push' | 'cancel'): Promise<void> => {
    setPushOffer(false)
    if (choice === 'cancel') return
    if (choice === 'pull-first' && !(await run('pull'))) return
    await run('push')
  }

  /** `quiet`: the dialog shows the result itself, so no second message in the corner. */
  const onPanelResult = (r: GitResult, quiet = false): void => {
    setState(r.state)
    if (r.ok) {
      // 1.0.6: staging answers with no message — no empty note
      if (!quiet && r.message) setNotice({ ok: true, message: r.message })
      void afterChange()
    }
  }

  return {
    state,
    lastPull,
    // a failed reload keeps the last state; the next refresh tries again (1.0.2, CRA-12)
    reload: () => void window.reqochet.getGitState().then(setState, () => undefined),
    busy,
    notice,
    dismiss,
    /** Shows a short outcome in the notice line (1.0.3: a kept copy restored). */
    say: (message: string) => setNotice({ ok: true, message }),
    blocked,
    run,
    onPanelResult,
    requestPush,
    publish: (url: string) => void publish(url),
    pushOffer,
    answerPush: (c: 'pull-first' | 'push' | 'cancel') => void answerPush(c),
    plan,
    mergeDone,
    pullFrom: (name: string) => perform(T.git.pulling, () => window.reqochet.pullFrom(name)),
    createBranch: (name: string) => perform(T.git.switching, () => window.reqochet.createBranch(name)),
    switchBranch: (name: string, changes: 'take' | 'discard') => perform(T.git.switching, () => window.reqochet.switchBranch(name, changes)),
    /** Delete a branch: the panel asks again when Git says it has unmerged commits (no notice for that question). */
    deleteBranch: async (name: string, force: boolean): Promise<{ ok: boolean; unmerged?: boolean; message: string }> => {
      try {
        const r = await window.reqochet.deleteBranch(name, force)
        setState(r.state)
        const unmerged = !r.ok && r.unmerged === true
        if (!unmerged) setNotice({ ok: r.ok, message: r.message })
        return { ok: r.ok, message: r.message, ...(unmerged ? { unmerged } : {}) }
      } catch (e) {
        return { ok: false, message: errorMessage(e) }
      }
    }
  }
}
