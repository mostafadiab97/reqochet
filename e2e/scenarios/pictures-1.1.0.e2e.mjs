// 1.1.0 Rich text (3a), the owner's R-05: a pasted picture is saved as a file of the item and shown in the text; above
// 5 MB the app asks first; deleting the item asks about its pictures.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitRepo, launch, newItem, scenario, temp, textEditor } from '../harness.mjs'

/** Pastes a PNG of `size` bytes into the focused editor. */
const pastePicture = (win, name, size) =>
  textEditor(win).evaluate(
    (el, [n, s]) => {
      const bytes = new Uint8Array(s)
      bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      const data = new DataTransfer()
      data.items.add(new File([bytes], n, { type: 'image/png' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    },
    [name, size]
  )

await scenario('E2E pictures', async (ctx) => {
  const { repo } = gitRepo('pictures')
  const userData = temp('pictures-user')
  const t = (ctx.t = await launch({ openPath: repo, userData }))
  const { win, check, shot } = t
  await win.getByRole('button', { name: 'Open repository…' }).click()
  await win.getByRole('button', { name: 'Create requirements folder' }).click()
  await win.locator('.first-run').waitFor()
  await newItem(win, 'system-requirement')
  await win.getByPlaceholder('Short name of the requirement').fill('Door handle')
  const text = textEditor(win)
  await text.click()
  await win.keyboard.type('The handle looks like this:')
  await win.keyboard.press('Enter')

  console.log('Paste a screenshot')
  await pastePicture(win, 'handle shot.png', 2000)
  const img = text.locator('img.rich__picture')
  await img.waitFor()
  await win.waitForFunction(() => document.querySelector('.rich__content img.rich__picture')?.getAttribute('src')?.startsWith('data:image/png') === true)
  check(true, 'the pasted picture shows in the text')
  await win.getByRole('button', { name: 'Save', exact: true }).click()
  await win.getByRole('button', { name: 'Saved ✓' }).waitFor()
  await shot('pictures-1-pasted')
  const docDir = join(repo, 'requirements', readdirSync(join(repo, 'requirements')).find((d) => !d.startsWith('.') && d !== 'attachments'))
  const file = readdirSync(docDir).map((f) => join(docDir, f)).find((f) => f.endsWith('.md') && readFileSync(f, 'utf8').includes('title: Door handle'))
  const id = readFileSync(file, 'utf8').match(/^id: (\S+)/m)[1]
  check(readFileSync(file, 'utf8').includes(`![handle shot](/requirements/attachments/${id}/handle-shot.png)`), 'the text links the picture file')
  check(existsSync(join(repo, 'requirements', 'attachments', id, 'handle-shot.png')), 'the picture is a file in attachments/<ID>/')
  check((await win.locator('.document-bar, .doc-bar').getByText('attachments').count()) === 0, 'the attachments folder is not a document')

  console.log('A picture above 5 MB asks first; Cancel adds nothing')
  await text.click()
  await win.keyboard.press('Control+End')
  await pastePicture(win, 'huge.png', 6 * 1024 * 1024)
  const ask = win.getByRole('alertdialog', { name: 'Large picture' })
  await ask.waitFor()
  await shot('pictures-2-large')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await ask.waitFor({ state: 'detached' })
  check(!existsSync(join(repo, 'requirements', 'attachments', id, 'huge.png')), 'Cancel adds no file')

  console.log('Deleting the item asks about its picture')
  await win.locator('.editor').getByRole('button', { name: 'Delete' }).click()
  const also = win.getByRole('checkbox', { name: /Also delete its picture/ })
  await also.waitFor()
  check(await also.isChecked(), 'the picture is offered for deletion, ticked')
  await win.locator('.editor').getByRole('button', { name: 'Delete', exact: true }).first().click()
  await win.waitForFunction(() => !document.querySelector('input[placeholder="Short name of the requirement"]'), null, { timeout: 10_000 }).catch(() => {})
  for (let i = 0; i < 50 && existsSync(join(repo, 'requirements', 'attachments', id)); i++) await win.waitForTimeout(100)
  check(!existsSync(join(repo, 'requirements', 'attachments', id)), 'the picture went with the item')
})
