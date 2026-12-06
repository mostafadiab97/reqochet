// 1.0.5 (the owner, X-3): a project's Git hooks (scripts Git runs on commit, push, pull…) run only when the user said so,
// per project. The answer lives on this PC (user settings), never in the repository — a repository must not approve
// itself — together with a fingerprint of the hook files: when they change, reqochet asks again.
import { join, normalize } from 'node:path'
import { readFile } from 'node:fs/promises'
import type { HookQuestion, ProjectHooks } from '../../shared/api'
import type { GitAdapter } from '../git-adapter'
import { writeFileAtomic } from '../safe-files'

type Choice = { choice: 'run' | 'off'; fingerprint: string }

export function createHookChoices(userDir: string, git: Pick<GitAdapter, 'activeHooks' | 'setHooksOff'>, warn: (m: string) => void) {
  const file = join(userDir, 'git-hooks.json')
  let choices: Record<string, Choice> | null = null
  const load = async (): Promise<Record<string, Choice>> => {
    if (choices) return choices
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown
      choices = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, Choice>) : {}
    } catch {
      choices = {}
    }
    return choices
  }

  /** What the project has and what the user said: none (no active hooks), on, off, or ask (new or changed hooks). */
  async function status(root: string): Promise<ProjectHooks> {
    let found: { names: string[]; fingerprint: string }
    try {
      found = await git.activeHooks(root)
    } catch {
      return { root, names: [], state: 'none' }
    }
    if (found.names.length === 0) return { root, names: [], state: 'none' }
    const c = (await load())[normalize(root)]
    const state = !c || c.fingerprint !== found.fingerprint ? 'ask' : c.choice === 'run' ? 'on' : 'off'
    return { root, names: found.names, state }
  }

  /** On opening a project: hooks run in every Git call only when the stored answer is "Run them" for these scripts. */
  async function apply(root: string): Promise<void> {
    git.setHooksOff(root, (await status(root)).state !== 'on')
  }

  return {
    status,
    /**
     * Before Commit, Push and Pull: sets Git's hooks on or off for this project as the user decided, or returns the
     * question to ask first (nothing has been done then).
     */
    async gate(root: string): Promise<HookQuestion | null> {
      const st = await status(root)
      if (st.state === 'ask') return { root, names: st.names }
      git.setHooksOff(root, st.state !== 'on') // 'none' too: a hook added later must not run unasked
      return null
    },
    /**
     * Around an action that changes the project's files (pull, switch branch, undo…): hooks kept in the project are off
     * while it runs (it may bring new scripts), and the answer is checked again afterwards — new or changed scripts
     * are off until the user is asked (SEC-105-02).
     */
    async around<R>(root: string, action: () => Promise<R>): Promise<R> {
      let inProject = false
      try {
        inProject = (await git.activeHooks(root)).inProject === true
      } catch {
        // no hooks folder to read: nothing to switch
      }
      if (inProject) git.setHooksOff(root, true)
      try {
        return await action()
      } finally {
        if (inProject) await apply(root).catch((e: unknown) => warn(`Git hooks check: ${String(e)}`))
      }
    },
    apply,
    /** The user's answer for this project, with the fingerprint of the hooks as they are now. */
    async choose(root: string, choice: 'run' | 'off'): Promise<ProjectHooks> {
      const found = await git.activeHooks(root)
      const all = await load()
      if (found.names.length === 0) delete all[normalize(root)]
      else all[normalize(root)] = { choice, fingerprint: found.fingerprint }
      await writeFileAtomic(file, JSON.stringify(all, null, 2), { mkdir: true }).catch((e: unknown) => warn(`Could not save the Git hooks choice: ${(e as Error).message}`))
      git.setHooksOff(root, choice !== 'run')
      return status(root)
    },
    /** The folder the scripts are in ("Show me the scripts"). */
    async folder(root: string): Promise<string | null> {
      try {
        return (await git.activeHooks(root)).dir
      } catch {
        return null
      }
    }
  }
}
