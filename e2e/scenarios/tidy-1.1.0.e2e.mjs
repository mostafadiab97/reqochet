// 1.1.0 Rich text (3a), the owner's R-03: More → "Tidy all texts" puts every text once into the new editor's form; a
// text the rule cannot keep exactly is left alone; the result is reviewed in Changes (nothing is committed).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitRepo, launch, newItem, scenario, temp } from '../harness.mjs'

await scenario('E2E tidy all texts', async (ctx) => {
  const { repo } = gitRepo('tidy')
  const userData = temp('tidy-user')
  let t = (ctx.t = await launch({ openPath: repo, userData }))
  let { win } = t
  await win.getByRole('button', { name: 'Open repository…' }).click()
  await win.getByRole('button', { name: 'Create requirements folder' }).click()
  await win.locator('.first-run').waitFor()
  for (const title of ['Door lock', 'Window lift', 'Mirror fold']) {
    await newItem(win, 'system-requirement')
    await win.getByPlaceholder('Short name of the requirement').fill(title)
    await win.getByRole('button', { name: 'Save', exact: true }).click()
    await win.getByRole('button', { name: 'Saved ✓' }).waitFor()
  }
  await t.close()

  console.log('Texts written by hand: one untidy, one tidy, one with HTML the editor does not know')
  const docDir = join(repo, 'requirements', readdirSync(join(repo, 'requirements')).find((d) => !d.startsWith('.')))
  const fileOf = (title) => readdirSync(docDir).map((f) => join(docDir, f)).find((f) => f.endsWith('.md') && readFileSync(f, 'utf8').includes(`title: ${title}`))
  const setText = (file, text) => writeFileSync(file, readFileSync(file, 'utf8').replace(/\n---\n[\s\S]*$/, `\n---\n${text}\n`))
  const door = fileOf('Door lock')
  setText(door, 'The lock opens when:\n* the key is near\n* the handle is pulled')
  setText(fileOf('Window lift'), 'Lifts the window.')
  const mirror = fileOf('Mirror fold')
  const mirrorBefore = readFileSync(mirror, 'utf8').replace(/\n---\n[\s\S]*$/, '\n---\nFolds <font color="red">in</font> parking.\n')
  writeFileSync(mirror, mirrorBefore)

  t = ctx.t = await launch({ openPath: repo, userData })
  win = t.win
  const { check } = t
  await win.getByRole('button', { name: 'Open repository…' }).click()
  await win.getByRole('treegrid').waitFor()
  await win.getByRole('button', { name: 'More' }).click()
  await win.getByRole('menuitem', { name: 'Tidy all texts' }).click()
  const dlg = win.getByRole('dialog', { name: 'Tidy all texts' })
  await dlg.getByText('1 of 3 texts would change.').waitFor()
  check((await dlg.getByText(/1 text is left as it is/).count()) === 1, 'the text with unknown HTML is counted as left alone')
  await dlg.getByRole('button', { name: 'Tidy 1 text' }).click()
  // the result stays in the dialog (it was a notice hidden behind the Changes view on Windows, 12 Dec 2026)
  await dlg.getByText(/Tidied 1 text\. Review them in Changes/).waitFor()
  await dlg.getByRole('button', { name: 'Show in Changes' }).click()
  await dlg.waitFor({ state: 'detached' })
  const text = readFileSync(door, 'utf8').split('\n---\n')[1]
  check(text === 'The lock opens when:\n\n- the key is near\n- the handle is pulled\n', `the untidy text is in the editor's form (got ${JSON.stringify(text)})`)
  check(readFileSync(mirror, 'utf8') === mirrorBefore, 'the refused text is not touched')
  await win.getByRole('button', { name: 'Stage Door lock' }).waitFor()
  check(true, 'the Changes view is open with the tidied item, for review before committing')
})
