// COMPOSITION ROOT — the single place where modules are created and connected.
// To swap a module for another implementation, change its line here; nothing else needs to know.
import { createWorkerRunner, type WorkerRunner } from './formatWorker'
import { dirname, join } from 'node:path'
import { createSystemGitAdapter, gitTimeSoFar, type GitAdapter } from '../modules/git-adapter'
import { createSqliteIndexCache } from '../modules/index-cache'
import { createFileLogger, type Logger } from '../modules/logger'
import { createFileRepositoryStore, type RepositoryStore } from '../modules/repository-store'
import { createFileThemeService, type ThemeService } from '../modules/theme'
import { createGithubUpdater, type UpdateService } from '../modules/updater'
import { cacheFileName, createWorkspace, type WorkspaceService } from '../modules/workspace'
import { runReleaseSelfTest } from '../modules/self-test'
import type { ReleaseSelfTestResult } from '../shared/api'

export interface Services {
  git: GitAdapter
  theme: ThemeService
  log: Logger
  updater: UpdateService
  repositories: RepositoryStore
  workspace: WorkspaceService
  /** 1.0.5: export jobs in a worker thread (the window never freezes; Cancel stops them). */
  exports: WorkerRunner
  /** The in-app release self-test on a practice repository (Diagnostics). */
  releaseSelfTest(): Promise<ReleaseSelfTestResult>
}

export interface Paths {
  /** Folder with shipped configuration (theme.json, default-schema.yaml). */
  configDir: string
  /** Folder with static assets such as the logo. */
  resourceDir: string
  /** Folder for the log file (per user). */
  logDir: string
  /** Per-user folder for the user's own settings such as theme.json (%APPDATA%\\reqochet). Survives updates. */
  userDir: string
  /** True for an installed build; enables self-updating. */
  packaged: boolean
  /** 1.0.5: the built export worker (out/main/exportWorker.js); missing → exports run in the main thread. */
  exportWorkerFile?: string
}

/** `notify`: shows a message in the open windows (1.0.3: a flush at the end of an action failed). */
export function createServices(paths: Paths, version = '0.0.0', notify?: (message: string) => void): Services {
  const log = createFileLogger(paths.logDir)
  const git = createSystemGitAdapter()
  // New requirements folders start from the shipped default schema.
  const repositories = createFileRepositoryStore(join(paths.configDir, 'default-schema.yaml'))
  const exports = createWorkerRunner(paths.exportWorkerFile ?? '', log)
  return {
    log,
    exports,
    git,
    repositories,
    theme: createFileThemeService(paths.configDir, paths.resourceDir, paths.userDir),
    // Self-updating is supported for the installed Windows app (per-user NSIS installer).
    updater: createGithubUpdater({
      enabled: paths.packaged && process.platform === 'win32',
      log,
      holdFile: join(paths.userDir, 'update-hold.json'),
      ///repository come from the installed app's app-update.yml (written by electron-builder), not from the source
      updateConfigFile: join(dirname(paths.resourceDir), 'app-update.yml')
    }),
    releaseSelfTest: () =>
      runReleaseSelfTest({
        version,
        gitTime: gitTimeSoFar,
        gitVersion: async () => {
          const g = await git.getGitInfo()
          return g.installed ? g.version : null
        },
        // a separate workspace with its own (temporary) settings and index folder
        createWorkspace: (userDir) =>
          createWorkspace({
            store: repositories,
            git,
            openIndex: (root) => createSqliteIndexCache(join(userDir, 'cache', cacheFileName(root))),
            // CR103-12: an old version's index is opened beside the current one — SQLite's defaults, no extra memory
            openIndexAt: (file) => createSqliteIndexCache(file, { pageCache: false }),
            userDir,
            log: { info: () => {}, warn: (m) => log.warn(`Self-test: ${m}`), error: (m, e) => log.error(`Self-test: ${m}`, e) }
          })
      }),
    workspace: createWorkspace({
      store: repositories,
      git,
      // One index file per repository, outside the repository: %APPDATA%\reqochet\cache\<hash>.sqlite
      openIndex: (root) => createSqliteIndexCache(join(paths.userDir, 'cache', cacheFileName(root))),
      // an old version's temporary index: in cache\versions\, emptied at start
      // CR103-12: an old version's index is opened beside the current one — SQLite's defaults, no extra memory
      openIndexAt: (file) => createSqliteIndexCache(file, { pageCache: false }),
      userDir: paths.userDir,
      log,
      notify,
      formats: exports
    })
  }
}
