// Implementation: uses the Git installed on the user's PC (Git for Windows), so reqochet works
// with exactly the credentials, SSH keys and configuration the user already has.
// Every call passes arguments as an array (no shell), so file names and messages are never interpreted.
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { existsSync, mkdtempSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { removeFile } from '../safe-files'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, normalize, relative } from 'node:path'
import type { GitInfo } from '../../shared/api'
import type { CommitInfo, FileChange, GitAdapter, GitRef, GitStatus, MergeCheck, NameStatus, ReflogEntry } from './index'

/**
 * Runs `fn` with the message in a temporary file, for `git … -F <file>` (1.0.3, found by QA): a message on the command
 * line breaks past Windows' ~32,000-character command line, so commits, commit-tree and annotated tags read it from a
 * file — cleaned up by Git exactly as with `-m` (no editor). The folder is removed afterwards.
 */
async function withMessageFile<T>(message: string, fn: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'reqochet-msg-'))
  const file = join(dir, 'MESSAGE')
  try {
    await writeFile(file, message, 'utf8')
    return await fn(file)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export const GIT_DOWNLOAD_URL = 'https://git-scm.com/downloads/win'

export interface RunOptions {
  cwd?: string
  timeoutMs?: number
  /** Extra environment variables (e.g. GIT_INDEX_FILE for a temporary index, GIT_REFLOG_ACTION). */
  env?: Record<string, string>
  /** Text written to the program's standard input. */
  input?: string
}

/** Runs a program and returns its stdout; rejects with a GitError. Injected so tests can fake it. */
export type CommandRunner = (file: string, args: string[], options?: RunOptions) => Promise<string>

/** A Git command that failed: exit code and what Git printed, for messages and decisions. */
export class GitError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly code: number | null,
    readonly stdout: string,
    readonly stderr: string
  ) {
    super(message)
    this.name = 'GitError'
  }
}

const LOCAL_TIMEOUT = 30_000
/**
 * Commands over many files (a document folder of 10,000 items) — on Windows with a virus scanner, adding thousands of
 * files took longer than 30 s, Git was stopped halfway and the rename could not be put back.
 */
const BULK_TIMEOUT = 15 * 60_000
/** Paths per command: Windows refuses a command line over ~32,000 characters ("spawn ENAMETOOLONG"). */
const PATHS_PER_COMMAND = 200
const chunks = <X>(xs: X[], n = PATHS_PER_COMMAND): X[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))
/** A path list for `--pathspec-from-file=- --pathspec-file-nul` (no command-line length limit). */
const nulList = (paths: string[]): string => paths.map((p) => `${p}\0`).join('')
/** Pull and push may wait for the network or for the user to sign in (Git Credential Manager window). */
const NETWORK_TIMEOUT = 180_000

// GIT_LITERAL_PATHSPECS: a path is always a path, never a pattern — an ID like "X[1]" must not also match X1.md
const GIT_ENV = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C', LANG: 'C' })
/**
 * Settings every Git call gets: paths printed as they are, not quoted with octal escapes (an Arabic document
 * name made merge-tree and log print "requirements/\331\205…", so pulls and history missed those files), and on
 * Windows paths over 260 characters (a deep project folder + a long document name made commit fail). No file
 * monitor program from a received repository's settings is ever started.
 */
export const GIT_CONFIG_ARGS: readonly string[] = ['-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', ...(process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : [])]

/**
 * Reads many files of one commit through a single `git cat-file --batch` process (one process instead of one
 * `git show` per file — matters for thousands of files). Returns null for files missing in that commit.
 */
export function readBlobs(root: string, oids: string[], timeoutMs = 120_000): Promise<Map<string, string | null>> {
  // Objects are named by their blob ID (from `git diff --raw` / `ls-tree`). Naming them "<commit>:<path>" would make
  // Git search the folder listing for every file — very slow with 10,000 files in one folder.
  return new Promise((resolve, reject) => {
    const result = new Map<string, string | null>()
    const wanted = [...new Set(oids)]
    if (wanted.length === 0) return resolve(result)
    const child = spawn('git', [...GIT_CONFIG_ARGS, '-C', root, 'cat-file', '--batch'], { windowsHide: true, env: GIT_ENV() })
    const timer = setTimeout(() => child.kill(), timeoutMs)
    let buf: Buffer = Buffer.alloc(0)
    let index = 0
    let stderr = ''
    const parse = (): void => {
      while (index < wanted.length) {
        const nl = buf.indexOf(10)
        if (nl < 0) return
        const header = buf.subarray(0, nl).toString('utf8')
        const oid = wanted[index] as string
        if (header.endsWith(' missing') || header.endsWith(' ambiguous')) {
          result.set(oid, null)
          buf = buf.subarray(nl + 1)
          index++
          continue
        }
        const size = Number(header.split(' ')[2])
        if (buf.length < nl + 1 + size + 1) return // wait for the rest of this object
        result.set(oid, buf.subarray(nl + 1, nl + 1 + size).toString('utf8'))
        buf = buf.subarray(nl + 1 + size + 1)
        index++
      }
    }
    child.stdout.on('data', (chunk: Buffer) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
      parse()
      if (index >= wanted.length) child.stdin.end()
    })
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()))
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (index >= wanted.length) resolve(result)
      else reject(new GitError(stderr.trim() || `git cat-file stopped (${code ?? 'killed'})`, ['cat-file', '--batch'], code, '', stderr))
    })
    child.stdin.on('error', () => {}) // the process may close early on errors; reported via "close"
    child.stdin.write(wanted.map((o) => `${o}\n`).join(''))
  })
}

/** Every Git command this process ran and their time together (1.0.4: the release self-test shows it per step). */
const gitTime = { commands: 0, ms: 0 }
export const gitTimeSoFar = (): { commands: number; ms: number } => ({ ...gitTime })

const defaultRunner: CommandRunner = (file, args, options = {}) => {
  const started = performance.now()
  gitTime.commands++
  return timedRun(file, args, options).finally(() => {
    gitTime.ms += performance.now() - started
  })
}

