// Fixes of the project review, seen from the window (0.8.0): an item in a renamed file opens and its file name
// can be fixed with one click; "Expand all" opens every level and loads them as they scroll into view
//; a second start brings the open window forward instead of starting a second reqochet; and the
// release self-test runs from Settings & diagnostics.
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitIn, gitRepo, launch, root, scenario, outline, toggleText } from '../harness.mjs'

await scenario('E2E fixes', async (ctx) => {
  const { repo } = gitRepo('fixes')
  // a small hierarchy written directly as files: 3 chapters × 2 sections × 2 requirements
  const items = join(repo, 'requirements', 'items')
  mkdirSync(join(repo, 'requirements', '.reqman'), { recursive: true })
  mkdirSync(items, { recursive: true })
  copyFileSync(join(root, 'config', 'default-schema.yaml'), join(repo, 'requirements', '.reqman', 'schema.yaml'))
  const file = (id, type, title, parent, order) =>
    writeFileSync(join(items, `${id}.md`), `---\nid: ${id}\ntype: ${type}\ntitle: ${title}\n${parent ? `parent: ${parent}\n` : ''}order: ${order}\n---\nText of ${title}.\n`)
  const L = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  const id6 = (p, n) => `${p}-${L[n % 32]}${L[(n >> 5) % 32]}AAAA`
  let n = 1
  for (let c = 1; c <= 3; c++) {
    const ch = id6('INFO', n++)
    file(ch, 'information', `Chapter ${c}`, null, c * 10)
    for (let s = 1; s <= 2; s++) {
      const sec = id6('INFO', n++)
      file(sec, 'information', `Section ${c}.${s}`, ch, s * 10)
      for (let r = 1; r <= 2; r++) file(id6('SYS', n++), 'system-requirement', `Requirement ${c}.${s}.${r}`, sec, r * 10)
    }
  }
  const renamedId = id6('SYS', n - 1)
  const editedId = id6('SYS', 3)
  gitIn(repo, 'add', '-A')
  gitIn(repo, 'commit', '-q', '-m', 'test data')
  renameSync(join(items, `${renamedId}.md`), join(items, 'RENAMED-BY-HAND.md'))

  const t = (ctx.t = await launch({ openPath: repo, prefix: '' }))
  const { win, check } = t
  await win.getByRole('button', { name: 'Open repository…' }).click()
  await win.locator('.table__row').first().waitFor()

  console.log('0.16 rename — a project made with ReqMan (requirements/.reqman)')
  const folderNote = win.locator('.folder-notice--ask')
  await folderNote.waitFor()
  check(true, 'the window offers to update the project folder to reqochet')
  await folderNote.getByRole('button', { name: 'Rename folder' }).click()
  await folderNote.waitFor({ state: 'detached' })
  check(existsSync(join(repo, 'requirements', '.reqochet', 'schema.yaml')) && !existsSync(join(repo, 'requirements', '.reqman')), 'the folder is now requirements/.reqochet')
  check(gitIn(repo, 'log', '-1', '--format=%s').trim() === 'Rename the project folder .reqman to .reqochet (reqochet)', '…as one commit, ready to push')
  check(gitIn(repo, 'status', '--porcelain', '--', 'requirements/items').includes('RENAMED-BY-HAND'), '…and nothing else was committed')

  console.log('item in a renamed file')
  await win.getByRole('button', { name: /1 problem/ }).click()
  check(await win.locator('.problems__row', { hasText: renamedId }).filter({ hasText: `The file items/RENAMED-BY-HAND.md holds ${renamedId}` }).isVisible(), 'the renamed file is listed as a problem')
  check(await win.locator('.problems__group summary', { hasText: 'File name does not match the ID (1)' }).isVisible(), '…in its own group with a count (UX-11)')
  await win.locator('.problems__row', { hasText: renamedId }).getByRole('button', { name: renamedId }).click()
  await win.locator('.editor__id', { hasText: renamedId }).waitFor()
  check((await win.getByPlaceholder('Short name of the requirement').inputValue()) === 'Requirement 3.2.2', 'it opens normally in the editor')
  await win.getByRole('button', { name: 'Fix file name' }).click()
  await win.locator('.statusbar__ok', { hasText: 'No file problems' }).waitFor()
  check(true, 'one click renames the file; no problems left')

  console.log('Expand all opens every level')
  // one line per item, so all 21 rows fit on the screen to be counted (rows with text are taller, 0.19.0)
  await toggleText(win)
  await outline(win, 'Collapse all')
  await outline(win, 'Expand all')
  await win.locator('.table__row[aria-level="3"]').first().waitFor()
  await win.waitForFunction(() => document.querySelectorAll('.table__row--loading').length === 0)
  check((await win.locator('.table__row[data-id]').count()) === 21, 'all 21 items have a row (3 levels)')
  await t.shot('fixes-expanded')

  console.log('Column width — drag the edge of the No. column')
  const numberHead = win.locator('[data-column="number"]')
  const before = await numberHead.boundingBox()
  const grip = await win.getByRole('separator', { name: /Width of the No\. column/ }).boundingBox()
  await win.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await win.mouse.down()
  await win.mouse.move(grip.x + 80, grip.y + grip.height / 2, { steps: 5 })
  await win.mouse.up()
  // the drag is over once its width is saved (a fixed 250 ms was too short on a busy Windows runner, 1.0.2)
  await win
    .waitForFunction(() => /"number":\d+/.test(Object.entries(localStorage).find(([k]) => k.startsWith('reqman.columns:'))?.[1] ?? ''), null, { timeout: 10_000 })
    .catch(() => undefined) // checked below with its own message
  await win.waitForFunction(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))) // rendered
  const after = await numberHead.boundingBox()
  check(Math.abs(after.width - before.width - 80) < 6, `dragging widens the column (${Math.round(before.width)} → ${Math.round(after.width)} px)`)
  const cell = await win.locator('.table__row[data-id]').first().locator('.table__td--number').boundingBox() // No. is the first column since 0.15
  check(Math.abs(cell.width - after.width) < 2, 'the rows follow the header')
  const saved = await win.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('reqman.columns:'))?.[1] ?? '')
  check(/"number":\d+/.test(saved), 'the width is remembered for this repository')
  await win.getByRole('separator', { name: /Width of the No\. column/ }).dblclick()
  check(Math.abs((await numberHead.boundingBox()).width - before.width) < 2, 'double-click returns to the automatic width')

  console.log('a second start')
  const electronPath = (await import('electron')).default
  const second = spawn(electronPath, ['.', `--user-data-dir=${t.userData}`, ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : [])], { cwd: root, stdio: 'ignore' })
  const code = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      second.kill()
      resolve('still running')
    }, 20_000)
    second.on('exit', (c) => {
      clearTimeout(timer)
      resolve(c)
    })
  })
  check(code === 0, `the second reqochet quits at once (exit ${code})`)
  check((await win.locator('.table__row[data-id]').count()) === 21, 'the first window keeps working')

  console.log('Changes view — one place for changes and comparisons, split difference')
  const edited = join(items, `${editedId}.md`)
  writeFileSync(edited, readFileSync(edited, 'utf8').replace('Text of', 'Changed text of'))
  await win.evaluate(() => window.dispatchEvent(new Event('focus')))
  await win.getByRole('button', { name: /^Changes/ }).click()
  const view = win.getByRole('region', { name: 'Changes', exact: true })
  await view.locator('.compare__file', { hasText: editedId }).waitFor()
  check((await view.getByLabel('Show', { exact: true }).inputValue()) === 'uncommitted', 'opens on uncommitted changes')
  check(!(await win.locator('.table__row[data-id]').first().isVisible()), 'the view takes the place of the table')
  // 1.0.6 (the owner): the bar holds Show, the filters and Close; Commit, the Git actions and discard are in the list
  const bar = view.getByRole('toolbar', { name: 'Changes tools' })
  check((await bar.getByLabel('Show', { exact: true }).count()) === 1 && (await bar.getByRole('button', { name: 'Close changes' }).count()) === 1 && (await bar.getByRole('searchbox').count()) === 1 && (await bar.getByRole('button', { name: 'Discard all changes' }).count()) === 0 && (await bar.getByRole('button', { name: /^Commit/ }).count()) === 0, 'one bar: Show, filters, Close (Commit and discard moved to the list)')
  const list = view.getByRole('list', { name: 'Changed items' })
  const commitBtn = list.locator('.staging__commit')
  check((await commitBtn.textContent()).trim() === 'Commit…' && (await list.getByText('Nothing staged yet').count()) === 1, 'the staging list: Commit… on top, nothing staged yet')
  const stagedHead = list.locator('[data-group-head="staged"]')
  const changesHead = list.locator('[data-group-head="changes"]')
  check((await changesHead.locator('.chip').textContent()).trim() === '1' && (await stagedHead.locator('.chip').textContent()).trim() === '0', 'Staged 0, Changes 1')
  const rowTitle = (await list.locator('[data-group="changes"] .compare__name').first().textContent()).trim()
  await list.getByRole('button', { name: `Stage ${rowTitle}` }).click()
  await commitBtn.filter({ hasText: 'Commit 1 staged…' }).waitFor()
  check((await stagedHead.locator('.chip').textContent()).trim() === '1' && (await list.getByText('No unstaged changes.').count()) === 1, '+ stages the item: Commit 1 staged…, the Changes group is empty')
  check((await view.locator('.compare__card .staging__chip').count()) === 1 && (await view.getByRole('button', { name: /^Take back/ }).count()) === 0, 'the staged card says Staged and has no take-back arrows')
  check(gitIn(repo, 'diff', '--cached', '--name-only').includes(editedId), 'staging is the real Git index')
  await t.shot('changes-staged')
  // Space on a staged row unstages it; the focus stays in the list
  await list.locator('[data-group="staged"] .compare__file').first().focus()
  await win.keyboard.press(' ')
  await commitBtn.filter({ hasText: 'Commit…' }).waitFor()
  check(gitIn(repo, 'diff', '--cached', '--name-only').trim() === '', 'Space unstages the row')
  check(await win.evaluate(() => document.activeElement?.closest('.compare__files') !== null), '…and the keyboard stays in the list')
  // nothing staged: Commit… asks first, Cancel is the default
  await commitBtn.click()
  const ask = win.getByRole('alertdialog', { name: 'Commit all changes?' })
  await ask.waitFor()
  check(await ask.getByRole('button', { name: 'Cancel' }).evaluate((el) => el === document.activeElement), '"Commit all changes?" starts on Cancel (Enter does not commit everything)')
  await t.shot('changes-nothing-staged')
  await win.keyboard.press('Escape')
  await ask.waitFor({ state: 'detached' })
  // stage again, then the commit window names what goes in
  await list.getByRole('button', { name: `Stage ${rowTitle}` }).click()
  await commitBtn.filter({ hasText: 'Commit 1 staged…' }).waitFor()
  await commitBtn.click()
  const panel = win.getByRole('dialog', { name: 'Commit', exact: true })
  await panel.getByLabel('Commit message').waitFor()
  check(await panel.getByLabel('Commit message').evaluate((el) => el === document.activeElement), 'the window opens with the focus in the summary')
  check(/Going into this commit \(1\)/.test(await panel.textContent()) && (await panel.textContent()).includes(rowTitle), 'the commit window lists what goes in')
  check((await panel.getByLabel('Details (optional)').count()) === 1 && (await panel.getByRole('button', { name: 'Change…' }).count()) === 1 && /Only the requirements folder/.test(await panel.textContent()), 'summary, optional details, author with Change…, and the note in the window')
  // 1.0.5 (the owner): a small window in the middle, not a side panel
  const panelBox = await panel.boundingBox()
  const size = win.viewportSize() ?? (await win.evaluate(() => ({ width: innerWidth, height: innerHeight })))
  const middle = panelBox ? panelBox.x + panelBox.width / 2 : 0
  check(panelBox !== null && Math.abs(middle - size.width / 2) < 40 && panelBox.width < size.width * 0.7, 'the commit window sits in the middle')
  await t.shot('changes-commit-panel')
  await panel.getByLabel('Commit message').fill('Kept while closed')
  await panel.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  check(await commitBtn.evaluate((el) => el === document.activeElement), 'Esc closes the window; the focus goes back to Commit')
  // CR104-04 (code review 1.0.4): closing the window keeps what was typed
  await commitBtn.click()
  check((await panel.getByLabel('Commit message').inputValue()) === 'Kept while closed', 'the commit message is still there after closing and opening the window')
  await panel.getByLabel('Commit message').fill('')
  await panel.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await list.getByRole('button', { name: `Unstage ${rowTitle}` }).click()
  await commitBtn.filter({ hasText: 'Commit…' }).waitFor()
  // like GitHub: fold a card to its header; Collapse all / Expand all above the first one; no Impact button
  const card = view.locator('.compare__card').first()
  await card.getByRole('button', { name: `Collapse or expand ${rowTitle}` }).click()
  check((await card.locator('.diff__text, .rich-diff, .diff__row').count()) === 0 && (await card.locator('.compare__card-head').isVisible()), 'the fold button leaves only the header')
  await view.getByRole('button', { name: 'Expand all' }).click()
  await card.locator('.diff__text, .rich-diff, .diff__row').first().waitFor()
  check((await card.getByRole('button', { name: 'Impact' }).count()) === 0, 'Expand all opens it again; the card has no Impact button any more')
  // the list: resizable (remembered) and can be hidden completely
  const handle = view.getByRole('separator', { name: 'Width of the list of changed items' })
  await handle.focus()
  const listBefore = (await view.locator('.compare__files').boundingBox())?.width ?? 0
  await win.keyboard.press('ArrowRight')
  await win.keyboard.press('ArrowRight')
  const listAfter = (await view.locator('.compare__files').boundingBox())?.width ?? 0
  check(listAfter > listBefore + 20, `the list gets wider with the keyboard (${Math.round(listBefore)} → ${Math.round(listAfter)} px)`)
  await bar.getByRole('button', { name: 'Hide the list of changed items' }).click()
  check((await view.locator('.compare__files:not(.staging__only)').count()) === 0 && (await view.locator('.staging__only .staging__commit').count()) === 1, 'the list can be hidden completely; the Git area and Commit stay at hand (CR106-03)')
  check((await win.evaluate(() => localStorage.getItem('reqochet.changesListHidden'))) === '1', '…and that is remembered')
  await bar.getByRole('button', { name: 'Show the list of changed items' }).click()
  await view.locator('.compare__files').waitFor()
  const detail = view.getByRole('region', { name: `Change ${editedId}` })
  await detail.locator('.diff__text, .rich-diff').first().waitFor()
  check((await detail.locator('.diff__mark--new').allTextContents()).join('').includes('Changed'), 'the new text marks the changed words (green, right)')
  check((await detail.locator('.diff__src--old').allTextContents()).some((x) => x.replace(/^[−+]/, '').startsWith('Text of')), 'the old line is on the left')
  const oldBox = await detail.locator('.diff__src--old').first().boundingBox()
  const newBox = await detail.locator('.diff__src--new').first().boundingBox()
  check(oldBox && newBox && oldBox.x < newBox.x && Math.abs(oldBox.y - newBox.y) < 2, 'old and new side by side')
  await t.shot('fixes-changes-view')
  await detail.getByRole('button', { name: 'Take back: Text' }).click()
  await view.getByText('No uncommitted changes').waitFor()
  check(!readFileSync(edited, 'utf8').includes('Changed text of'), 'the ↶ arrow takes the text back')
  await view.getByRole('button', { name: 'Close changes' }).click()
  await win.locator('.table__row[data-id]').first().waitFor({ timeout: 10_000 })
  check((await view.count()) === 0, 'closing shows the table again')

  console.log('Move several chosen items at once, then discard them together')
  const row = (title) => win.locator('.table__row[data-id]', { hasText: title }).first()
  await row('Requirement 2.1.1').click()
  await row('Requirement 2.1.2').click({ modifiers: ['Control'] })
  check((await win.locator('.table__row--chosen').count()) === 2, 'two rows chosen')
  const movedIds = [await row('Requirement 2.1.1').getAttribute('data-id'), await row('Requirement 2.1.2').getAttribute('data-id')]
  // a target on screen: Playwright would scroll the table between pressing and moving, and the press would land on another row
  const sectionId = await row('Section 2.2').getAttribute('data-id')
  // 1.0.4: wait until the table has stopped moving (it scrolls the opened item into view), not a fixed 500 ms — the
  // release run of 1.0.3 failed here once under load; and the drag is tried a second time if nothing moved
  const settled = async (locator) => {
    let last = null
    for (let k = 0; k < 40; k++) {
      const box = await locator.boundingBox()
      if (box && last && Math.abs(box.y - last.y) < 0.5) return
      last = box
      await win.waitForTimeout(100)
    }
  }
  const movedBoth = () => movedIds.every((id) => readFileSync(join(items, `${id}.md`), 'utf8').includes(`parent: ${sectionId}`))
  for (let attempt = 0; attempt < 2 && !movedBoth(); attempt++) {
    await settled(row('Section 2.2'))
    await row('Requirement 2.1.2').dragTo(row('Section 2.2'))
    await win.waitForFunction(() => document.querySelectorAll('.table__row--chosen').length === 2)
    // both files written: polled up to 10 s (a fixed 500 ms failed once with two scenarios running at a time, 1.0.2)
    for (let waited = 0; !movedBoth() && waited < 10_000; waited += 100) await win.waitForTimeout(100)
  }
  check(movedBoth(), 'dragging one chosen row moves both under the new parent')
  await win.getByRole('button', { name: /^Changes/ }).click()
  await view.locator('.compare__file').first().waitFor()
  // 1.0.6: "Discard all" in the Changes group's header (a confirmation, then both go back)
  const changesGroup = view.locator('[data-group-head="changes"]')
  await changesGroup.getByRole('button', { name: 'Discard all', exact: true }).click()
  check(/Discard the unstaged changes of 2 items\?/.test(await changesGroup.textContent()), 'Discard all asks first, with the count')
  await changesGroup.getByRole('button', { name: 'Discard all changes' }).click() // the confirmation
  await view.getByText('No uncommitted changes').first().waitFor()
  check(!readFileSync(join(items, `${movedIds[0]}.md`), 'utf8').includes(`parent: ${sectionId}`), '"Discard all" takes both back')
  await view.getByRole('button', { name: 'Close changes' }).click()

  console.log('Release self-test')
  await win.getByRole('button', { name: 'Settings and diagnostics' }).click()
  await win.getByRole('navigation', { name: 'Settings and help' }).getByRole('button', { name: 'Diagnostics' }).click()
  await win.getByRole('button', { name: 'Run release self-test' }).click()
  // 0.15.0 step 1: visiting another page while it runs must not lose the test
  const nav = win.getByRole('navigation', { name: 'Settings and help' })
  await nav.getByRole('button', { name: 'Environment' }).click()
  await win.waitForTimeout(500)
  await nav.getByRole('button', { name: 'Diagnostics' }).click()
  check((await win.getByRole('button', { name: 'Run release self-test' }).count()) === 0 || (await win.getByRole('button', { name: 'Run release self-test' }).isDisabled()), 'after visiting another page the self-test is still running')
  await win.getByText(/All steps passed|steps failed/).waitFor({ timeout: 180_000 })
  const passed = await win.getByText(/All steps passed/).count()
  if (!passed) console.log(await win.locator('.results').last().textContent())
  check(passed === 1, 'every step of the release self-test passes')
  // 0.21.3: "Copy report" did nothing — refusing every web permission also refused writing to the clipboard
  await win.getByRole('button', { name: 'Copy report' }).click()
  await win.getByRole('button', { name: 'Copied ✓' }).waitFor({ timeout: 3_000 }).catch(() => undefined)
  const clip = await t.app.evaluate(({ clipboard }) => clipboard.readText())
  check(/release self-test/i.test(clip), '"Copy report" puts the self-test report on the clipboard')
  await t.shot('fixes-release-self-test')

  console.log('Data self-test: "Copy results" (the owner, 3 Dec 2026)')
  const dataCard = win.locator('section.card', { has: win.getByRole('heading', { name: 'Data self-test' }) })
  await dataCard.getByRole('combobox', { name: 'Items' }).selectOption('1000')
  await dataCard.getByRole('button', { name: 'Run self-test' }).click()
  await dataCard.getByRole('button', { name: 'Copy results' }).waitFor({ timeout: 120_000 })
  await dataCard.getByRole('button', { name: 'Copy results' }).click()
  await dataCard.getByRole('button', { name: 'Copied ✓' }).waitFor({ timeout: 3_000 }).catch(() => undefined)
  const dataClip = await t.app.evaluate(({ clipboard }) => clipboard.readText())
  const rows = await dataCard.locator('.results tr').count()
  check(/data self-test with 1,000 items/.test(dataClip) && /Writing 1,000 item files: \d+\.\d s/.test(dataClip), '"Copy results" puts the data self-test on the clipboard, with the app version line first')
  check(dataClip.trim().split('\n').length === rows + 1, 'every row of the results table is in the copied text')
  // 1.0.4 (the owner): Copy results next to Run, results folded; the plain-file comparison row is there
  check((await dataCard.locator('.actions').getByRole('button', { name: /Copy results|Copied/ }).count()) === 1, 'Copy results sits next to Run self-test')
  check((await dataCard.locator('details.results-fold').getAttribute('open')) === null, 'the data self-test results are folded away')
  check(/For comparison: 1,000 plain files.*: \d+\.\d s \(\d+\.\d\d ms per file\)/.test(dataClip), 'the comparison write (plain files) is measured and reported per file')
  await dataCard.locator('details.results-fold > summary').click()
  await t.shot('fixes-data-self-test')
})
