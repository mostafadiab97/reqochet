// X-3 (the owner, 5 Dec 2026; 1.0.5): a project's Git hooks run only when the user said so. The first Commit asks;
// the answer is kept on this PC. The home screen's project list shows a scripts badge (icon + word) that opens the
// same window.
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitRepo, launch, newItem, scenario, temp } from '../harness.mjs'

await scenario('E2E git hooks', async (ctx) => {
  const { repo } = gitRepo('hooks')
  const marker = join(temp('hooks-marker'), 'ran.txt')
  const hook = join(repo, '.git', 'hooks', 'pre-commit')
  writeFileSync(hook, `#!/bin/sh\necho ran >> "${marker.replace(/\\/g, '/')}"\n`)
  chmodSync(hook, 0o755)
  const userData = temp('hooks-user')
  let t = (ctx.t = await launch({ openPath: repo, userData }))
  let { win, check } = t
  await win.getByRole('button', { name: 'Open repository…' }).click()
  await win.getByRole('button', { name: 'Create requirements folder' }).click()
  await win.locator('.first-run').waitFor()
  await newItem(win, 'system-requirement')
  await win.getByPlaceholder('Short name of the requirement').fill('Door lock')
  await win.getByRole('button', { name: 'Save', exact: true }).click()
  await win.getByRole('button', { name: 'Saved ✓' }).waitFor()

  console.log('The first commit asks about the scripts')
  const gitbar = win.getByRole('region', { name: 'Git' })
  await gitbar.getByRole('button', { name: /^Changes/ }).click()
  const view = win.getByRole('region', { name: 'Changes', exact: true })
  await view.getByRole('button', { name: 'Commit…' }).click()
  const commit = win.getByRole('dialog', { name: 'Commit', exact: true })
  await commit.getByLabel('Commit message').fill('First requirement')
  await commit.getByRole('button', { name: /^Commit \d+ files?$/ }).click()
  const ask = win.getByRole('dialog', { name: 'Scripts in this project' })
  await ask.waitFor({ timeout: 15_000 })
  check((await ask.getByText('Scripts: pre-commit').count()) === 1, 'the window names the script')
  check(!existsSync(marker), 'nothing ran before the answer')
  await t.shot('hooks-ask')
  await ask.getByRole('button', { name: 'Don’t run them in reqochet' }).click()
  await gitbar.locator('.gitbar__notice', { hasText: 'Committed' }).waitFor({ timeout: 15_000 })
  check(!existsSync(marker), '"Don’t run them": committed without running the script')

  console.log('The home screen shows the badge; it opens the same window')
  await t.close()
  t = ctx.t = await launch({ openPath: repo, userData })
  ;({ win, check } = t)
  const badge = win.getByRole('button', { name: /^Scripts off — Git hooks of/ })
  await badge.waitFor({ timeout: 15_000 })
  check((await badge.textContent()).includes('Scripts off'), 'the badge says "Scripts off" in words, not only colour')
  await t.shot('hooks-badge')
  await badge.click()
  const again = win.getByRole('dialog', { name: 'Scripts in this project' })
  await again.waitFor()
  await again.getByRole('button', { name: 'Run them', exact: true }).click()
  await again.waitFor({ state: 'detached' })
  await win.getByRole('button', { name: /^Scripts on — Git hooks of/ }).waitFor()
  check(true, 'choosing "Run them" turns the badge to "Scripts on"')
  check(readFileSync(join(userData, 'git-hooks.json'), 'utf8').includes('"run"'), 'the answer is kept on this PC (user settings)')
})
