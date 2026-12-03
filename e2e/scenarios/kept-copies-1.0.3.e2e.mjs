// CR102-16 (the owner, 23 Nov 2026; 1.0.3): a save that did not finish kept a copy of the edit. When the project opens,
// a window says so — Restore it (the normal save), Show the file, Discard it (asks again) — and the Problems list keeps
// each copy until it is handled.
import { readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitRepo, launch, newItem, scenario, temp } from '../harness.mjs'

await scenario('E2E kept copies', async (ctx) => {
  const { repo } = gitRepo('kept')
  const userData = temp('kept-user')
  let t = (ctx.t = await launch({ openPath: repo, userData }))
  let { win, check } = t
  await win.getByRole('button', { name: 'Open repository…' }).click()
  await win.getByRole('button', { name: 'Create requirements folder' }).click()
  await win.locator('.first-run').waitFor()
  for (const title of ['Door lock', 'Window lift']) {
    await newItem(win, 'system-requirement')
    await win.getByPlaceholder('Short name of the requirement').fill(title)
    await win.getByRole('button', { name: 'Save', exact: true }).click()
    await win.getByRole('button', { name: 'Saved ✓' }).waitFor()
  }
  check((await win.getByRole('dialog', { name: 'A save did not finish' }).count()) === 0, 'no window while there is no kept copy')
  await t.close()

  console.log('Two saves "did not finish": a kept copy of each item, written two minutes ago')
  const docDir = join(repo, 'requirements', readdirSync(join(repo, 'requirements')).find((d) => !d.startsWith('.')))
  const fileOf = (title) => readdirSync(docDir).map((f) => join(docDir, f)).find((f) => f.endsWith('.md') && readFileSync(f, 'utf8').includes(`title: ${title}`))
  const door = fileOf('Door lock')
  const lift = fileOf('Window lift')
  const old = new Date(Date.now() - 120_000)
  writeFileSync(`${door}.0a1b2c3d.tmp`, readFileSync(door, 'utf8').replace('title: Door lock', 'title: Door lock with a code'))
  writeFileSync(`${lift}.0b1c2d3e.tmp`, readFileSync(lift, 'utf8').replace('title: Window lift', 'title: Window lift (draft)'))
  utimesSync(`${door}.0a1b2c3d.tmp`, old, old)
  utimesSync(`${lift}.0b1c2d3e.tmp`, old, old)
  utimesSync(door, new Date(Date.now() - 180_000), new Date(Date.now() - 180_000))

  t = ctx.t = await launch({ openPath: repo, userData })
  ;({ win, check } = t)
  await win.getByRole('button', { name: 'Open repository…' }).click()
  const dlg = win.getByRole('dialog', { name: 'A save did not finish' })
  await dlg.waitFor({ timeout: 15_000 })
  const rows = dlg.locator('.kept__row')
  check((await rows.count()) === 2, 'opening the project shows both kept copies')
  check((await dlg.getByText(/Your edit of REQ-\w+ “Door lock with a code” was kept/).count()) === 1, 'the row names the item and the kept title')
  await t.shot('kept-copies-dialog')

  console.log('Restore one: written through the normal save, the copy is gone')
  await rows.filter({ hasText: 'Door lock with a code' }).getByRole('button', { name: 'Restore it' }).click()
  await rows.filter({ hasText: 'Door lock with a code' }).waitFor({ state: 'detached' })
  check(readFileSync(door, 'utf8').includes('title: Door lock with a code'), 'the item file holds the restored title')
  check(!readdirSync(docDir).some((f) => f.includes('0a1b2c3d')), 'the restored copy is deleted')
  await win.locator('.table__row', { hasText: 'Door lock with a code' }).waitFor()
  check(true, 'the table shows the restored title')

  console.log('"Later": the other copy stays in the Problems list, whose button opens the window again')
  await dlg.getByRole('button', { name: 'Later' }).click()
  await dlg.waitFor({ state: 'detached' })
  await win.locator('.statusbar__problems', { hasText: /^1 problem/ }).click()
  const group = win.locator('.problems__group', { hasText: 'Kept copies (a save did not finish)' })
  await group.waitFor()
  check((await group.locator('.problems__row').count()) === 1, 'the Problems list keeps the unhandled copy')
  await group.getByRole('button', { name: /^Handle the kept copy of REQ-/ }).click()
  await dlg.waitFor()

  console.log('Discard asks again, then deletes the copy and leaves the item as it was')
  await dlg.getByRole('button', { name: 'Discard it' }).click()
  check((await dlg.getByText('Discard this copy? The edit in it is lost.').count()) === 1, 'Discard asks again')
  check(await dlg.locator('.kept__ask').evaluate((el) => el.contains(document.activeElement)), 'the keyboard focus moves into the question (UI/UX review UX-2)')
  await dlg.getByRole('button', { name: 'Yes, discard it' }).click()
  await dlg.waitFor({ state: 'detached' })
  check(!readdirSync(docDir).some((f) => f.endsWith('.tmp')), 'no kept copy is left')
  check(readFileSync(lift, 'utf8').includes('title: Window lift\n'), 'the discarded edit did not reach the item')
  check((await win.locator('.problems__group', { hasText: 'Kept copies' }).count()) === 0, 'the Problems list no longer lists it')
})
