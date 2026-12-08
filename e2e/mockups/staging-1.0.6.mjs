// Mockup of the 1.0.6 staging list, round 3 (the owner's notes of 7 Dec 2026, 21:08, and the UI/UX icons + density
// review). Round 3: the git area (branch, pull icon, Push only when unpushed) above Commit in the list, hidden in the top
// bar while the view is open; icons for row and card actions; smaller controls (28 px).
// Earlier rounds: docs/design/mockups/staging-1.0.6/ (1), staging-1.0.6-r2/ (2).
// Round 2 (the owner's answers of 7 Dec 2026). Not a test: it starts the built app
// on a small repository, opens the real Changes view and dresses it up with the proposed parts, so the screenshots use
// the real theme, fonts and layout. Light, dark and Arabic. Output: docs/design/mockups/staging-1.0.6-r3/*.png
//   npm run build && xvfb-run -a node e2e/mockups/staging-1.0.6.mjs
// Round 2: Commit at the top of the list (as VS Code); Staged / Changes groups with − / + per item; discard only beside
// items that are not staged, Discard all in the Changes header; an item changed since staged shows in both groups;
// the right side follows the list's order, has a fold button per item and Collapse all / Expand all above the first
// item; no whole-item discard on the right; staged items have no take-back arrows. Round 1: docs/design/mockups/staging-1.0.6/.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gitIn, gitRepo, launch, newItem, root, temp } from '../harness.mjs'

const out = join(root, 'docs/design/mockups/staging-1.0.6-r3')
mkdirSync(out, { recursive: true })

const TX = {
  en: {
    staged: 'Staged',
    changes: 'Changes',
    stageAll: 'Stage all',
    unstageAll: 'Unstage all',
    discardAll: 'Discard all',
    stage: 'Stage',
    unstage: 'Unstage',
    discard: 'Discard changes of',
    commit: (n) => `Commit ${n} staged…`,
    hint: 'Only staged items are committed.',
    pull: 'Pull',
    push: 'Push',
    openItem: 'Open the item',
    impact: 'Impact',
    close: 'Close changes',
    commitNone: 'Commit…',
    emptyStaged: 'Nothing staged yet — + adds an item.',
    sinceStaged: 'changed since staged',
    stagedChip: 'Staged',
    stagedNote: 'Staged — unstage it to take back a field.',
    bothNote: 'Staged, and changed again since: the commit takes the staged version; the newer change is under Changes.',
    collapse: 'Collapse',
    collapseAll: 'Collapse all',
    expandAll: 'Expand all',
    nothingTitle: 'Commit all changes?',
    nothingAsk: (n) => `Nothing is staged, so all ${n} changes would be committed.`,
    dontAsk: 'From now on, commit everything when nothing is staged, without asking',
    dontAskNote: 'Settings → Git turns the question back on. Undo commit takes a commit back.',
    commitAll: (n) => `Commit all ${n}`,
    cancel: 'Cancel',
    linkTitle: 'A link would be broken',
    linkAsk: 'These staged items link to new items that are not staged. In this commit the links would point to nothing:',
    linkRow: (a, b) => `“${a}” → “${b}” (new, not staged)`,
    stageToo: 'Stage them too',
    commitAnyway: 'Commit anyway'
  },
  ar: {
    staged: 'جاهزة للإيداع',
    changes: 'التغييرات',
    stageAll: 'تجهيز الكل',
    unstageAll: 'إلغاء تجهيز الكل',
    discardAll: 'تجاهل الكل',
    stage: 'تجهيز',
    unstage: 'إلغاء تجهيز',
    discard: 'تجاهل تغييرات',
    commit: (n) => `إيداع \u2068${n}\u2069 عناصر جاهزة…`,
    hint: 'تُودَع العناصر الجاهزة وحدها.',
    pull: 'سحب',
    push: 'دفع',
    openItem: 'فتح العنصر',
    impact: 'الأثر',
    close: 'إغلاق التغييرات',
    commitNone: 'إيداع…',
    emptyStaged: 'لا شيء جاهز بعد — ‏+ يضيف عنصرًا.',
    sinceStaged: 'تغيّر بعد تجهيزه',
    stagedChip: 'جاهز',
    stagedNote: 'جاهز للإيداع — ألغِ تجهيزه لاستعادة حقل.',
    bothNote: 'جاهز، ثم تغيّر مجددًا: يأخذ الإيداع النسخة الجاهزة، والتغيير الأحدث تحت «التغييرات».',
    collapse: 'طيّ',
    collapseAll: 'طيّ الكل',
    expandAll: 'فتح الكل',
    nothingTitle: 'إيداع كل التغييرات؟',
    nothingAsk: (n) => `لا شيء جاهز، لذا ستُودَع كل التغييرات (\u2068${n}\u2069).`,
    dontAsk: 'من الآن: أودِع كل شيء دون سؤال عندما لا يكون شيء جاهزًا',
    dontAskNote: 'تعيد الإعدادات ← Git السؤال. ويستعيد «تراجع عن الإيداع» أي إيداع.',
    commitAll: (n) => `إيداع الكل (\u2068${n}\u2069)`,
    cancel: 'إلغاء',
    linkTitle: 'رابط سينقطع',
    linkAsk: 'ترتبط هذه العناصر الجاهزة بعناصر جديدة غير جاهزة. في هذا الإيداع ستشير الروابط إلى لا شيء:',
    linkRow: (a, b) => `«\u2068${a}\u2069» ← «\u2068${b}\u2069» (جديد، غير جاهز)`,
    stageToo: 'تجهيزها أيضًا',
    commitAnyway: 'إيداع على أي حال'
  }
}

