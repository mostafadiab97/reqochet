// Screens of the built 1.0.6 staging list for the review (not a test): light, dark and Arabic, with one item staged,
// one changed since staged, a folded card. Output: e2e/out/staging-*.png
import { gitIn, gitRepo, launch, newItem, temp } from '../harness.mjs'

const { repo } = gitRepo('shots-staging')
const t = await launch({ openPath: repo, userData: temp('shots-user') })
const { win } = t
try {
  await win.getByRole('button', { name: 'Open repository…' }).click()
  await win.getByRole('button', { name: 'Create requirements folder' }).click()
  await win.locator('.first-run').waitFor()
  const save = async () => {
    await win.getByRole('button', { name: 'Save', exact: true }).click()
    await win.getByRole('button', { name: 'Saved ✓' }).waitFor()
  }
  for (const title of ['Door lock', 'Window lift', 'Seat heating', 'Mirror fold']) {
    await newItem(win, 'system-requirement')
    await win.getByPlaceholder('Short name of the requirement').fill(title)
    await save()
  }
  gitIn(repo, 'add', '-A')
  gitIn(repo, 'commit', '-q', '-m', 'start')
  for (const [from, to] of [['Door lock', 'Door lock (staged)'], ['Window lift', 'Window lift (changed)'], ['Seat heating', 'Seat heating (changed)']]) {
    await win.locator('.table__row', { hasText: from }).first().click()
    await win.getByPlaceholder('Short name of the requirement').fill(to)
    await save()
  }
  await win.getByRole('button', { name: /^Changes/ }).click()
  const view = win.getByRole('region', { name: 'Changes', exact: true })
  await view.getByRole('button', { name: 'Stage Door lock (staged)' }).click()
  await view.locator('.staging__commit', { hasText: 'Commit 1 staged…' }).waitFor()
  await view.getByRole('button', { name: 'Close changes' }).click()
  await win.locator('.table__row', { hasText: 'Door lock (staged)' }).first().click()
  await win.getByPlaceholder('Short name of the requirement').fill('Door lock (newer)')
  await save()
  await win.getByRole('button', { name: /^Changes/ }).click()
  await view.locator('.staging__commit').waitFor()
  await view.getByRole('button', { name: 'Collapse or expand Seat heating (changed)' }).click()
  await win.waitForTimeout(400)
  await win.screenshot({ path: 'e2e/out/staging-light.png' })
  await win.emulateMedia({ colorScheme: 'dark' })
  await win.screenshot({ path: 'e2e/out/staging-dark.png' })
  await win.emulateMedia({ colorScheme: 'light' })
  await view.getByRole('button', { name: 'Close changes' }).click()
  await win.screenshot({ path: 'e2e/out/staging-topbar-closed.png' })
  await win.getByRole('button', { name: 'Settings and diagnostics' }).click()
  const back = await win.getByRole('button', { name: 'Back', exact: true }).first().elementHandle()
  await win.getByRole('combobox', { name: 'Language' }).selectOption('ar')
  await win.screenshot({ path: 'e2e/out/staging-settings-arabic.png' })
  await back.click()
  await win.locator('.gitbar button').filter({ hasText: /التغييرات/ }).first().click()
  await view.or(win.locator('.compare')).first().waitFor()
  await win.waitForTimeout(600)
  await win.screenshot({ path: 'e2e/out/staging-arabic.png' })
  console.log('Screens written to e2e/out/staging-*.png')
} finally {
  await t.app.close()
}