const timedRun: CommandRunner = (file, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeoutMs ?? 10_000,
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
        // Never wait for a username/password typed into a terminal nobody sees; the Git Credential Manager
        // window (Git for Windows) still appears when a sign-in is needed. LC_ALL keeps messages parseable.
        env: { ...GIT_ENV(), ...options.env }
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        const code = typeof error.code === 'number' ? error.code : null
        // stopped by the time limit: say so — "Command failed: git …" alone hid the cause
        const tooMuch = (error as { code?: unknown }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
        const stopped = tooMuch ? 'Git was stopped: its output was too large. ' : (error as { killed?: boolean }).killed === true || (error as { signal?: string | null }).signal ? 'Git was stopped: it timed out. ' : ''
        const detail = `${stopped}${(stderr || stdout || error.message).trim()}`
        reject(new GitError(detail || `git ${args[0] ?? ''} failed`, args, code, stdout, stderr))
      }
    )
    if (options.input !== undefined) {
      child.stdin?.on('error', () => {}) // reported through the callback
      child.stdin?.end(options.input)
    }
  })

export function parseGitVersion(output: string): string | null {
  // e.g. "git version 2.47.1.windows.2"
  const match = /git version (\d+\.\d+\.\d+)/.exec(output)
  return match?.[1] ?? null
}

/** Conflict states in `git status` (both sides changed the file and Git could not combine them). */
const CONFLICT_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

/**
 * Parses `git status --porcelain=v2 --branch -z`. Paths stay as Git prints them: relative to the
 * repository top folder, with forward slashes.
 */
export function parseStatusV2(out: string): GitStatus {
  const status: GitStatus = { branch: null, detached: false, upstream: null, ahead: 0, behind: 0, changes: [] }
  const parts = out.split('\0')
  let sawAheadBehind = false
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i] as string
    if (!line) continue
    if (line.startsWith('# branch.head ')) {
      const head = line.slice(14)
      if (head === '(detached)') status.detached = true
      else status.branch = head
    } else if (line.startsWith('# branch.upstream ')) {
      status.upstream = line.slice(18)
    } else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line)
      sawAheadBehind = true
      if (m) {
        status.ahead = Number(m[1])
        status.behind = Number(m[2])
      }
    } else if (line.startsWith('1 ')) {
      // 1 XY sub mH mI mW hH hI path
      const f = line.split(' ')
      status.changes.push(change(f[1] as string, f.slice(8).join(' ')))
    } else if (line.startsWith('2 ')) {
      // 2 XY sub mH mI mW hH hI Xscore path \0 origPath
      const f = line.split(' ')
      const c = change(f[1] as string, f.slice(9).join(' '))
      c.kind = 'renamed'
      c.from = parts[++i] ?? ''
      status.changes.push(c)
    } else if (line.startsWith('u ')) {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      const f = line.split(' ')
      status.changes.push({ path: f.slice(10).join(' '), kind: 'conflict', staged: false, unstaged: true })
    } else if (line.startsWith('? ')) {
      status.changes.push({ path: line.slice(2), kind: 'added', staged: false, unstaged: true })
    }
  }
  // An upstream is configured but its remote branch does not exist (yet, or any more): treat as none,
  // so the next push publishes the branch.
  if (status.upstream && !sawAheadBehind) status.upstream = null
  return status
}

function change(xy: string, path: string): FileChange {
  if (CONFLICT_CODES.has(xy)) return { path, kind: 'conflict', staged: false, unstaged: true }
  const [x, y] = [xy[0], xy[1]]
  const kind: FileChange['kind'] = x === 'D' || y === 'D' ? 'deleted' : x === 'A' ? 'added' : 'modified'
  return { path, kind, staged: x !== '.', unstaged: y !== '.' }
}

/** Files Git refuses to overwrite: lines indented with a tab after "would be overwritten by merge:". */
export function parseOverwrittenFiles(stderr: string): string[] {
  const files: string[] = []
  let inList = false
  for (const line of stderr.split(/\r?\n/)) {
    if (/would be (overwritten|removed) by/.test(line)) inList = true
    else if (inList && /^\s+\S/.test(line)) files.push(line.trim())
    else if (inList) inList = false
  }
  return files
}

/** Markers in push errors the workspace turns into texts (core messages come from shared/text there). */
export const PUSH_NO_UPSTREAM = 'reqochet:push-no-upstream'
export const PUSH_OTHER_NAME = 'reqochet:push-other-name'
/** A remote name from .git/config that Git would read as an option (starts with "-"): never put on a command line (1.0.2, SEC-WP3-04). */
export const PUSH_BAD_REMOTE = 'reqochet:push-bad-remote'
const checkRemote = (remote: string, args: string[]): string => {
  if (remote.startsWith('-') || /[\s\0]/.test(remote)) throw new GitError(`${PUSH_BAD_REMOTE}\n${remote}`, args, null, '', '')
  return remote
}

/** The hook names Git runs (githooks(5)); any other file in the hooks folder is never run. */
const GIT_HOOK_NAMES = new Set([
  'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg', 'commit-msg',
  'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-receive', 'update', 'proc-receive',
  'post-receive', 'post-update', 'reference-transaction', 'push-to-checkout', 'pre-auto-gc', 'post-rewrite',
  'sendemail-validate', 'fsmonitor-watchman', 'p4-changelist', 'p4-prepare-changelist', 'p4-post-changelist', 'p4-pre-submit',
  'post-index-change'
])

