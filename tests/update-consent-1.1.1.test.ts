// 1.1.1 SECURITY (the owner, 12 Dec 2026): check for updates by itself, but download and install only after the user's
// yes. A release pushed from a stolen GitHub account must never reach anyone without their click; quitting never installs.
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(async () => {
  const { EventEmitter: E } = await import('node:events')
  const updater = Object.assign(new E(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    logger: null as unknown,
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(async () => undefined),
    downloadUpdate: vi.fn(async () => undefined),
    quitAndInstall: vi.fn()
  })
  return { updater }
})
vi.mock('electron', () => ({ app: { getVersion: () => '1.1.0', getName: () => 'rqtest', quit: vi.fn() }, net: { fetch: async () => new Response('', { status: 404 }) } }))
vi.mock('electron-updater', async () => ({ autoUpdater: (await fake).updater }))

const { updater } = await fake
const { createGithubUpdater } = await import('../src/modules/updater/githubUpdater')

const work = mkdtempSync(join(tmpdir(), 'rq-update-consent-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))
const feedFile = join(work, 'app-update.yml')
writeFileSync(feedFile, 'provider: github\nowner: own\nrepo: rq\n')
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined }

describe('updates ask first (1.1.1)', () => {
  beforeEach(() => {
    updater.removeAllListeners()
    updater.downloadUpdate.mockClear()
    updater.quitAndInstall.mockClear()
    updater.autoDownload = true
    updater.autoInstallOnAppQuit = true
  })

  it('the updater is set to download nothing by itself and install nothing on quit', () => {
    createGithubUpdater({ enabled: true, log: quiet, holdFile: join(work, 'hold.json'), updateConfigFile: feedFile })
    expect(updater.autoDownload).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(false)
  })

  it('a new version is only offered; Download downloads; Restart installs', async () => {
    const u = createGithubUpdater({ enabled: true, log: quiet, holdFile: join(work, 'hold.json'), updateConfigFile: feedFile })
    const seen: string[] = []
    u.start((s) => seen.push(s.state))
    ;(updater as EventEmitter).emit('update-available', { version: '9.9.9' })
    expect(u.current()).toEqual({ state: 'available', version: '9.9.9', notesUrl: 'https://github.com/own/rq/releases/tag/v9.9.9' })
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    // Restart before anything was downloaded does nothing
    u.installAndRestart()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    await u.download()
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(u.current()).toMatchObject({ state: 'downloading', version: '9.9.9' })
    ;(updater as EventEmitter).emit('update-downloaded', { version: '9.9.9' })
    expect(u.current()).toEqual({ state: 'ready', version: '9.9.9' })
    expect(updater.quitAndInstall).not.toHaveBeenCalled() // ready is not installed by itself
    u.installAndRestart()
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('Download does nothing unless a version is on offer', async () => {
    const u = createGithubUpdater({ enabled: true, log: quiet, holdFile: join(work, 'hold.json'), updateConfigFile: feedFile })
    await u.download()
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
  })

  it('a later check leaves a downloaded update ready; another downloaded version is not offered for install (SEC-111-02/03)', async () => {
    const u = createGithubUpdater({ enabled: true, log: quiet, holdFile: join(work, 'hold.json'), updateConfigFile: feedFile })
    u.start(() => undefined)
    ;(updater as EventEmitter).emit('update-available', { version: '9.9.9' })
    await u.download()
    ;(updater as EventEmitter).emit('update-downloaded', { version: '9.9.8' })
    expect(u.current()).toMatchObject({ state: 'downloading', version: '9.9.9' })
    ;(updater as EventEmitter).emit('update-downloaded', { version: '9.9.9' })
    updater.checkForUpdates.mockClear()
    await u.checkNow()
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    expect(u.current()).toEqual({ state: 'ready', version: '9.9.9' })
  })
})