const { repo } = gitRepo('mock-staging')
const t = await launch({ openPath: repo, userData: temp('mock-user') })
const { win } = t
try {
  await win.getByRole('button', { name: 'Open repository…' }).click()
  await win.getByRole('button', { name: 'Create requirements folder' }).click()
  await win.locator('.first-run').waitFor()
  const titles = ['Door lock', 'Window lift', 'Seat heating', 'Mirror fold', 'Rain sensor', 'Interior light', 'Horn', 'Wiper speed']
  for (const title of titles) {
    await newItem(win, 'system-requirement')
    await win.getByPlaceholder('Short name of the requirement').fill(title)
    await win.getByRole('button', { name: 'Save', exact: true }).click()
    await win.getByRole('button', { name: 'Saved ✓' }).waitFor()
  }
  gitIn(repo, 'add', '-A')
  gitIn(repo, 'commit', '-q', '-m', 'start')
  // changed afterwards: 6 texts, and two new items
  const dir = join(repo, 'requirements')
  const files = []
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.')) walk(join(d, e.name))
      else if (e.name.endsWith('.md')) files.push(join(d, e.name))
    }
  }
  walk(dir)
  const changeThese = /^title: (Door lock|Seat heating|Mirror fold|Rain sensor|Interior light|Wiper speed)$/m
  for (const f of files) if (changeThese.test(readFileSync(f, 'utf8'))) writeFileSync(f, readFileSync(f, 'utf8').replace(/^title: (.*)$/m, 'title: $1 (changed)'))
  for (const title of ['Lock sensor', 'Child lock']) {
    await newItem(win, 'system-requirement')
    await win.getByPlaceholder('Short name of the requirement').fill(title)
    await win.getByRole('button', { name: 'Save', exact: true }).click()
    await win.getByRole('button', { name: 'Saved ✓' }).waitFor()
  }
  await win.waitForTimeout(1500)
  await win.getByRole('button', { name: /^Changes/ }).first().click()
  const view = win.locator('.compare').first()
  await view.locator('.compare__file').first().waitFor({ timeout: 15_000 })
  await win.waitForTimeout(800)

  /** Dresses the real Changes view. staged = titles in the Staged group; collapsed = how many cards (after the first) are folded. */
  const dress = async (lang, { staged = ['Door lock', 'Seat heating', 'Mirror fold'], collapsed = 2 } = {}) => {
    const x = TX[lang]
    const tx = Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v === 'string'))
    await win.evaluate(
      ({ tx, stagedTitles, collapsed }) => {
        const list = document.querySelector('.compare__files')
        if (!list || list.dataset.mock) return
        list.dataset.mock = '1'
        // round 3: smaller controls (the reviewer's density proposal, as theme variables)
        const st = document.createElement('style')
        st.textContent = `:root{--rm-shape-control-height:28px;--rm-shape-control-height-small:22px}
          .btn{padding:3px 10px}.btn--small{padding:1px 6px}
          .compare__file{padding-block:2px}.compare__card-head{padding-block:3px}.compare__card{margin-block-end:8px}
          .mock-icon{inline-size:26px;block-size:26px;padding:0;display:inline-grid;place-items:center;flex:none}
          .mock-icon svg{inline-size:16px;block-size:16px}`
        document.head.appendChild(st)
        const P = {
          refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
          minus: ['M5 12h14'],
          plus: ['M5 12h14', 'M12 5v14'],
          undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11'],
          external: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
          impact: ['M8 12h2l6-5', 'M10 12l6 5', 'M6 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0', 'M18 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0', 'M18 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0'],
          down: ['m6 9 6 6 6-6'],
          fwd: [document.documentElement.dir === 'rtl' ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'],
          collapseAll: ['m7 20 5-5 5 5', 'm7 4 5 5 5-5'],
          expandAll: ['m7 15 5 5 5-5', 'm7 9 5-5 5 5'],
          close: ['M18 6 6 18', 'm6 6 12 12'],
          branch: ['M6 3v12', 'M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 9a9 9 0 0 1-9 9']
        }
        const svg = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name].map((d) => `<path d="${d}"/>`).join('')}</svg>`
        const iconBtn = (name, label, extra = '') => {
          const b = document.createElement('button')
          b.type = 'button'
          b.className = `btn btn--small mock-icon ${extra}`
          b.innerHTML = svg(name)
          b.setAttribute('aria-label', label)
          b.title = label
          return b
        }
        const base = (t) => t.replace(/ \(changed\)$/, '')
        const titleOf = (el) => (el.querySelector('.compare__name, .compare__detail-title')?.textContent ?? '').trim()
        const rows = [...list.querySelectorAll('li.changes-view__item')]
        const isStaged = (r) => stagedTitles.includes(base(titleOf(r)))
        const stagedRows = rows.filter(isStaged)
        const rest = rows.filter((r) => !isStaged(r))
        // Door lock: staged, then changed again → also in Changes
        const bothRow = stagedRows.find((r) => base(titleOf(r)) === 'Door lock')
        const both = bothRow ? bothRow.cloneNode(true) : null
        const btn = (text, label, extra = '') => {
          const b = document.createElement('button')
          b.type = 'button'
          b.className = `btn btn--small ${extra}`
          b.textContent = text
          if (label) {
            b.setAttribute('aria-label', label)
            b.title = label
          }
          b.style.cssText = 'flex:none;min-inline-size:2em;font-weight:700;padding-inline:6px'
          return b
        }
        const tidy = (r) => {
          r.querySelector('input[type=checkbox]')?.remove()
          r.style.display = 'flex'
          r.style.alignItems = 'center'
          r.style.gap = '4px'
          r.querySelector('.compare__file').style.flex = '1'
        }
        const header = (label, n, buttons) => {
          const h = document.createElement('li')
          h.style.cssText = 'display:flex;align-items:center;gap:6px;padding:10px 8px 4px;font-weight:600;font-size:0.78rem'
          h.innerHTML = `<span role="heading" aria-level="3" style="text-transform:uppercase;letter-spacing:.04em;opacity:.85">${label}</span><span class="chip">${n}</span><span style="flex:1"></span>`
          for (const b of buttons) h.appendChild(b)
          return h
        }
        // Commit at the top of the list (as VS Code)
        const top = document.createElement('li')
        top.style.cssText = 'padding:8px 8px 4px'
        const branchName = document.querySelector('.gitbar__branch-name')?.textContent ?? 'main'
        top.innerHTML = `<div style="display:flex;align-items:center;gap:6px;margin-block-end:8px"><span class="chip" style="display:inline-flex;align-items:center;gap:4px;min-inline-size:0;overflow:hidden" dir="ltr">${svg('branch').replace('<svg', '<svg width="14" height="14"')}<span style="overflow:hidden;text-overflow:ellipsis">${branchName}</span></span><span style="flex:1"></span></div><button type="button" class="btn btn--primary" style="inline-size:100%">…</button><p class="muted" style="margin:6px 0 0;font-size:0.8rem">${tx.hint}</p>`
        const row1 = top.firstElementChild
        row1.appendChild(iconBtn('refresh', tx.pull))
        const pushB = document.createElement('button')
        pushB.type = 'button'
        pushB.className = 'btn btn--small btn--accent'
        pushB.textContent = `${tx.push} 1`
        pushB.title = tx.push
        row1.appendChild(pushB)
        // the top bar's branch / Pull / Push / "not pushed yet" are hidden while the Changes view is open
        const gb = document.querySelector('.gitbar')
        if (gb) {
          gb.querySelector('.gitbar__branch')?.style.setProperty('display', 'none')
          gb.querySelector('.gitbar__sync')?.style.setProperty('display', 'none')
          gb.querySelector('.gitbar__divider')?.style.setProperty('display', 'none')
          for (const b of gb.querySelectorAll('button')) if (/Pull|Push|سحب|دفع/.test(b.textContent ?? '') && !b.closest('.gitbar__ask')) b.style.display = 'none'
        }
        // Close changes: an X icon
        for (const b of document.querySelectorAll('.compare button')) if ((b.textContent ?? '').includes(tx.close)) b.replaceWith(iconBtn('close', tx.close))
        list.prepend(top)
        let at = top
        const hs = header(tx.staged, stagedRows.length, stagedRows.length ? [btn(tx.unstageAll, null)] : [])
        at.after(hs)
        at = hs
        if (!stagedRows.length) {
          const empty = document.createElement('li')
          empty.className = 'muted'
          empty.style.cssText = 'padding:2px 8px 6px;font-size:0.8rem'
          empty.textContent = tx.emptyStaged
          at.after(empty)
          at = empty
        }
        for (const r of stagedRows) {
          tidy(r)
          r.appendChild(iconBtn('minus', `${tx.unstage} ${titleOf(r)}`))
          at.after(r)
          at = r
        }
        const changeRows = both ? [both, ...rest] : rest
        const hc = header(tx.changes, changeRows.length, [btn(tx.discardAll, null, 'btn--danger-outline'), btn(tx.stageAll, null)])
        hc.style.marginBlockStart = '8px'
        at.after(hc)
        at = hc
        for (const r of changeRows) {
          tidy(r)
          if (r === both) {
            const note = document.createElement('span')
            note.className = 'chip'
            note.textContent = tx.sinceStaged
            note.style.cssText = 'font-size:0.72rem;flex:none'
            r.querySelector('.compare__file').after(note)
          }
          r.appendChild(iconBtn('undo', `${tx.discard} ${titleOf(r)}`))
          r.appendChild(iconBtn('plus', `${tx.stage} ${titleOf(r)}`))
          at.after(r)
          at = r
        }
        // the top bar: no Commit… and no Discard all there any more; the old "All" tick box goes
        document.querySelector('[aria-controls="commit-panel"]')?.remove()
        for (const b of document.querySelectorAll('.compare button')) if (/Discard all changes|كل التغييرات/.test(b.textContent ?? '') && !b.closest('.compare__files')) b.remove()
        for (const l of document.querySelectorAll('.compare label')) if (l.querySelector('input[type=checkbox]') && !l.closest('.compare__files') && (l.textContent ?? '').trim().length <= 6) l.remove()
        // the right side: same order as the list, fold buttons, Collapse all / Expand all, no whole-item discard
        const diffs = document.querySelector('.compare__diffs')
        const cards = [...diffs.querySelectorAll('.compare__card')]
        const order = (c) => (stagedTitles.includes(base(titleOf(c))) ? 0 : 1)
        cards.sort((a, b) => order(a) - order(b))
        const bar = document.createElement('div')
        bar.style.cssText = 'display:flex;justify-content:flex-end;gap:6px;padding:0 0 6px'
        bar.append(iconBtn('collapseAll', tx.collapseAll), iconBtn('expandAll', tx.expandAll))
        diffs.prepend(bar)
        let after = bar
        cards.forEach((c, i) => {
          after.after(c)
          after = c
          const head = c.querySelector('.compare__card-head')
          for (const b of head.querySelectorAll('button')) if (/Discard this item|إهمال تغييرات هذا العنصر/.test(b.textContent ?? '')) b.remove()
          const fold = i >= 1 && i <= collapsed
          const f = iconBtn(fold ? 'fwd' : 'down', `${tx.collapse} ${titleOf(c)}`)
          f.setAttribute('aria-expanded', String(!fold))
          f.style.border = 'none'
          f.style.background = 'transparent'
          head.prepend(f)
          for (const b of head.querySelectorAll('button')) {
            const t = b.textContent?.trim()
            if (t?.includes(tx.openItem)) b.replaceWith(iconBtn('external', tx.openItem))
            else if (t?.includes(tx.impact)) b.replaceWith(iconBtn('impact', tx.impact))
          }
          if (order(c) === 0) {
            const chip = document.createElement('span')
            chip.className = 'chip'
            chip.textContent = tx.stagedChip
            head.querySelector('.compare__detail-title').after(chip)
            for (const b of c.querySelectorAll('button')) if (!b.closest('.compare__card-head')) b.remove()
            const note = document.createElement('p')
            note.className = 'muted'
            note.style.cssText = 'margin:6px 12px 0;font-size:0.8rem'
            note.textContent = base(titleOf(c)) === 'Door lock' ? tx.bothNote : tx.stagedNote
            head.after(note)
          }
          if (fold) for (const el of [...c.children]) if (el !== head) el.style.display = 'none'
        })
      },
      { tx, stagedTitles: staged, collapsed }
    )
    // the commit button's text needs the count: set it afterwards (functions cannot go into the page)
    await win.evaluate(
      ({ text }) => {
        const top = document.querySelector('.compare__files > li button.btn--primary')
        if (top) top.textContent = text
      },
      { text: staged.length ? x.commit(staged.length) : x.commitNone }
    )
  }

  const dialog = async (kind, lang) => {
    const x = TX[lang]
    const spec =
      kind === 'nothing'
        ? { title: x.nothingTitle, body: `<p>${x.nothingAsk(8)}</p><label style="display:flex;gap:8px;align-items:flex-start;margin-block-start:10px"><input type="checkbox" style="margin-block-start:3px"> <span>${x.dontAsk}<br><span class="muted" style="font-size:0.8rem">${x.dontAskNote}</span></span></label>`, buttons: [[x.commitAll(8), ''], [x.cancel, 'btn--primary']], focus: 1 }
        : { title: x.linkTitle, body: `<p>${x.linkAsk}</p><ul style="margin:6px 0 0;padding-inline-start:20px"><li>${x.linkRow('Door lock (changed)', 'Lock sensor')}</li></ul>`, buttons: [[x.stageToo, 'btn--primary'], [x.commitAnyway, ''], [x.cancel, '']], focus: 0 }
    await win.evaluate((s) => {
      document.getElementById('mock-dialog')?.remove()
      const m = document.createElement('div')
      m.id = 'mock-dialog'
      m.className = 'modal'
      m.innerHTML = `<div class="modal__panel modal__panel--narrow" role="alertdialog" aria-modal="true" aria-labelledby="mock-t"><header class="modal__header"><h2 id="mock-t">${s.title}</h2></header><div class="modal__body">${s.body}</div><footer class="modal__footer" style="gap:8px">${s.buttons.map(([b, c]) => `<button type="button" class="btn ${c}">${b}</button>`).join('')}</footer></div>`
      document.body.appendChild(m)
      m.querySelectorAll('footer button')[s.focus].focus()
    }, spec)
  }
  const closeDialog = () => win.evaluate(() => document.getElementById('mock-dialog')?.remove())
  const shot = (name) => win.screenshot({ path: join(out, `${name}.png`) })
  const reopen = async (name) => {
    // the dressed Close is a picture of a button: the Changes tab closes the view
    await win.evaluate(() => document.querySelectorAll('.gitbar [style*="display: none"]').forEach((e) => e.style.removeProperty('display')))
    if (await win.locator('.compare').count()) {
      await win.getByRole('button', { name: /^(Changes|التغييرات) \(/ }).first().click()
      await win.locator('.compare').waitFor({ state: 'detached' })
    }
    // the top bar's git controls come back when the view is closed
    await win.evaluate(() => document.querySelectorAll('.gitbar [style*="display: none"]').forEach((e) => e.style.removeProperty('display')))
    await win.getByRole('button', { name }).first().click()
    await win.locator('li.changes-view__item').first().waitFor({ timeout: 15_000 })
    await win.waitForTimeout(600)
  }
  const settings = async (fn) => {
    // the dressed Close is a picture of a button: the Changes tab closes the view
    await win.evaluate(() => document.querySelectorAll('.gitbar [style*="display: none"]').forEach((e) => e.style.removeProperty('display')))
    if (await win.locator('.compare').count()) {
      await win.getByRole('button', { name: /^(Changes|التغييرات) \(/ }).first().click()
      await win.locator('.compare').waitFor({ state: 'detached' })
    }
    await win.getByRole('button', { name: 'Settings and diagnostics' }).click()
    // the Back button is found before a language switch renames it
    const back = await win.getByRole('button', { name: 'Back', exact: true }).first().elementHandle()
    await fn()
    await back.click()
    await win.waitForTimeout(600)
  }
  const openChanges = async (name) => {
    // the top bar's git controls come back when the view is closed
    await win.evaluate(() => document.querySelectorAll('.gitbar [style*="display: none"]').forEach((e) => e.style.removeProperty('display')))
    await win.getByRole('button', { name }).first().click()
    await win.locator('li.changes-view__item').first().waitFor({ timeout: 15_000 })
    await win.waitForTimeout(600)
  }

  // light, English
  await dress('en')
  await shot('1-changes-light')
  await dialog('link', 'en')
  await shot('3-link-warning-light')
  await closeDialog()
  await reopen(/^Changes \(/)
  await dress('en', { staged: [], collapsed: 0 })
  await dialog('nothing', 'en')
  await shot('2-nothing-staged-light')
  await closeDialog()
  // the view closed: branch and the pull icon are back in the top bar; Push lives only in the Changes view
  await win.getByRole('button', { name: /^Changes \(/ }).first().click()
  await win.locator('.compare').waitFor({ state: 'detached' })
  await win.evaluate(() => {
    const gb = document.querySelector('.gitbar')
    gb.querySelectorAll('[style*="display: none"]').forEach((e) => e.style.removeProperty('display'))
    for (const b of gb.querySelectorAll(':scope > button')) {
      const t = b.textContent?.trim() ?? ''
      if (t === 'Pull') {
        b.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>'
        b.setAttribute('aria-label', 'Pull')
        b.title = 'Pull'
        b.style.cssText = 'inline-size:28px;block-size:28px;padding:0;display:inline-grid;place-items:center'
      }
      if (t === 'Push') b.style.display = 'none'
    }
    gb.querySelector('.gitbar__sync')?.style.setProperty('display', 'none')
  })
  await shot('8-top-bar-view-closed')
  await win.evaluate(() => {
    const gb = document.querySelector('.gitbar')
    for (const b of gb.querySelectorAll(':scope > button')) {
      if (b.getAttribute('aria-label') === 'Pull') {
        b.textContent = 'Pull'
        b.removeAttribute('aria-label')
        b.style.cssText = ''
      }
      b.style.removeProperty('display')
    }
    gb.querySelector('.gitbar__sync')?.style.removeProperty('display')
  })
  // dark
  await settings(async () => {
    await win.getByRole('navigation', { name: 'Settings and help' }).getByRole('button', { name: 'Appearance' }).click()
    await win.getByRole('radiogroup', { name: 'Colour theme' }).getByRole('radio', { name: 'Dark' }).click()
  })
  await openChanges(/^Changes \(/)
  await dress('en')
  await shot('4-changes-dark')
  await dialog('nothing', 'en')
  await shot('5-nothing-staged-dark')
  await closeDialog()
  // Arabic, light
  await settings(async () => {
    await win.getByRole('radiogroup', { name: 'Colour theme' }).getByRole('radio', { name: 'Light' }).click()
    await win.getByRole('combobox', { name: 'Language' }).selectOption('ar')
  })
  await openChanges(/التغييرات \(/)
  await dress('ar')
  await shot('6-changes-arabic')
  await dialog('link', 'ar')
  await shot('7-link-warning-arabic')
  console.log(`Mockups written to ${out}`)
} catch (e) {
  await win.screenshot({ path: join(out, 'debug.png') })
  throw e
} finally {
  await t.app.close()
}