const HOOK_FILE_LIMIT = 1024 * 1024
const HOOK_TREE_LIMIT = 500
/** A hook file's bytes for the fingerprint — a size limit, and no folder or device read as a file (SEC-105-04). */
async function readHookFile(file: string): Promise<Buffer> {
  try {
    const st = await stat(file)
    if (!st.isFile()) return Buffer.from('?not-a-file')
    if (st.size > HOOK_FILE_LIMIT) return Buffer.from(`?large:${st.size}:${st.mtimeMs}`)
    return await readFile(file)
  } catch {
    return Buffer.from('?')
  }
}
/** Every file under a folder kept in the project (sorted, at most HOOK_TREE_LIMIT; links are not followed). */
async function hookTreeFiles(top: string): Promise<{ files: string[]; truncated: boolean }> {
  const out: string[] = []
  let truncated = false
  const walk = async (dir: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))) {
      if (out.length >= HOOK_TREE_LIMIT) {
        truncated = true
        return
      }
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (e.name !== 'node_modules') await walk(p)
      } else if (e.isFile() || e.isSymbolicLink()) out.push(p)
    }
  }
  await walk(top)
  return { files: out, truncated }
}

export function createSystemGitAdapter(run: CommandRunner = defaultRunner): GitAdapter {
  // 1.0.5 (the owner, X-3): a project's Git hooks run in reqochet only after the user said "Run them" for it — every
  // other Git call reqochet makes points hooks at an empty folder (also before the question was answered, after a
  // restart, and for actions that do not ask, like switching branch); the user's own Git program is not affected
  const hooksOn = new Set<string>()
  // a new empty folder of this run's own (made with owner-only rights): a folder of a fixed name in a shared temp
  // folder could be made first by someone else, with a hook in it (SEC-105-03)
  let noHooksDir: string | null = null
  const hookArgs = (root: string): string[] => {
    if (hooksOn.has(normalize(root))) return []
    // made again when a temp cleaner removed it (SEC-105R-04)
    if (noHooksDir === null || !existsSync(noHooksDir)) noHooksDir = mkdtempSync(join(tmpdir(), 'reqochet-no-hooks-'))
    return ['-c', `core.hooksPath=${noHooksDir}`]
  }
  const git = (root: string, args: string[], timeoutMs = LOCAL_TIMEOUT, extra: Omit<RunOptions, 'timeoutMs'> = {}): Promise<string> =>
    run('git', [...GIT_CONFIG_ARGS, ...hookArgs(root), '-C', root, ...args], { timeoutMs, ...extra })
  // a list in one repository config value, written in one call
  const configList = async (root: string, key: string): Promise<string[]> => {
    try {
      return (await git(root, ['config', '--local', '--get', key])).trim().split(/\s+/).filter(Boolean)
    } catch {
      return [] // not set
    }
  }
  const setConfigList = async (root: string, key: string, names: string[]): Promise<void> => {
    if (names.length === 0) await git(root, ['config', '--local', '--unset-all', key]).catch(() => undefined)
    else await git(root, ['config', '--local', key, names.join(' ')])
  }
  const configValue = async (root: string, key: string): Promise<string | null> => {
    try {
      return (await git(root, ['config', '--get', key])).trim() || null
    } catch {
      return null // not set
    }
  }

  return {
    async activeHooks(root) {
      // where Git looks for hooks (core.hooksPath respected), relative to the work tree unless absolute
      // asked without reqochet's own "hooks off" setting, which would point at the empty folder
      const where = (await run('git', [...GIT_CONFIG_ARGS, '-C', root, 'rev-parse', '--git-path', 'hooks'], { timeoutMs: LOCAL_TIMEOUT })).trim()
      const dir = isAbsolute(where) ? where : join(root, where)
      let names: string[]
      // a network or device path is not read (SEC-105R-03): no hooks found means they stay off in reqochet anyway
      const remote = /^(\\\\|\/\/)/.test(dir)
      try {
        if (remote) throw new Error('not read')
        const entries = await readdir(dir, { withFileTypes: true })
        // active = a file with a name Git runs (examples end in .sample; backups and notes are not hooks)
        names = entries.filter((e) => (e.isFile() || e.isSymbolicLink()) && GIT_HOOK_NAMES.has(e.name)).map((e) => e.name).sort()
      } catch {
        names = [] // no hooks folder
      }
      // hooks kept in the project (husky, lefthook: core.hooksPath=.husky/_): a pull can bring new scripts, and the
      // small wrappers call scripts beside them — so every file under the hooks folder's top folder counts (SEC-105-02)
      const rel = relative(root, dir)
      // the project folder itself counts too (SEC-105R-01)
      const inProject = !rel.startsWith('..') && !isAbsolute(rel) && rel.split(/[\\/]/)[0] !== '.git'
      const tree = names.length === 0 ? { files: [], truncated: false } : inProject ? await hookTreeFiles(join(root, rel.split(/[\\/]/)[0] ?? '')) : { files: names.map((n) => join(dir, n)), truncated: false }
      const files = tree.files
      const hash = createHash('sha1')
      // more files than are looked at: a fingerprint that never matches, so the user is always asked (SEC-105R-02)
      if (tree.truncated) hash.update(randomUUID())
      for (const file of files) {
        hash.update(relative(root, file)).update('\0')
        hash.update(await readHookFile(file)).update('\0')
      }
      return { dir, names, fingerprint: names.length ? hash.digest('hex') : '', inProject }
    },
    setHooksOff(root, off) {
      if (off) hooksOn.delete(normalize(root))
      else hooksOn.add(normalize(root))
    },
    async getGitInfo(): Promise<GitInfo> {
      try {
        const out = await run('git', ['--version'])
        const version = parseGitVersion(out)
        if (!version) {
          return { installed: false, reason: `Unrecognised output from git: ${out.trim()}`, downloadUrl: GIT_DOWNLOAD_URL }
        }
        return { installed: true, version }
      } catch {
        return { installed: false, reason: 'Git was not found on this PC.', downloadUrl: GIT_DOWNLOAD_URL }
      }
    },

    async findRepositoryRoot(path: string): Promise<string | null> {
      try {
        const out = (await run('git', [...GIT_CONFIG_ARGS, '-C', path, 'rev-parse', '--show-toplevel'])).trim()
        // Git prints forward slashes on Windows; normalise to the platform's form.
        return out ? normalize(out) : null
      } catch {
        return null
      }
    },

    async status(root, pathspec) {
      const out = await git(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--', pathspec])
      const st = parseStatusV2(out)
      // an untracked `.tmp` file is a save in progress or the only copy left after a failed rename: not a change to
      // discard, switch away or commit (review 1.0.2, CR102-03 — Discard deleted it)
      return { ...st, changes: st.changes.filter((c) => !(c.kind === 'added' && c.path.endsWith('.tmp') && !c.staged)) }
    },

    async remotes(root) {
      return (await git(root, ['remote'])).split(/\r?\n/).map((r) => r.trim()).filter(Boolean)
    },

    async identity(root) {
      return { name: await configValue(root, 'user.name'), email: await configValue(root, 'user.email') }
    },

    async commit(root, pathspec, message) {
      // Stage everything under the path (new, changed, deleted files), then commit ONLY that path:
      // other files the user may have staged for their own commits stay untouched.
      // thousands of files (a first commit, an import) with a virus scanner: the bulk limit, not 30 s
      await git(root, ['add', '--all', '--', pathspec], BULK_TIMEOUT)
      // a `.tmp` file is a save in progress or the copy kept after a failed rename: never committed (1.0.2, A-07); taken
      // out again by name (paths are literal here, so an exclude pattern cannot be used)
      const added = (await git(root, ['diff', '--cached', '--name-only', '-z', '--diff-filter=A', '--', pathspec])).split('\0').filter((f) => f.endsWith('.tmp'))
      if (added.length > 0) await git(root, ['reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], BULK_TIMEOUT, { input: nulList(added) })
      await withMessageFile(message, (file) => git(root, ['commit', '--quiet', '-F', file, '--only', '--', pathspec], BULK_TIMEOUT))
      return (await git(root, ['rev-parse', 'HEAD'])).trim()
    },

    async commitStaged(root, pathspec, message) {
      // A temporary copy of the index holds only what is staged under the path: entries outside it go back to HEAD
      // there (so the user's own staged files elsewhere are neither committed nor touched), and the commit is made
      // from that copy. Afterwards the real index matches the new commit for the committed paths. (1.0.6)
      const [gitDir = '', prefix = ''] = (await git(root, ['rev-parse', '--absolute-git-dir', '--show-prefix'])).split('\n').map((l) => l.trim())
      // the pathspecs below are relative to `root`: a root inside a bigger repository would let files staged outside it
      // into the commit (SEC-106-01) — reqochet opens only a repository's top folder, so refuse anything else
      if (prefix !== '') throw new GitError('not the repository top folder', ['commit'], 1, '', '')
      const tmp = join(await mkdtemp(join(tmpdir(), 'reqochet-index-')), 'index')
      try {
        const real = join(gitDir, 'index')
        if (existsSync(real)) await writeFile(tmp, await readFile(real))
        const env = { GIT_INDEX_FILE: tmp }
        const hasHead = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(
          () => true,
          () => false
        )
        if (pathspec !== '.') {
          // pathspec magic is off for every other call (GIT_LITERAL_PATHSPECS): on here, with the folder itself literal
          const outside = [':(literal).', `:(exclude,literal)${pathspec}`]
          const magic = { ...env, GIT_LITERAL_PATHSPECS: '0' }
          if (hasHead) await git(root, ['reset', '-q', 'HEAD', '--', ...outside], BULK_TIMEOUT, { env: magic })
          // first commit: --force, or Git refuses a file staged and changed again ("AM") — only the copy is touched (CR106-02)
          else await git(root, ['rm', '-r', '-q', '--cached', '--force', '--ignore-unmatch', '--', ...outside], BULK_TIMEOUT, { env: magic })
        }
        // a `.tmp` file (a save in progress) is never committed (1.0.2, A-07); in the real index it stays staged (QA-02)
        const tmpFiles = (await git(root, ['diff', '--cached', '--name-only', '-z', '--diff-filter=A', '--', pathspec], LOCAL_TIMEOUT, { env })).split('\0').filter((f) => f.endsWith('.tmp'))
        if (tmpFiles.length > 0) await git(root, ['rm', '-q', '--cached', '--pathspec-from-file=-', '--pathspec-file-nul'], BULK_TIMEOUT, { env, input: nulList(tmpFiles) })
        await withMessageFile(message, (file) => git(root, ['commit', '--quiet', '-F', file], BULK_TIMEOUT, { env }))
        // the real index needs no change: its staged entries are exactly what was committed (CR106-10: no reset, so
        // files another program staged meanwhile, and staged .tmp files, stay staged)
        return (await git(root, ['rev-parse', 'HEAD'])).trim()
      } finally {
        await rm(dirname(tmp), { recursive: true, force: true })
      }
    },

    async stage(root, paths) {
      if (paths.length === 0) return
      await git(root, ['add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'], BULK_TIMEOUT, { input: nulList(paths) })
    },

    async restoreWorktree(root, paths) {
      if (paths.length === 0) return
      await git(root, ['restore', '--worktree', '--pathspec-from-file=-', '--pathspec-file-nul'], BULK_TIMEOUT, { input: nulList(paths) })
    },

    async trackedFiles(root, path) {
      return (await git(root, ['ls-files', '-z', '--', path])).split('\0').filter(Boolean)
    },

    async unstage(root, paths) {
      // works before the first commit too (no HEAD to reset to); 1.0.5 (A3): the paths through standard input, two Git
      // starts in all (was two per chunk of paths)
      if (paths.length === 0) return
      const input = paths.join('\0')
      await git(root, ['rm', '-r', '--cached', '--quiet', '--ignore-unmatch', '--pathspec-from-file=-', '--pathspec-file-nul'], BULK_TIMEOUT, { input }).catch(() => undefined)
      await git(root, ['reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], BULK_TIMEOUT, { input }).catch(() => undefined)
    },

    async move(root, sources, destination) {
      // `git mv` renames on disk and in Git's index in one step, without reading the files again (fast for 10,000)
      if (sources.length === 1) await git(root, ['mv', '--', sources[0] as string, destination], BULK_TIMEOUT)
      else for (const part of chunks(sources, 100)) await git(root, ['mv', '--', ...part, `${destination}/`], BULK_TIMEOUT)
    },

    async commitFiles(root, paths, message, alreadyStaged = false) {
      // the path list goes through standard input: no command-line limit, and a long time limit for many files
      // (after `git mv` the index already holds the change; adding the old, now empty path would fail)
      if (!alreadyStaged) await git(root, ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], BULK_TIMEOUT, { input: nulList(paths) })
      await withMessageFile(message, (file) => git(root, ['commit', '--quiet', '-F', file, '--only', '--pathspec-from-file=-', '--pathspec-file-nul'], BULK_TIMEOUT, { input: nulList(paths) }))
      return (await git(root, ['rev-parse', 'HEAD'])).trim()
    },

    async fetch(root) {
      await git(root, ['fetch', '--quiet', '--prune'], NETWORK_TIMEOUT)
    },

    async checkMerge(root, upstream, ours): Promise<MergeCheck> {
      // Computes the merge in memory (Git ≥ 2.38); nothing in the working folder changes.
      try {
        const out = await git(root, ['merge-tree', '--write-tree', '--name-only', '--no-messages', ours ?? 'HEAD', upstream])
        return { clean: true, conflicts: [], tree: out.trim().split(/\r?\n/)[0] ?? '' }
      } catch (e) {
        if (e instanceof GitError && e.code === 1) {
          // stdout: tree id (with conflict markers in the clashing files), then the conflicted paths, one per line
          const lines = e.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
          return { clean: false, conflicts: [...new Set(lines.slice(1))], tree: lines[0] ?? '' }
        }
        throw e
      }
    },

    async merge(root, upstream, fastForwardOnly, reflogAction) {
      await git(root, fastForwardOnly ? ['merge', '--ff-only', '--quiet', upstream] : ['merge', '--no-edit', '--quiet', upstream], BULK_TIMEOUT, reflogAction ? { env: { GIT_REFLOG_ACTION: reflogAction } } : {})
    },

    async mergeBase(root, a, b) {
      try {
        return (await git(root, ['merge-base', a, b])).trim() || null
      } catch {
        return null // no common history
      }
    },

    async isAncestor(root, a, b) {
      try {
        await git(root, ['merge-base', '--is-ancestor', a, b])
        return true
      } catch (e) {
        if (e instanceof GitError && e.code === 1) return false
        throw e
      }
    },

    async commitTree(root, tree, files, parents, message) {
      // A temporary index (never the user's): Git's merged tree, then the decided files on top. The working
      // folder and the user's staged files are not touched; the caller fast-forwards to the new commit.
      const dir = await mkdtemp(join(tmpdir(), 'reqman-merge-'))
      const env = { GIT_INDEX_FILE: join(dir, 'index') }
      try {
        await git(root, ['read-tree', tree], LOCAL_TIMEOUT, { env })
        // 1.0.5 (deep search A3): all decided files in two Git starts, however many — the contents are written to the
        // temporary folder and stored with one `hash-object --stdin-paths`, then one `update-index --index-info`
        // takes every new entry and every removal (it was two starts per file)
        const written = files.filter((f): f is { path: string; content: string } => f.content !== null)
        const temp = await Promise.all(
          written.map(async (f, k) => {
            const file = join(dir, `blob-${k}`)
            await writeFile(file, f.content, 'utf8')
            return file
          })
        )
        const blobs = written.length ? (await git(root, ['hash-object', '-w', '--stdin-paths'], BULK_TIMEOUT, { input: temp.join('\n') + '\n' })).trim().split(/\r?\n/) : []
        if (blobs.length !== written.length) throw new Error('git hash-object returned a different number of objects')
        const lines = [
          ...files.filter((f) => f.content === null).map((f) => `0 ${'0'.repeat(40)}\t${f.path}`),
          ...written.map((f, k) => `100644 ${blobs[k]}\t${f.path}`)
        ]
        if (lines.length) await git(root, ['update-index', '--index-info'], BULK_TIMEOUT, { env, input: lines.join('\n') + '\n' })
        const finalTree = (await git(root, ['write-tree'], LOCAL_TIMEOUT, { env })).trim()
        return (await withMessageFile(message, (file) => git(root, ['commit-tree', finalTree, ...parents.flatMap((p) => ['-p', p]), '-F', file]))).trim()
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },

    async restoreFrom(root, ref, paths) {
      // 1.0.5 (deep search A3): every path through standard input, one Git start (was one per 200 paths)
      if (paths.length === 0) return
      await git(root, ['restore', `--source=${ref}`, '--worktree', '--pathspec-from-file=-', '--pathspec-file-nul'], BULK_TIMEOUT, { input: paths.join('\0') })
    },

    async treeOf(root, ref) {
      try {
        return (await git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{tree}`])).trim() || null
      } catch {
        return null
      }
    },

    async deleteBranch(root, name, force) {
      await git(root, ['branch', force ? '-D' : '-d', name])
    },

    async checkBranchName(root, name) {
      try {
        await git(root, ['check-ref-format', '--branch', name])
        return true
      } catch {
        return false
      }
    },

    async switchBranch(root, name, create) {
      // `git switch` carries uncommitted changes along when they do not clash, and refuses otherwise (nothing lost)
      if (create) await git(root, ['switch', '--quiet', '-c', name, create.startPoint, ...(create.track ? ['--track'] : ['--no-track'])], BULK_TIMEOUT)
      else await git(root, ['switch', '--quiet', name], BULK_TIMEOUT)
    },

    async init(root) {
      await git(root, ['init', '--quiet', '-b', 'main'])
    },

    async addRemote(root, name, url) {
      await git(root, ['remote', 'add', name, url])
    },

    async push(root, setUpstream) {
      if (setUpstream) {
        await git(root, ['push', '--quiet', '-u', checkRemote(setUpstream.remote, ['push']), `HEAD:refs/heads/${setUpstream.branch}`], NETWORK_TIMEOUT)
        return setUpstream.remote
      }
      // name exactly what is sent — this branch to its upstream branch, never with "+" — so the user's Git settings
      // (push.default=matching, a "+" push rule) can never push other branches or force a push
      // one Git call for the branch, its upstream and where Git would push it (each call costs time on Windows)
      const rows = await git(root, ['for-each-ref', '--format=%(HEAD)%00%(refname:short)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(push:remotename)', 'refs/heads/'])
      const current = rows.split('\n').find((r) => r.startsWith('*\u0000'))?.split('\u0000') ?? []
      const [, branch = '', upstreamRemote = '', merge = '', pushRemote = ''] = current
      if (!branch) throw new GitError(PUSH_NO_UPSTREAM, ['push'], null, '', '')
      const remote = pushRemote || upstreamRemote
      if (!remote) throw new GitError(PUSH_NO_UPSTREAM, ['push'], null, '', '')
      // the branch goes to the branch of the same name; an upstream of another name (git switch -c fix origin/main)
      // is refused like plain `git push` does, so "fix" never lands on the shared main
      if (remote === upstreamRemote && merge && merge !== `refs/heads/${branch}`) {
        throw new GitError(`${PUSH_OTHER_NAME}\n${branch}\n${merge.replace(/^refs\/heads\//, '')}`, ['push'], null, '', '')
      }
      await git(root, ['push', '--quiet', checkRemote(remote, ['push']), `HEAD:refs/heads/${branch}`], NETWORK_TIMEOUT)
      // where the branch went: baselines follow it (a fork setup pushes elsewhere than it pulls from — 1.0.2, B-06)
      return remote
    },

    async pushRemote(root) {
      const out = await git(root, ['for-each-ref', '--format=%(HEAD)%00%(push:remotename)%00%(upstream:remotename)', 'refs/heads/'])
      const [, push = '', upstream = ''] = out.split('\n').find((r) => r.startsWith('*\u0000'))?.split('\u0000') ?? []
      return push || upstream || null
    },

    async log(root, path, limit = 200): Promise<CommitInfo[]> {
      // \x1e separates commits, \x1f separates fields; --name-only adds the file's path in that commit
      // (it changes when the file was renamed; --follow tracks it).
      const out = await git(root, ['log', '--follow', `-n${limit}`, '--name-only', '--format=%x1e%H%x1f%an%x1f%ae%x1f%aI%x1f%s', '--', path])
      return out
        .split('\x1e')
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((chunk) => {
          const [head, ...files] = chunk.split(/\r?\n/)
          const [hash, author, email, date, ...subject] = (head ?? '').split('\x1f')
          return { hash: hash ?? '', author: author ?? '', email: email ?? '', date: date ?? '', message: subject.join('\x1f'), path: files.find((f) => f.trim())?.trim() ?? path }
        })
    },

    async commitInfo(root, ref) {
      try {
        const out = (await git(root, ['log', '-1', '--format=%H%x1f%an%x1f%ae%x1f%aI%x1f%s', ref, '--'])).trim()
        const [hash, author, email, date, ...subject] = out.split('\x1f')
        return hash ? { hash, author: author ?? '', email: email ?? '', date: date ?? '', message: subject.join('\x1f'), path: '' } : null
      } catch {
        return null
      }
    },

    // ---- baselines: annotated tags refs/tags/baseline/<name>; history list ----
    async baselines(root) {
      // six NUL-ended fields per tag: a tag message cannot contain NUL, so a crafted note cannot add entries
      const out = await git(root, ['for-each-ref', '--sort=-creatordate', '--format=%(refname:strip=3)%00%(*objectname)%00%(objectname)%00%(taggername)%00%(creatordate:iso-strict)%00%(contents)%00', 'refs/tags/baseline/'])
      const f = out.split('\0')
      const list: { name: string; commit: string; by: string; date: string; note: string }[] = []
      for (let i = 0; i + 5 < f.length; i += 6) {
        const name = (f[i] ?? '').replace(/^\r?\n/, '')
        if (!name) continue
        list.push({ name, commit: f[i + 1] || f[i + 2] || '', by: f[i + 3] ?? '', date: f[i + 4] ?? '', note: (f[i + 5] ?? '').trim() })
      }
      return list
    },
    async checkBaselineName(root, name) {
      try {
        await git(root, ['check-ref-format', `refs/tags/baseline/${name}`])
        return true
      } catch {
        return false
      }
    },
    async createBaseline(root, name, commit, note) {
      await withMessageFile(note || name, (file) => git(root, ['tag', '-a', '-F', file, `baseline/${name}`, commit]))
    },
    async pushBaselines(root, remote, names) {
      // 1.0.5 (deep search A3): one push with every baseline (was one push per name). Git pushes each one on its own
      // (not all-or-nothing), so a name a colleague already pushed does not block the others; `--porcelain` says per
      // name what happened
      const refused: string[] = []
      checkRemote(remote, ['push'])
      if (names.length === 0) return refused
      const refspecs = names.map((n) => `refs/tags/baseline/${n}:refs/tags/baseline/${n}`)
      let out: string
      let failure: unknown = null
      try {
        out = await git(root, ['push', '--porcelain', remote, ...refspecs], NETWORK_TIMEOUT)
      } catch (e) {
        if (!(e instanceof GitError)) throw e
        out = e.stdout
        failure = e
      }
      const other: string[] = []
      for (const n of names) {
        const line = out.split(/\r?\n/).find((l) => l.startsWith('!') && l.includes(`refs/tags/baseline/${n}:`))
        if (!line) continue
        // only "the remote has this name already" means "name taken"; a hook or a protected-tags rule that refuses is
        // a different problem, reported as such (1.0.2, A-25)
        if (/already exists/i.test(line)) refused.push(n)
        else other.push(line)
      }
      // a push that broke off (connection lost) leaves names Git never reported on: those did not reach the remote (CR105-09)
      const unreported = names.some((n) => !out.includes(`refs/tags/baseline/${n}:`))
      if (other.length > 0 || (failure && (refused.length === 0 || unreported))) throw failure ?? new Error(other.join('\n'))
      return refused
    },
    // one config value with the names separated by spaces (a baseline name has none): written in one call
    async pendingBaselines(root) {
      return configList(root, 'reqochet.baselinesToPush')
    },
    async setPendingBaselines(root, names) {
      await setConfigList(root, 'reqochet.baselinesToPush', names)
    },
    async refusedBaselines(root) {
      return configList(root, 'reqochet.baselinesRefused')
    },
    async setRefusedBaselines(root, names) {
      await setConfigList(root, 'reqochet.baselinesRefused', names)
    },

    async history(root, pathspec, opts) {
      const args = ['log', `-n${opts.limit + 1}`, `--skip=${opts.skip}`, '--format=%x1e%H%x1f%an%x1f%ae%x1f%aI%x1f%s']
      const search = opts.search?.trim()
      // a commit ID (or its start) finds that commit; other words are searched in the commit messages
      if (!(await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, () => false))) return { commits: [], more: false }
      if (search && /^[0-9a-f]{4,40}$/i.test(search)) {
        const hash = await git(root, ['rev-parse', '--verify', '--quiet', `${search}^{commit}`]).then((h) => h.trim(), () => '')
        // only commits of the current branch: not one taken back with "Undo commit" or on another branch
        const onBranch = hash ? await git(root, ['merge-base', '--is-ancestor', hash, 'HEAD']).then(() => true, () => false) : false
        if (onBranch) {
          // exactly that commit, also when it did not touch the requirements folder
          const one = await git(root, ['log', '-n1', '--format=%H%x1f%an%x1f%ae%x1f%aI%x1f%s', hash])
          const [h, author, email, date, ...subject] = one.trim().split('\x1f')
          return { commits: opts.skip > 0 ? [] : [{ hash: h ?? '', author: author ?? '', email: email ?? '', date: date ?? '', message: subject.join('\x1f'), path: pathspec }], more: false }
        }
        args.push('--regexp-ignore-case', '--fixed-strings', `--grep=${search}`)
      } else if (search) args.push('--regexp-ignore-case', '--fixed-strings', `--grep=${search}`)
      args.push('--', pathspec)
      const list = (await git(root, args))
        .split('\x1e')
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) => {
          const [hash, author, email, date, ...subject] = c.split('\x1f')
          return { hash: hash ?? '', author: author ?? '', email: email ?? '', date: date ?? '', message: subject.join('\x1f'), path: pathspec }
        })
      return { commits: list.slice(0, opts.limit), more: list.length > opts.limit }
    },
    async createBranchAt(root, name, commit) {
      await git(root, ['branch', '--', name, commit])
    },

    async commits(root, pathspec, limit = 100): Promise<CommitInfo[]> {
      const out = await git(root, ['log', `-n${limit}`, '--format=%x1e%H%x1f%an%x1f%ae%x1f%aI%x1f%s', '--', pathspec])
      return out
        .split('\x1e')
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) => {
          const [hash, author, email, date, ...subject] = c.split('\x1f')
          return { hash: hash ?? '', author: author ?? '', email: email ?? '', date: date ?? '', message: subject.join('\x1f'), path: pathspec }
        })
    },

    async reflog(root, limit = 300): Promise<ReflogEntry[]> {
      try {
        // %gd with --date gives "HEAD@{<when HEAD moved>}" — the time of the pull, not of the commit
        const out = await git(root, ['reflog', 'show', `-n${limit}`, '--date=iso-strict', '--format=%H%x1f%gs%x1f%gd', 'HEAD'])
        return out
          .split(/\r?\n/)
          .filter(Boolean)
          .map((l) => {
            const [hash, subject, selector] = l.split('\x1f')
            return { hash: hash ?? '', subject: subject ?? '', date: /\{(.*)\}/.exec(selector ?? '')?.[1] ?? '' }
          })
      } catch {
        return [] // no commits yet
      }
    },

    async refs(root): Promise<GitRef[]> {
      const out = await git(root, ['for-each-ref', '--format=%(refname)%1f%(objectname)%1f%(*objectname)', 'refs/heads', 'refs/remotes', 'refs/tags'])
      return out
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => {
          const [ref, oid, peeled] = l.split('\x1f')
          const name = (ref ?? '').replace(/^refs\/(heads|remotes|tags)\//, '')
          const kind: GitRef['kind'] = ref?.startsWith('refs/heads/') ? 'branch' : ref?.startsWith('refs/tags/') ? 'tag' : 'remote'
          return { name, kind, hash: peeled || oid || '' }
        })
        .filter((r) => !r.name.endsWith('/HEAD'))
    },

    async resolve(root, ref) {
      try {
        return (await git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim() || null
      } catch {
        return null
      }
    },

    async diffNameStatus(root, from, to, pathspec): Promise<NameStatus[]> {
      // --raw gives both blob IDs; to = null compares with the working folder (new side = 000… → read the file)
      const args = ['diff', '--raw', '-z', '-M', '--no-color', '--abbrev=40', from, ...(to ? [to] : []), '--', pathspec]
      const parts = (await git(root, args, NETWORK_TIMEOUT)).split('\0')
      const out: NameStatus[] = []
      const zero = /^0+$/
      for (let i = 0; i < parts.length; i++) {
        const meta = parts[i]
        if (!meta?.startsWith(':')) continue
        // :100644 100644 <old> <new> M
        const [, , oldOid, newOid, code] = meta.slice(1).split(' ')
        const status = (code ?? 'M')[0] as string
        const blob = (o: string | undefined): string | null => (o && !zero.test(o) ? o : null)
        if (status === 'R' || status === 'C') {
          out.push({ status: status === 'R' ? 'R' : 'A', from: parts[i + 1] ?? '', path: parts[i + 2] ?? '', oldOid: status === 'R' ? blob(oldOid) : null, newOid: blob(newOid) })
          i += 2
        } else {
          out.push({ status: (status === 'T' ? 'M' : status) as NameStatus['status'], path: parts[i + 1] ?? '', oldOid: blob(oldOid), newOid: blob(newOid) })
          i += 1
        }
      }
      if (!to) {
        const untracked = (await git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', pathspec])).split('\0').filter(Boolean)
        // untracked `.tmp` files are left out, as in status (review 1.0.2, CR102-15)
        for (const p of untracked) if (!p.endsWith('.tmp')) out.push({ status: 'A', path: p, oldOid: null, newOid: null })
      }
      return out
    },

    readBlobs: (root, oids) => readBlobs(root, oids),


    async show(root, ref, path) {
      try {
        return await git(root, ['show', `${ref}:${path}`])
      } catch (e) {
        if (e instanceof GitError) return null // the file did not exist in that commit
        throw e
      }
    },

    async refExists(root, ref) {
      try {
        await git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
        return true
      } catch {
        return false
      }
    },

    async head(root) {
      try {
        return (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).trim() || null
      } catch {
        return null
      }
    },

    async changedFiles(root, from, to, pathspec) {
      return (await git(root, ['diff', '--name-only', '-z', from, to, '--', pathspec])).split('\0').filter(Boolean)
    },

    async undoLastCommit(root) {
      await git(root, ['reset', '--soft', '--quiet', 'HEAD~1'], BULK_TIMEOUT)
    },

    async headSummary(root) {
      try {
        // first line: the last commit's parents (two = a joining commit made by a pull), then its message
        const [parents = '', message = ''] = (await git(root, ['log', '-1', '--format=%P%n%s'])).split(/\r?\n/)
        const count = parents.trim() ? parents.trim().split(/\s+/).length : 0
        return { hasParent: count >= 1, isMerge: count >= 2, lastMessage: message.trim() || null }
      } catch {
        return { hasParent: false, isMerge: false, lastMessage: null } // no commits yet
      }
    },

    async blobIds(root, ref, paths) {
      const out = new Map<string, string>()
      // a few hundred paths per call keeps the command line short enough for Windows
      for (let i = 0; i < paths.length; i += 200) {
        let text: string
        try {
          text = await git(root, ['ls-tree', '-z', ref, '--', ...paths.slice(i, i + 200)])
        } catch {
          continue // no such commit (e.g. before the first commit)
        }
        for (const entry of text.split('\0')) {
          // <mode> blob <oid>\t<path>
          const m = /^\d+ blob ([0-9a-f]+)\t(.*)$/s.exec(entry)
          if (m) out.set(m[2] as string, m[1] as string)
        }
      }
      return out
    },

    async treeBlobs(root, ref, dir) {
      const out = new Map<string, string>()
      const text = await git(root, ['ls-tree', '-r', '-z', ref, '--', dir]).catch(() => '')
      for (const entry of text.split('\0')) {
        const m = /^\d+ blob ([0-9a-f]+)\t(.*)$/s.exec(entry)
        if (m) out.set(m[2] as string, m[1] as string)
      }
      return out
    },

    async lastCommitMessage(root) {
      try {
        return (await git(root, ['log', '-1', '--format=%s'])).trim() || null
      } catch {
        return null
      }
    },

    async abortMerge(root) {
      await git(root, ['merge', '--abort'])
    },

    async setIdentity(root, name, email) {
      // Always this repository (0.15). The global settings are written only when they are empty: an existing global
      // name/address (e.g. for company repositories) is never changed, and new clones still know the user.
      await git(root, ['config', '--local', 'user.name', name])
      await git(root, ['config', '--local', 'user.email', email])
      const globalSet = async (key: string): Promise<boolean> => {
        try {
          return (await git(root, ['config', '--global', '--get', key])).trim() !== ''
        } catch {
          return false
        }
      }
      if (!(await globalSet('user.name')) && !(await globalSet('user.email'))) {
        await git(root, ['config', '--global', 'user.name', name])
        await git(root, ['config', '--global', 'user.email', email])
      }
    },

    async discard(root, paths) {
      if (paths.length === 0) return
      // Files Git knows go back to the last commit; new (untracked) files are deleted.
      // in parts: "Discard all" of 10,000 files was one command line too long for Windows (spawn ENAMETOOLONG)
      const tracked = new Set<string>()
      for (const part of chunks(paths)) for (const p of (await git(root, ['ls-files', '-z', '--', ...part], BULK_TIMEOUT)).split('\0')) if (p) tracked.add(p)
      const inHead = new Set<string>()
      if (tracked.size > 0) {
        // "no commit yet" only when HEAD really does not exist; any other failure stops here — treating it as "no
        // commit" would delete committed files from disk
        const hasHead = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(
          () => true,
          () => false
        )
        if (hasHead) for (const part of chunks(paths)) for (const p of (await git(root, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', ...part], BULK_TIMEOUT)).split('\0')) if (p) inHead.add(p)
      }
      const restore = paths.filter((p) => inHead.has(p))
      const remove = paths.filter((p) => !inHead.has(p))
      for (const part of chunks(restore)) await git(root, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...part], BULK_TIMEOUT)
      const stagedNew = remove.filter((p) => tracked.has(p))
      for (const part of chunks(stagedNew)) await git(root, ['rm', '--cached', '--quiet', '--', ...part], BULK_TIMEOUT)
      for (const p of remove) await removeFile(join(root, p)) // retried while Windows holds the file (1.0.2, A-13)
      // a folder the discard left empty goes too (a discarded new document stayed in the list)
      // deepest folders first, one level at a time, so a parent is tried only after all its emptied children went;
      // rmdir alone: it refuses a folder that still holds anything, so no listing is needed (listing the parent after
      // every removal made 10,000 folders take 34 s — PERF-01)
      const depth = (d: string): number => d.split(/[\\/]/).length
      let level = new Set(remove.map((p) => dirname(p)).filter((d) => d && d !== '.' && d !== '/'))
      while (level.size > 0) {
        const deepest = Math.max(...[...level].map(depth))
        const next = new Set<string>()
        for (const d of level) {
          if (depth(d) < deepest) {
            next.add(d)
            continue
          }
          if (await rmdir(join(root, d)).then(() => true, () => false)) {
            const up = dirname(d)
            if (up && up !== '.' && up !== '/') next.add(up)
          }
        }
        level = next
      }
    }
  }
}
