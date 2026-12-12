import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { app, net } from 'electron'
import { autoUpdater } from 'electron-updater'
import { parse as parseYaml } from 'yaml'
import type { UpdateStatus } from '../../shared/api'
import type { UpdateService } from './index'
import { checkInstaller, isOwnReleaseUrl, isPrivateDevFeed, shortError, listedSize, MAX_CHECKSUMS_BYTES, MAX_INSTALLER_BYTES, readCapped, releaseTagOf, newerRelease, parseReleases, revertTargets, type ReleaseInfo } from './versions'
import { T } from '../../shared/text'

interface Deps {
  /** Only an installed build can update itself; in development the updater is inert. */
  enabled: boolean
  log: { info(m: string): void; warn(m: string): void; error(m: string, e?: unknown): void }
  /** Where "updates paused at version X" is remembered (survives reinstalling; 0.14.1). */
  holdFile: string
  /** The installed app's app-update.yml (provider github, repo) — the release feed to list versions from. */
  updateConfigFile: string
}

const SIX_HOURS = 6 * 60 * 60 * 1000


export function createGithubUpdater({ enabled, log, holdFile, updateConfigFile }: Deps): UpdateService {
  // Going back to an earlier version (0.14.1) writes a hold file first, so the installed older version does not update
  // itself straight back. A hold for another version than the running one is stale (the user installed by hand): drop it.
  const readHold = (): string | null => {
    try {
      const v = (JSON.parse(readFileSync(holdFile, 'utf8')) as { version?: unknown }).version
      return typeof v === 'string' ? v : null
    } catch {
      return null
    }
  }
  let held = readHold()
  if (held && held !== app.getVersion()) {
    rmSync(holdFile, { force: true })
    held = null
  }

  let status: UpdateStatus = !enabled ? { state: 'disabled', reason: 'only the installed Windows app updates itself' } : held ? { state: 'held', version: held } : { state: 'idle' }
  let notify: (s: UpdateStatus) => void = () => {}
  const set = (s: UpdateStatus): void => {
    status = s
    notify(s)
  }

  if (enabled) {
    // Release feed: GitHub Releases configured in electron-builder.yml ("publish").
    // 1.1.1 (the owner, 12 Dec 2026): check by itself, but download and install only after the user says yes — a release
    // pushed from a stolen GitHub account must never reach anyone without their click. Quitting never installs.
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.logger = { info: (m) => log.info(`Updater: ${shortError(m)}`), warn: (m) => log.warn(`Updater: ${shortError(m)}`), error: (m) => log.error(`Updater: ${shortError(m)}`), debug: () => {} }
    autoUpdater.on('checking-for-update', () => set({ state: 'checking' }))
    autoUpdater.on('update-not-available', () => set({ state: 'up-to-date', checkedAt: new Date().toISOString() }))
    autoUpdater.on('update-available', (info) => set({ state: 'available', version: info.version, notesUrl: notesUrl(info.version) }))
    autoUpdater.on('download-progress', (p) => {
      if (status.state === 'downloading') set({ ...status, percent: Math.round(p.percent) })
    })
    autoUpdater.on('update-downloaded', (info) => {
      // only the version the user chose to download becomes installable (SEC-111-03)
      if (status.state !== 'downloading' || info.version !== status.version) {
        log.warn(`Update ${info.version} downloaded without being the one chosen; not offered for install`)
        return
      }
      set({ state: 'ready', version: info.version })
    })
    autoUpdater.on('error', (e) => {
      // one line (electron-updater's own error lines are cut to one line too: they repeated every header of the answer)
      log.error(`Update check failed: ${shortError(e)}`)
      // the releases feed failed (8 Nov 2026: GitHub answered it with 502 for hours): ask GitHub's API instead, once
      if (!triedApi) {
        triedApi = true
        void viaApi().then(
          (ok) => ok || set({ state: 'error', message: T.coreMsg.updateCheckFailed }),
          (e2) => {
            log.warn(`Update check through the API failed too: ${String(e2)}`)
            set({ state: 'error', message: T.coreMsg.updateCheckFailed })
          }
        )
        return
      }
      // Offline is normal for reqochet; report it gently.
      set({ state: 'error', message: T.coreMsg.updateCheckFailed })
    })
  }

  // The fallback: the newest release from GitHub's API (another service than the releases feed); its update file
  // (latest.yml) is then read straight from that release's downloads.
  let triedApi = false
  let feedChanged = false
  let fallbackRunning = false
  const viaApi = async (): Promise<boolean> => {
    fallbackRunning = true
    try {
      return await viaApiNow()
    } finally {
      fallbackRunning = false
    }
  }
  const viaApiNow = async (): Promise<boolean> => {
    const { owner, repo } = feedConfig()
    const res = await net.fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) throw new Error(T.coreMsg.githubAnswered(res.status))
    const target = newerRelease(parseReleases(await res.json()), app.getVersion())
    if (!target) {
      log.info('Update check through the API: up to date')
      set({ state: 'up-to-date', checkedAt: new Date().toISOString() })
      return true
    }
    log.info(`Update check through the API: ${target.version} — reading its update file from the release`)
    if (!/^\d+\.\d+\.\d+$/.test(target.version)) throw new Error(`unexpected release version ${target.version}`)
    autoUpdater.setFeedURL({ provider: 'generic', url: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/download/v${target.version}` })
    feedChanged = true
    await autoUpdater.checkForUpdates()
    return true
  }
  /** The release page of a version (its notes), shown with the Download question. */
  const notesUrl = (version: string): string => {
    try {
      const { owner, repo } = feedConfig()
      return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/tag/v${encodeURIComponent(version)}`
    } catch {
      return ''
    }
  }
  const feedConfig = (): { owner: string; repo: string } => {
    const feed = parseYaml(readFileSync(updateConfigFile, 'utf8')) as { owner?: unknown; repo?: unknown } | null
    if (typeof feed?.owner !== 'string' || typeof feed.repo !== 'string') throw new Error('no GitHub release feed configured')
    return { owner: feed.owner, repo: feed.repo }
  }

  const privateFeed = (): boolean => {
    try {
      return isPrivateDevFeed(feedConfig().repo)
    } catch {
      return false
    }
  }

  const checkNow = async (): Promise<void> => {
    if (!enabled || held || fallbackRunning || privateFeed()) return // the API fallback is still working
    // a download in progress or a downloaded update waiting for Restart is not turned back into an offer (SEC-111-02)
    if (status.state === 'downloading' || status.state === 'ready') return
    // every check starts with the normal releases feed again
    triedApi = false
    if (feedChanged) {
      autoUpdater.setFeedURL({ provider: 'github', ...feedConfig() })
      feedChanged = false
    }
    try {
      await autoUpdater.checkForUpdates()
    } catch {
      /* reported through the 'error' event */
    }
  }

  let releases: ReleaseInfo[] = []
  const listEarlier = async (): Promise<ReleaseInfo[]> => {
    const feed = feedConfig()
    const releasesUrl = `https://api.github.com/repos/${encodeURIComponent(feed.owner)}/${encodeURIComponent(feed.repo)}/releases?per_page=100`
    const res = await net.fetch(releasesUrl, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) throw new Error(T.coreMsg.githubAnswered(res.status))
    releases = parseReleases(await res.json())
    return revertTargets(releases, app.getVersion())
  }

  return {
    start(onStatus) {
      notify = onStatus
      if (!enabled) return
      // the interval runs in any case (CR104-10): checkNow itself skips the private feed
      if (privateFeed()) {
        log.info(`Updates: ${T.coreMsg.devToolUpdates}`)
        set({ state: 'disabled', reason: T.coreMsg.devToolUpdates })
      } else void checkNow()
      setInterval(() => void checkNow(), SIX_HOURS).unref()
    },
    checkNow,
    async download() {
      // only what the user was offered, only after their click
      if (!enabled || status.state !== 'available') return
      const version = status.version
      log.info(`Update ${version}: downloading (the user chose Download)`)
      set({ state: 'downloading', version, percent: 0 })
      try {
        await autoUpdater.downloadUpdate()
      } catch {
        /* reported through the 'error' event */
      }
    },
    installAndRestart() {
      if (status.state === 'ready') autoUpdater.quitAndInstall(true, true)
    },
    current: () => status,
    listEarlier,
    async installEarlier(version, closeWindow) {
      if (!enabled) return { ok: false, message: T.coreMsg.onlyInstalled }
      let dir: string | null = null
      try {
        const target = (releases.length ? revertTargets(releases, app.getVersion()) : await listEarlier()).find((r) => r.version === version)
        if (!target) return { ok: false, message: T.coreMsg.notAVersion(version) }
        // only from this app's own releases, checked against the SHA-512 published with
        // that release before it runs, saved in a new folder with a random name (no predictable file to swap)
        const feed = feedConfig()
        const tag = releaseTagOf(target.installerUrl)
        if (
          !isOwnReleaseUrl(target.installerUrl, feed.owner, feed.repo, target.installerName) ||
          !isOwnReleaseUrl(target.checksumsUrl, feed.owner, feed.repo, 'latest.yml') ||
          !tag ||
          releaseTagOf(target.checksumsUrl) !== tag
        ) {
          log.error(`Going back to ${version} refused: not a download from this app's releases`)
          throw new Error(T.coreMsg.installerNotVerified(version))
        }
        log.info(`Going back to version ${version}: downloading ${target.installerUrl}`)
        const download = async (url: string) => {
          // a time limit, so a stalled download does not keep the window waiting for ever
          const res = await net.fetch(url, { signal: AbortSignal.timeout(10 * 60_000) }).catch((e: unknown) => {
            log.error(`Going back to ${version}: ${url} could not be downloaded`, e)
            return null
          })
          if (!res?.ok) {
            if (res) log.error(`Going back to ${version}: ${url} answered ${res.status}`)
            throw new Error(T.coreMsg.installerNotDownloaded(version))
          }
          return res
        }
        // size limits as well as the time limit (1.0.2, S5): latest.yml first (small), then the installer, never more than
        // the size latest.yml lists for it (or 512 MB when it lists none)
        const sumsBytes = await readCapped(await download(target.checksumsUrl), MAX_CHECKSUMS_BYTES).catch((e: unknown) => {
          log.error(`Going back to ${version}: latest.yml refused`, e)
          throw new Error(T.coreMsg.installerNotVerified(version))
        })
        const sums = new TextDecoder().decode(sumsBytes)
        const size = listedSize(sums, target.installerName)
        const bytes = Buffer.from(
          await readCapped(await download(target.installerUrl), Math.min(size ?? MAX_INSTALLER_BYTES, MAX_INSTALLER_BYTES)).catch((e: unknown) => {
            log.error(`Going back to ${version}: the installer download was refused`, e)
            throw new Error(T.coreMsg.installerNotVerified(version))
          })
        )
        const check = checkInstaller(bytes, sums, target.installerName)
        if (!check.ok) {
          log.error(`Going back to ${version} refused: ${check.reason}`)
          throw new Error(T.coreMsg.installerNotVerified(version))
        }
        log.info(`Going back to ${version}: the installer matches its published SHA-512`)
        if (closeWindow && !(await closeWindow())) {
          log.info(`Going back to ${version} stopped: the user kept editing`)
          return { ok: false, message: '', canceled: true }
        }
        // written only now, right before it runs, into a new folder with a random name (no predictable file to swap)
        dir = mkdtempSync(join(tmpdir(), `${app.getName()}-rollback-`))
        const file = join(dir, target.installerName)
        writeFileSync(file, bytes, { flag: 'wx' })
        // silent install over the current version, then start the app again (electron-builder's NSIS options);
        // updates are paused only once the installer really started
        const child = spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' })
        const started = await new Promise<boolean>((resolve) => {
          child.once('spawn', () => resolve(true))
          child.once('error', (e) => {
            log.error('The installer could not be started', e)
            resolve(false)
          })
        })
        if (!started) {
          throw new Error('the installer could not be started')
        }
        child.unref()
        dir = null // the installer runs from it now: never removed from here on
        // the installer is already running: a failed pause must not stop the app from quitting for it (1.0.2, S8)
        try {
          mkdirSync(dirname(holdFile), { recursive: true })
          writeFileSync(holdFile, JSON.stringify({ version, since: new Date().toISOString() }))
          log.info(`Updates paused at ${version}; the installer is running`)
        } catch (e) {
          log.error(`Updates could not be paused at ${version} (the installer runs anyway; the next update check may offer the newer version again)`, e)
        }
        setTimeout(() => app.quit(), 500)
        return { ok: true }
      } catch (e) {
        log.error(`Going back to ${version} failed`, e)
        if (dir) rmSync(dir, { recursive: true, force: true }) // nothing left behind when it did not start
        return { ok: false, message: (e as Error).message }
      }
    },
    async resume() {
      rmSync(holdFile, { force: true })
      held = null
      log.info('Automatic updates resumed')
      set(enabled ? { state: 'idle' } : status)
      await checkNow()
    }
  }
}
