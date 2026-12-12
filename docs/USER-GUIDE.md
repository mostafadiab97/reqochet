# reqochet — User Guide

Matches reqochet 1.0.5 · December 2026 · *reqochet was called ReqMan until version 0.15. The development tool is named reqochet; the release tool is reqochet — they work the same.*

reqochet is a Windows desktop application for writing, structuring and tracing requirements. Every requirement is a
small text file in your project's own Git repository, so requirements get the same history, branches, reviews and
backups as your code. reqochet shows those files the way a requirements tool should: a numbered tree, attributes,
traceability links, suspect links, and requirement-by-requirement change control. No server, no database, no user
accounts — who may read or change requirements is decided by your GitHub repository's permissions.

---

## Contents

1. [Quick start (15 minutes)](#1-quick-start-15-minutes)
2. [Ideas you need to know](#2-ideas-you-need-to-know)
3. [The window](#3-the-window)
4. [Writing and structuring requirements](#4-writing-and-structuring-requirements)
5. [Finding: search, filters, columns](#5-finding-search-filters-columns)
6. [Traceability: links and suspect links](#6-traceability-links-and-suspect-links)
7. [Fields and item types](#7-fields-and-item-types)
8. [Sharing your work: changes, commit, push, pull](#8-sharing-your-work-changes-commit-push-pull)
9. [History and comparing versions](#9-history-and-comparing-versions)
10. [Branches](#10-branches)
11. [Import and export (Excel, ReqIF, CSV, Markdown)](#11-import-and-export)
12. [Problems panel](#12-problems-panel)
13. [Settings](#13-settings)
14. [Setting up a team](#14-setting-up-a-team)
15. [File format reference](#15-file-format-reference)
16. [What reqochet can do — specification](#16-what-reqochet-can-do--specification)
17. [Troubleshooting and questions](#17-troubleshooting-and-questions)
18. [Keyboard shortcuts](#18-keyboard-shortcuts)
19. [Coming from DOORS or Jama?](#19-coming-from-doors-or-jama)

---

## 1. Quick start (15 minutes)

### 1.1 What you need

- A Windows 11 PC (Windows 10 is planned). No administrator rights are needed.
- **Git for Windows** (free): <https://git-scm.com/download/win>. Without Git reqochet still edits requirements, but
  cannot commit, share, branch or keep history — the start screen says so.
- Your project's Git repository on your PC: your team's GitHub repository, cloned (GitHub Desktop, or
  `git clone <address>` in a terminal). To start from nothing, use **New project from a file…** (1.3) — it creates the
  folder and the Git repository for you. A plain folder that is not a Git repository opens too, with a warning, but
  without history or sharing.

### 1.2 Install

1. Open the reqochet **releases page** — your team lead gives you the link; in an installed reqochet it is under
   **⚙ → Environment → Releases page on GitHub** (opens your browser; the button next to it, *Go back to an
   earlier version…*, installs an older version from inside reqochet — §13).
2. Under the newest version → **Assets**, download `reqochet-Setup-<version>.exe` (`reqochet-Setup-<version>.exe` for the development tool) (or the `.zip` if your browser blocks
   `.exe` files — extract it, then run the `.exe`).
3. Run it. Windows may say *"Windows protected your PC"* because the installer is not yet code-signed: click
   **More info → Run anyway**. reqochet installs for your user and opens.
4. reqochet updates itself: when a newer version is published it downloads it in the background and offers
   **Restart and update**.

### 1.3 Open your project

On the start screen:

- **Open repository…** — choose the folder of your project's Git clone. If it has no requirements yet, reqochet
  offers **Create requirements folder**: it creates `requirements/` with default item types (system, software,
  hardware, interface requirement, test case, …), fields (Status, Priority, Owner, Tags) and link types (refines,
  verifies, satisfies, …). You can change all of them later.
- **New project from a file…** — start from an Excel, CSV or ReqIF file (for example an export from DOORS or Jama):
  reqochet creates the folder and the Git repository and imports the file as the first commit (see 11).

### 1.4 Write your first requirements

1. **+ New item** (in the bar above the table) → choose a type, e.g. *Heading / Information* for a chapter, then *System Requirement*.
2. Type a **Title** and the **Text** ("The system shall…") in the editor on the right, then **Save**.
3. To put an item under another one: select the parent, then **+ Child…** at the bottom of the editor — or drag a row
   onto another row.
4. Outline numbers (1, 1.1, 1.2.3) are calculated by themselves.

### 1.5 Link two requirements

1. Select a test case (or a software requirement).
2. In the editor → **Links** → **+ Add link** → choose the link type (e.g. *verifies*) and the target requirement.
3. The table's **Links** column shows → for outgoing and ← for incoming links.

### 1.6 Share: commit and push

1. Click **Changes** in the top bar: every requirement you changed is listed, field by field, old and new side by side.
   When it says **+ settings**, the project settings changed too (item types, fields, link types, coverage rules in
   `schema.yaml`); they are listed as their own rows.
2. **Stage** what should go into the commit (1.0.6, like VS Code): **+** beside an item (or **Stage all**) moves it to
   **Staged**. Only staged items are committed.
3. Click **Commit N staged…** at the top of the list. A small window opens and lists what goes in: write a one-line
   summary ("Add door lock requirements"), optionally details below it, and click **Commit**. With nothing staged the
   button says **Commit…** and asks first whether to commit everything. Changed your mind before pushing? **Undo
   commit** under the button takes it back; the changes come back staged.
4. Click **Push** at the top of the list (it is there only while something is not pushed): your colleagues get the
   change with **Pull** (the two-arrows button). (Or use **Commit and push** in the commit window.)

A new project with no remote shows **Publish to a Git host…** instead of Pull and Push: create an empty repository on
GitHub, GitLab, Azure DevOps or Bitbucket (no README), paste its address and click **Publish**. Which hosts work:
`docs/guides/git-hosts.md`.

### 1.7 If something goes wrong

**⚙ (Settings) → Diagnostics → Report a problem**: describe what happened and click **Save report…**; send the saved file to the
person who supports reqochet in your team. Nothing is sent by itself.

---

## 2. Ideas you need to know

![Where your requirements live: one folder per document, one file per requirement, shown as a numbered tree](images/guide/files.svg)

| Idea | What it means in reqochet |
| --- | --- |
| **Repository** | Your project's Git folder. reqochet works inside its `requirements/` folder and never touches your code. |
| **Document** | A specification: one folder under `requirements/` (e.g. `requirements/System/`). A repository can hold several; each has its own tree and numbers. Pick it above the table, or **All documents**. |
| **Item** | One requirement, heading, test case, risk… — one file `requirements/<document>/<ID>.md`. |
| **ID** | `REQ-K7Q3XMB`: random, so two people (or two branches) never create the same ID. IDs never change — except a copied file, which gets a new ID with **Give the copy a new ID** (Problems panel). |
| **Item type** | What kind of item it is (system requirement, test case, heading…). Headings / information are not counted as requirements. |
| **Fields** | Attributes such as Status, Priority, Owner, Tags — defined by the team (see 7). |
| **Tree and outline numbers** | Every item has a parent and a position; numbers like 2.3.1 are calculated, never stored. |
| **Link** | A typed relation from one item to another (*verifies*, *refines*…). Stored on the source item only. |
| **Suspect link** | A link whose target changed meaning (type, title or text) since the link was last confirmed. Someone should check it still holds. |
| **Uncommitted change** | Saved on your PC, not yet recorded in Git. Only you see it. |
| **Commit / Push / Pull** | Record your changes in Git / send them to your Git host / get your colleagues' changes. |
| **Branch** | A separate line of work (e.g. a change request) that can later be brought into `main`. |

Saving and committing are different on purpose: **Save** writes the file; **Commit** records a set of saved changes
with a message; **Push** shares them.

---

## 3. The window

| Area | What is there |
| --- | --- |
| **Top bar** | Repository name and ✕ (close), branch button ⎇, **Pull** (two arrows, with the number of commits to get), **Changes**, **Versions**, **Traceability**; Push is in the Changes view (1.0.6), and while that view is open the branch and Pull sit at the top of its list, ⚙ Settings. Language and colours: **Settings → Appearance** (and on the start screen). The Versions and Traceability buttons can be turned off in **Settings → Features**. |
| **Bar above the table** (0.23) | The **document button** (name, number of items, arrow — its menu lists the documents and holds New document, Rename, Merge into and Delete), the search box, the **outline** button (Expand all / Collapse all), **Filters** (funnel, with a count), **View** (rows with text or one line, the columns, Edit fields…, Edit types…), **More** (⋯: Import…, Export…) and **+ New item**. Hover or focus any icon to see its name and shortcut. The whole bar is one Tab stop: ← → move along it. |
| **Table** | One row per item, in document order; the small arrow before a title opens a branch of the tree; numbers in the title show how many children. With **View → Rows: title and text** (the default), the main column reads like a document: every item shows its title in bold and its whole text below (a heading's title is set larger), and each row is as tall as it needs to be. **Rows: one line per item**: one line per item, and the **Text** column shows the start of the text. |
| **Editor (right)** | Details (title, type, fields, parent, text, links) and **History**; Save, ↑ ↓ (move), + Child…, Delete. The text is edited formatted (1.1.0), with a formatting bar and a **Source** switch. Drag the left edge to make the editor wider. |
| **Status bar** | Number of items, problems found (click to see them, grouped by kind), how many rows are chosen, what the table is filtered by (✕ clears it), the time of your last pull. |
| **Floating messages** | Results of Git actions under the top bar: green frame = done, red = problem, blue = nothing to do. Success messages close by themselves. A question (e.g. "pull first?") opens under the buttons; Esc closes it. |

---

## 4. Writing and structuring requirements

- **Create:** **+ New item** opens a small panel: choose the **type** and the **place** — **Below the selected item**
  (the default, at its level), **Inside the selected item** (as a child) or **At the end** — then **Create**; with nothing
  selected it goes at the end. **+ Child…** in the editor, or the row menu (right-click, Menu key or Shift+F10),
  adds under the selected item.
- **Edit:** select a row, change anything in the editor, **Save**. Leaving an item with unsaved changes asks first.
  If a colleague's newer version arrived meanwhile, reqochet refuses to overwrite it and tells you.
- **Move:** drag a row onto another row (it becomes the last child, with everything below it) or into the space between
  rows; or use ↑ ↓ in the editor. Choose several rows (Ctrl/Shift + click) to move them together — they keep their
  order.
- **Delete:** **Delete** in the editor. Links to the deleted item are shown and removed with it.
- **Right-click a row:** open it, add a child, **Duplicate**, delete, or export it (and the items below it); with
  several rows chosen, **Change the N chosen items…** or export all of them.
- **Duplicate** (0.27.0): a copy goes right below the item with a new ID — title, type, text and fields. Links are
  **not** copied (nobody has checked them for the copy), and fields that have a default value (like Status → Draft)
  start at it; unknown header keys of the original are not copied. An item with items
  below it asks whether to copy those too; they keep their shape under the copy.
- **Change many items at once** (0.27.0): choose rows with Ctrl/Shift + click, right-click → **Change the N chosen
  items…**, pick the type or a field and the new value. For a list field (Tags) you can add words, remove words or
  replace the list; an empty value clears a field. Each item is checked on its own: one the change would make invalid,
  or whose file changed meanwhile, is skipped and listed. Nothing is committed — review or discard under **Changes**.
- **Rows: title and text** (View) shows the text of every item, headings included.
- **Templates** (0.28.0): a new item starts with its type's starting text (in projects created with 0.28.0 or later a
  new Test Case starts with *Preconditions / Steps / Expected result*; older projects add their own). Set or change it under **View → Edit types… → Starting text**. A template can also
  give field values (in `schema.yaml`: `template: { text: "…", fields: { verification-method: Test } }`).
- **Writing help** (0.28.0): **Insert a pattern** above the text adds a sentence pattern (*When <trigger>, the <system>
  shall <response>.*, a user story …) in the window's language. Under the text, yellow hints point out vague words
  (*fast*, *user-friendly*, *etc.* …), a requirement without *shall*, *shall* twice in one sentence, and the passive
  voice. They are suggestions and never stop a save. The English defaults apply only to English text; a team writing
  in another language sets its own words in `schema.yaml`:
  `writing: { requirementWord: muss, vagueWords: [schnell, ausreichend] }` (or `writing: { hints: false }`). The text
  box also checks spelling with the languages Windows has installed.
- **Expand / collapse:** the outline button in the bar; ▸ on a row.
- **Formatting the text** (1.1.0): click into the Text and a bar appears — bold (Ctrl+B), italic (Ctrl+I), underline
  (Ctrl+U), strikethrough, highlight, text colour (the theme's colours), paragraph style (normal, headings 1–3), lists,
  checklist, quote, code, code block, link, **@** (a reference to another item), **Picture**, **Table** and **Insert**
  (equation, equation on its own line, diagram). Alt+F10 moves to the bar, the arrow keys move inside it, Esc goes back
  to the text. **Source** shows the text as it is stored (Markdown); a change there shows formatted when you switch
  back. Each paragraph runs in its own direction, so Arabic and English mix in one text.
- **Your file changes only where you edit:** opening an item never writes it; editing one paragraph changes only that
  paragraph's lines in the file. A part the editor cannot show (an HTML tag it does not know, a comment, a footnote) is
  kept exactly as written in a grey block — change it in **Source**.
- **@ references:** type `@` and a few letters of an ID or title, choose with ↑ ↓ and Enter. The reference shows the
  other item's current title (it follows renames) and opens it on a click. In the file it is a plain Markdown link whose words and address are the item's ID (readable on GitHub). It is
  not a traceability link (no suspect marks, not in coverage).
- **Pictures:** paste a screenshot, drop a picture file or use **Picture**. Each picture is a file in
  `requirements/attachments/<ID>/` (PNG, JPEG, GIF or WebP); above 5 MB reqochet asks first, above 25 MB it refuses.
  In **Changes** a picture belongs to its item — staging, committing and discarding the item take it along. Deleting an
  item asks whether to delete its pictures too. Pictures from the web are not loaded.
- **Tables:** **Table → Insert a table**, Tab moves to the next cell; rows and columns, header row, **Merge cells**
  (select cells with Shift+click) and **Split cell**. A plain table is stored as a Markdown table; one with merged cells
  as a small HTML table — both show on GitHub.
- **Equations and diagrams:** `$E = mc^2$` in a line, `$$ … $$` on lines of their own (click an equation to change it);
  a ```` ```mermaid ```` code block shows its diagram above the code. A dollar amount such as "between $5 and $10" stays
  text.
- **Pasting** from Word or a web page keeps bold, italic, lists, headings, tables and pictures, and drops fonts, sizes
  and colours.
- **Tidy all texts** (**More** → **Tidy all texts**, once per project): puts every text into the editor's form by
  reqochet's own fixed rule, so that later edits change only the lines you edit. Words, links and pictures stay;
  a text the rule cannot keep exactly is left as it is and counted. Links that were up to date stay up to date. Nothing
  is committed — review the result in **Changes** (**Discard all** takes it back).

---

## 5. Finding: search, filters, columns

- **Saved views** (0.28.0, the bookmark button in the bar): **Save the current view…** keeps the document, search,
  filters, sort, columns and row style under a name — **only for me** (on this PC) or **for the team** (in
  `requirements/.reqochet/views.yaml`; it travels with commit and push, like any change). Choose a view in the same menu
  to set the table up that way again; **Delete a view…** removes one.
- **Search:** type words, an ID or part of a title in the search box — best matches first, across IDs, titles and
  text. While searching, the list is flat; clear the search to see the tree again.
- **Filters** (button shows how many are active): type, status, priority and other choice fields, and **Links** (items
  without links, items with suspect links, **Incomplete** items). While a filter is on, an orange **Clear filters**
  button next to Filters shows all items again.
- **Columns:** show and hide columns in the **View** menu; move a column by dragging its header in the table (or its
  row in the menu); drag a column edge to change its width. No. and Title always come first. Remembered on your PC.
- **All documents:** each document is a group with its name and item count; click the group to fold or unfold it.

---

## 6. Traceability: links and suspect links

![A link turns suspect when the item it points to changes, until someone keeps or removes it](images/guide/suspect.svg)

- **Add a link:** editor → Links → **+ Add link** → type and target. The link is stored in the source item's file.
- **Both directions:** the target shows the reverse name (*verified by*, *refined by*…).
- **Suspect links:** when you save a change to an item's type, title or text, reqochet lists every item that links to it:
  **Keep** (still holds), **Unlink**, or **Decide later** (the link stays marked ⚠ in the table and editor until
  someone confirms it). Changes to status, owner, order or links do not make links suspect.
- **Find them:** Filters → Links → *suspect* lists every item with a suspect link.
- **Broken links** (target missing, e.g. deleted on another branch) appear in the problems panel (12).

### Coverage, matrix and impact (0.20.0)

- **Coverage rules** say what a complete project looks like, e.g. *every System Requirement is verified by at least 1
  Test Case*. They are stored in `requirements/.reqochet/schema.yaml` and shared through Git, so the whole team sees the
  same gaps. New projects start with a starter set; an older project is asked once (**Add the rules** / **No rules**).
  Change them in **Traceability → Edit rules…** (or View → Edit types… → **Rules**): item type, direction
  (*other items link to it* / *it links to other items*), link type, from which type, *at least* how many, and a level.
  reqochet only **warns** — nothing is ever blocked; the level *error* is for a planned automatic check on GitHub.
  Items with status *Obsolete* are not counted, on either end; links count across documents.
- **Coverage gaps** — items that break a rule — show a small amber **●** next to their title, a count in the status bar, a
  group in the Problems panel and a filter (**Filters → Coverage gaps**).
- **Traceability** (top bar) opens a full-width view, following the document you picked (with several documents it
  has its own document picker; the table follows the choice):
  - **Coverage**: each rule with *x of y covered* and a bar; open its gaps, click one to open it, or **Show the gaps
    in the table** (the table then offers **← Back to Traceability**).
  - **Matrix**: rows = items of one type (they follow the table's filter), columns = the items of another type linked
    to them, a dot where they are linked (⚠ when the link is suspect), rows without any link marked. Very wide matrices
    are shown as a list. **Export Excel** writes the whole grid.
- **Impact** (editor tab, or the **Impact** button on a change in Changes): everything that depends on the item, all
  levels down — items linked to it (verifies, refines, implements, mitigates…; *relates to* does not count) and the
  items below it — so you see what a change may affect.

---

## 7. Fields and item types

- **View → Edit fields…** opens the team's fields: add a field (text, choice with options, list), rename it,
  reorder, set a default, remove it. Saving changes `requirements/.reqochet/schema.yaml`, which travels to the whole team
  with the next push. Removing a field never deletes values already in the files.
- **View → Edit types…** opens the item types and link types: add a type, rename it, change its short name
  (shown in the table) and whether it is a **heading** (not counted as a requirement). A type can be removed only when
  nothing uses it — the window shows how many items or links do.
- **Required fields** (per item type, in the same window): an item of that type without them is still saved, but
  marked **incomplete** (a warning in the editor); **Filters → Incomplete** lists them.
- **Documents** (the bar above the table): **New document…** makes a folder under `requirements/`; **Rename…**
  renames it in one commit (every item keeps its history). A project made before 0.17 keeps its items in a folder
  called `items` and is offered a real name the same way. An item and its parent are always in the same document;
  the numbers start at 1 in each document.

---

## 8. Sharing your work: changes, commit, push, pull

![Your daily round: Pull, edit and save, look at Changes, Commit, Push](images/guide/daily.svg)

### Changes view

**Changes** shows your **uncommitted changes** like a pull request on GitHub: the changed requirements are listed on
the left (added, changed, moved, deleted), and on the right every change follows the next in one scrolling list —
fields before → after, text side by side with the changed words marked, links added/removed, and which links became
suspect. Click an item on the left to jump to its change; the left list follows as you scroll. The same layout is used
for every comparison (what a pull brought in, two versions, a branch); there **Export CSV** and **Export Markdown**
sit at the top next to **Close changes**.

- **The Git area at the top of the list (1.0.6):** the branch, **Pull** (two arrows; a number when there is something
  to get) and **Push** (only while something is not pushed). While the Changes view is open they are not in the top
  bar; when it is closed, the branch and Pull are back up there.
- **Staging, like VS Code (1.0.6):** two groups. **Staged** — what the next commit takes; **−** (or Space on the row)
  takes an item out again, **Unstage all** takes all. **Changes** — what is not staged; **+** (or Space) stages an item,
  **Stage all** stages all. Staging is Git's own: it stays after closing the view or the app, and matches the command
  line. ↑ / ↓ move through the rows. An item changed again after staging is in both groups ("changed since staged"):
  the commit takes the staged version.
- **Discard:** **↶** beside an item in **Changes** throws its unstaged changes away (asks once); **Discard all** in the
  group's header does it for all. A staged item has no discard — unstage it first; an item in both groups goes back to
  its staged version. On the right, **↶** beside a field, the text or a link takes back just that part (not for staged
  items).
- **Commit N staged… (1.0.6):** opens the commit window: what goes in, a one-line summary, optional details (they
  become the body of the commit message; Ctrl+Enter commits from there too), **Author: …** with **Change…** (sets it
  for this repository only), then **Commit N files** or **Commit N files and push**. Esc or × closes it; what you typed
  stays. Only the `requirements/` folder is committed — never your code. With nothing staged it asks **Commit all
  changes?** (Cancel is the default; "From now on…" commits everything without asking — Settings → Environment →
  Committing turns the question back on). A staged item that links to a new item that is not staged gets **A link
  would be broken** with **Stage them too**.
- **Undo commit:** under the Commit button while your last commit is not pushed yet. It asks once, then takes the
  commit back: its changes come back staged, nothing is lost. A pushed commit is never touched.
- **The right side** follows the list's order (staged first). **▾** in an item's header folds it to the header
  (**Collapse all / Expand all** above the first item); a folded item opens again when it changes or when you pick it
  in the list. The arrow-out-of-a-box button opens the item. When a change makes links to it suspect, the note says so
  with **Show them** (opens the item on its Impact tab).
- **The bar at the top:** what to show, the **Added / Changed / Deleted** filters, **Links** (the changed links
  instead of the items), the filter box, **Export** (compared versions) and **×** (close). The button at the start of
  the bar hides or shows the list; drag the line beside the list (or use ← → on it) to make it wider. Both are
  remembered.
- **Scripts of a project (Git hooks, 1.0.5):** reqochet asks before running a project's Git hooks — the first time you
  commit, push or pull in a project that has them, and again when they change. **Run them**, **Don't run them in
  reqochet** (your own Git program still runs them) or **Show me the scripts**. The answer is kept on this PC, never in
  the repository. The home screen shows a badge beside such a project (**Scripts on / off / ask**); click it, or use
  Settings → Privacy and access, to change the answer.

### Push

**Push** sends your commits to your Git host (GitHub, GitLab, Azure DevOps, Bitbucket — `docs/guides/git-hosts.md`). If colleagues pushed first, reqochet offers to pull first. A project with no remote yet shows **Publish to a Git host…** instead: create an empty repository on your host (no README), paste its address, click **Publish**.

### Pull — with decisions per requirement

**Pull** brings your colleagues' commits. reqochet combines both sides **field by field**: if you changed the priority and
a colleague changed the text of the same requirement, both are kept automatically. Only when you both changed the
**same field** of the same requirement, a window shows both versions side by side: click the one to keep (it gets a
frame and a ✓), or choose **Write it myself**. Nothing changes until you click **Finish the pull**.

---

## 9. History and comparing versions

- **History tab** of an item: every commit that changed it — who, when, message — and what changed.
  **Restore this version** (0.27.0) on an older entry brings back its title, type, text and fields; the item keeps its
  place and its links. It becomes an uncommitted change: review it under **Changes**, where **Discard** takes it back.
- **Changes → Show:** uncommitted changes; *what the last pull brought in*; *what a branch would bring in*; or any two
  versions. Each can be exported as CSV or Markdown for a review record.

### Baselines and the branch history

The **Versions** button in the top bar opens two lists:

- **Baselines** — a baseline is a named, fixed version of the requirements, for a review, a delivery or a release
  (e.g. `SRS-1.0`). **New baseline…** asks for a name and a note and marks the latest commit of your branch. If you
  have uncommitted changes, it asks first: **Commit first, then make the baseline** (they become part of it) or
  **Baseline without them**. A new baseline shows *not pushed yet* and goes to GitHub with your next **Push** (the
  Push button is highlighted meanwhile). Behind the scenes it is a Git tag `baseline/<name>`, so every Git tool sees it.
- **History** — the commits of the current branch, newest first, 100 at a time; search by a word of the message or by
  a commit ID. For each commit (and each baseline):
  - **Open read-only** — the whole table shows that version: tree, filters, search, columns and export work as usual,
    under a coloured bar *Viewing … (read-only)*. Nothing can be changed and no Git action runs meanwhile; your folder
    stays as it is. **Back to now** returns to today's items.
  - **Compare with now** — opens Changes with that version against your working folder.
  - **Make baseline…** — a baseline at that older commit.
  - **New branch here…** — a branch that starts at that commit (to fix an older version); switch to it with the
    branch button when you want to work there. reqochet never moves your folder to an old commit, so no work can
    end up outside a branch.

---

## 10. Branches

Click the branch button **⎇ main ▾**:

- **Click a branch name** to switch to it. With uncommitted changes, reqochet asks: **Commit it first**, **Move it to** *(the branch)*,
  or **Discard it**.
- **Create and switch:** type a name at the bottom (e.g. `cr/door-lock-timeout`).
- **Compare with…** a branch: see what it would change, requirement by requirement, before taking it — like a pull
  request.
- **Bring in changes from…** a branch: its changes arrive in your current branch as **uncommitted changes** to review, keep
  (Commit) or discard. Nothing is committed for you.
- **🗑 Delete** a branch on this PC (never on GitHub). A branch whose work exists nowhere else asks twice.
- Many branches: a search box appears; the list scrolls.

---

## 11. Import and export

### Import (Excel, CSV, ReqIF)

**Import…** (or **New project from a file…** on the start screen):

1. **File** — choose an `.xlsx`, `.csv` or `.reqif`/`.reqifz` file (ReqIF = the exchange format of DOORS, Jama,
   Polarion and other tools).
2. **Columns** — reqochet maps columns to fields by their names (ID, Type, Title, Description, Status, Parent, Verified
   By…); change any mapping. Rows without a type get the type you choose.
3. **Check and import** — new / updated / unchanged rows and any problems are listed before anything is written.

Imported items appear as **uncommitted changes** to check in Changes before you commit (a new project gets them as its
first commit). Importing the same file again later updates the items imported from it. Word files are not imported
(decided: their structure cannot be read reliably).

### Export

**Export…** (or right-click rows): all items or only the current search/filter result, in document order, with the
columns of the table plus hierarchy, full text and links if ticked. Formats:

| Format | For |
| --- | --- |
| Word (.docx) | a document to review, sign or send — title page, contents, one heading per item (numbered by the hierarchy), its fields in a small table, its text; optionally a traceability table |
| PDF | the same document, ready to print (A4, page numbers) |
| Web page (.html) | one file that opens in any browser — contents, links between items, a search box; nothing is loaded from the internet |
| Excel (.xlsx) | people; rows grouped by the hierarchy, titles indented |
| ReqIF (.reqif) | DOORS, Jama, Polarion and other RM tools — hierarchy, all fields, links (validated against the official ReqIF schema) |
| CSV | any tool; opens in Excel (comma-separated, UTF-8) |
| Markdown | one readable document, e.g. to give to an AI tool |


A long export shows a small progress window (the step, and "Printing part n of N" for a PDF) with **Cancel**; the
window keeps answering meanwhile. Cancel (or Esc) stops it and writes no file — a file is written whole or not at all.
For Word, PDF and web page you can set the **document name** (the title page; the document shown is the default) and
add a **traceability table** (every link of the exported items, with suspect links marked). The title page also shows
the baseline the export was made at ("working copy" when it is not a baseline), the commit, the date and your Git name.

**Your company's Word template.** Put a `.docx` file in `requirements/.reqochet/templates/` (commit it, so the whole
team has it) and choose it under **Word template**. reqochet keeps everything in it — cover page, logo, headers,
footers, page layout — and fills these placeholders, typed as plain text in the template:

| Placeholder | Becomes |
| --- | --- |
| `{{document.name}}` · `{{baseline}}` · `{{commit}}` · `{{date}}` · `{{author}}` | the values above, wherever they are (also in headers and footers) |
| `{{toc}}` | the table of contents (Word fills it when the file opens) |
| `{{items}}` | the requirements |
| `{{trace.table}}` | the traceability table (when ticked) |
| `{{revision.history}}` | the list of baselines |

The last four must be alone in their paragraph. The items use the template's styles **Heading 1–6**, **Normal** and,
when the template defines them, **RM Requirement Text**, **RM Attribute Table** and **RM Trace Table** — change these
styles in Word to change the look. Without a template, the built-in plain layout is used.

---

## 12. Problems panel

The status bar shows **N problems** when reqochet finds something it cannot fully understand — a file edited by hand with
a mistake, a link to an item that does not exist, two items with the same ID after a merge, a file whose name does not
match its ID. Click it for the list; click a problem to open the item; many have a one-click fix (e.g. **Fix file
name**). A file copied into another document (two files with the same ID) gets **Give the copy a new ID**: the copy
gets a fresh ID, its copied children follow it, and its parent is dropped when the parent lives in another document
(the copy then sits at the top of its own document); the original stays as it was. reqochet never guesses silently and never deletes data to "fix" something.

**A save did not finish (1.0.3).** If a save cannot replace the file (for example another program keeps it open),
reqochet keeps what you typed in a copy next to it. A window **A save did not finish** shows such copies right away
and whenever the project opens: **Restore it** saves the copy the normal way (it asks again if the file was changed or
deleted since), **Show the file** opens the folder, **Discard it** deletes the copy (it asks again), **Later** closes
the window. Until you handle a copy it is listed first in the Problems panel, with **Handle…**.
The same happens when the item was changed elsewhere while you edited it (1.0.5): **Reload the current version**
keeps your typed version as such a copy first, so you can restore it or take parts of it.

---

## 13. Settings

Open with **⚙** (top right). The left panel switches between pages: **Environment** (the Environment, Versions and Features cards), **Appearance** (language: a drop-down with English, Deutsch, Français, Español, العربية; colours: sun = Light, moon = Dark, flame = Ember, screen = as Windows; and the theme editor), **Diagnostics** (Report a problem, Diagnostics, Release self-test, Data self-test), **Privacy and access**, and this **User guide** (one page per section). **← Back** at the top of the
panel returns to your repository.

| Card | What it does |
| --- | --- |
| **Environment** | Git version, theme in use, update state with **Check for updates**, app version. |
| **Versions** | Go back to an earlier version if a new one causes trouble: **Go back to an earlier version…** → choose → **Install version X**. reqochet downloads it, installs it and opens again; automatic updates then **pause** until you click **Resume automatic updates**. Works for versions from 0.16.0 on (earlier versions were reqochet, another app). Files changed by a newer version may need that newer version — going back is meant for a few days, until a fix arrives. |
| **Report a problem** | Saves one text file with your description, the diagnostics and the end of the log. |
| **Theme editor** (0.24) | Every value of the theme file in four tabs — **Colours** (for Light, Dark or Ember), **Fonts**, **Sizes and shapes**, **Spacing**. Each change shows in the whole window at once; a changed value is marked and has **Reset**; a warning appears when text gets hard to read. **Save my theme** writes only your changes to your theme file (everything else keeps following the app theme and its updates); **Discard changes**, **Reset everything to the app theme**. Leaving without saving shows the saved theme again. |
| **Diagnostics** | Log file and theme file locations, **Open log folder**, **Edit my theme…**, **Copy diagnostics**. |
| **Features** | Turn off a feature on this PC (Branches, Import, Export, **Versions and baselines**, **Traceability**) if it causes trouble; the rest keeps working. Turning off *Versions and baselines* hides the Versions button; turning off *Traceability* hides the Traceability button and the coverage-gap counter. If the team turned one off for the repository, it says so. |
| **Release self-test** | Runs the main actions (create, edit, move, link, commit, push, a colleague's change, a pull with decisions, branches, compare, history, export, import) on a practice repository in a temporary folder, then deletes it — about a minute; your data is not touched. |
| **Data self-test** | Measures speed on this PC with generated requirements in a temporary folder. |
| **Privacy and access** | What reqochet reads, keeps on your PC (and where), sends (only Git pull/push and the update check — no tracking), what it may change, and what to keep in mind for confidential projects, with a diagram of who reads or sends what (`docs/diagrams/privacy.html`). |

**Language:** a drop-down in ⚙ → Appearance and on the start screen: English, Deutsch, Français, Español, العربية — the window turns right-to-left in Arabic; your data stays as
written. **Colours:** Light / Dark / Ember (warm dark with orange) / System; a company can change colours, fonts and logo in a theme file
(`docs/THEMING.md`) or you can in Settings → Appearance → Theme editor.

---

## 14. Setting up a team

1. **One GitHub repository per project** (code and requirements together, or requirements alone). Give the team write
   access; protect `main` in GitHub (Settings → Branches) if reviews must happen through pull requests.
2. **One person creates the requirements folder** (or imports the existing DOORS/Jama export via ReqIF), adapts the
   item types, fields and link types in `requirements/.reqochet/schema.yaml`, commits and pushes.
3. **Everyone clones the repository**, installs reqochet and opens the clone.
4. **Daily work:** Pull in the morning → edit → Changes → Commit → Push. Pull before a big edit session.
5. **Bigger changes** (a change request, a review package): a branch per change; compare it with `main`; bring it in
   with a pull request on GitHub or **Bring in changes from…**.
6. **Team-wide feature switches:** add to `schema.yaml`, e.g.

   ```yaml
   features:
     branches: false
   ```

7. **Support:** one person collects reports (Settings → Diagnostics → Report a problem) and passes them on.

---

## 15. File format reference

```
<your repository>/
  requirements/
    .reqochet/
      schema.yaml          item types, fields, link types, feature switches
    Specification/         one folder per document (any name)
      REQ-K7Q3XMB.md       one file per item
    Software/
      REQ-2M9RT4Q.md
    attachments/           pictures of the items' texts (1.1.0)
      REQ-K7Q3XMB/
        screenshot.png
```

Every folder under `requirements/` is a document — except `attachments`, which holds the pictures. Projects made
before 0.17 have one document called `items`.

An item file:

```markdown
---
id: REQ-K7Q3XMB
type: system-requirement
title: Door lock
status: Approved
priority: High
owner: A. Hassan
tags:
  - safety
parent: REQ-4NAPSHQ
order: b1G
links:
  - type: verifies
    target: REQ-RHE5XZX
    confirmed: 9183eb0e79f7
---
The door shall lock automatically within 2 s after the vehicle starts moving.
```

- The header keys always appear in this order; unknown keys are kept as they are.
- `order:` is a sort key among siblings; `confirmed:` is the fingerprint of the link target when the link was last
  confirmed (suspect-link detection). Do not edit these two by hand.
- The text below the header is Markdown.
- The files can be read and edited with any text editor; reqochet checks them when it opens the repository and lists
  anything it cannot understand in the problems panel.

---

## 16. What reqochet can do — specification

**Authoring and structure** — items of team-defined types in a tree with calculated outline numbers; team-defined fields
(text, choice, list) with defaults; random collision-free IDs; drag-and-drop moves of one or many items; protection
against lost edits and against overwriting a colleague's newer version.

**Finding** — full-text search with ranking; filters by type, fields, missing links and suspect links; configurable, resizable columns.

**Traceability** — typed links in both directions; suspect-link detection on meaning changes with keep / unlink /
decide later; broken-link and duplicate-ID detection with guided fixes; coverage rules (for example "every system
requirement is verified by a test case") with gaps marked in the table and listed in Problems; the impact chain of an
item; a traceability matrix with Excel export (section 6).

**Change control (Git, per requirement)** — uncommitted changes per requirement and per field with side-by-side text
differences; take back any part; commit only the requirements folder; push with pull-first offer; pull with automatic
field-level merging and a decision window for real clashes; history per item; compare any two versions, the last pull
or a branch; export comparisons; baselines (named, fixed versions that go to GitHub with Push); any old version
shown read-only in the table.

**Branches** — create, switch (commit first / take along / discard), compare like a pull request, pull from another
branch as reviewable uncommitted changes, delete safely, search among many branches.

**Exchange** — import from Excel, CSV and ReqIF with column mapping, a check step and repeatable updates; export to
Word (from your company template), PDF, a self-contained web page, Excel, ReqIF (schema-validated), CSV and Markdown,
all or filtered, in document order.

**Daily work** — saved views (personal and for the team), templates per item type, writing help (sentence patterns and
wording hints), duplicate, change many items at once, restore one item's older version.

**Structure** — several documents (specifications) in one repository, each with its own tree and numbers; item and
link types edited in the window; required fields per item type with an Incomplete filter.

**Usability** — English, German, French, Spanish and Arabic (full right-to-left), Light / Dark / Ember / System colours, a theme editor in the app, keyboard access everywhere.

**Reliability** — atomic, validated, conflict-checked writes; nothing ever force-pushed; built-in release self-test and
data self-test; feature switches per PC and per team; problem reports; going back to an earlier version with updates
paused; automatic updates.

**Platform and data** — Windows 11 desktop (Windows 10 support planned next, then Linux), per-user install; offline first; no server, no database, no accounts;
plain Markdown files in your own Git repository; tested with 10,000 and 50,000 requirements (compare, save, sort and
search stay around a second or less at 50,000).

**Planned** — Windows 10, then Linux; rich text in Word exports; a long-text field type; approvals,
comments and pull requests in the app; links to code and test results; a drawn history; AI access.

---

## 17. Troubleshooting and questions

| Question | Answer |
| --- | --- |
| Windows or the browser blocks the installer | It is not code-signed yet. Browser: keep the download (Ctrl+J → Keep). Windows: More info → Run anyway. Or use the `.zip`. If nothing works, IT must allow the releases page (⚙ → Environment shows its address). |
| "Git is not installed" | Install Git for Windows, restart reqochet. Settings → Environment shows the version found. |
| Push is refused | Someone pushed first: Pull, then Push again. reqochet offers this itself. |
| A pull asks about fields | You and a colleague changed the same field of the same requirement: choose per field, then **Finish the pull**. |
| "N problems" in the status bar | Click it — each problem says what is wrong and opens the item; many have a one-click fix. |
| A new version misbehaves | Settings → Environment (turn the feature off in Features, or go back in Versions). Then Settings → Diagnostics → Report a problem. |
| Where is the log? | `%APPDATA%\reqochet\logs\reqochet.log` (`reqochet` for the development tool) — or Settings → Diagnostics → Diagnostics → Open log folder. |
| Can I edit the files by hand or with a script? | Yes — they are plain text. Keep the header format; reqochet checks everything when it opens and lists what it cannot read. |
| Does reqochet send data anywhere? | No. It talks only to your Git remote (your Git host) and checks GitHub Releases for updates. |

---

## 18. Keyboard shortcuts

Press **Ctrl+/** in the main window to open this page. Buttons show their shortcut in the tooltip.

| Keys | What it does |
| --- | --- |
| **Ctrl+S** | Save the open item. |
| **Ctrl+F** | Go to the search box. |
| **Ctrl+N** | New item: opens the panel (type and place); Enter creates. |
| **Ctrl+Shift+N** | New document. |
| **Ctrl+Shift+F** | Open the filters. |
| **Ctrl+Shift+↓ / Ctrl+Shift+↑** | Expand all / collapse all. |
| **F2** (on the document button) | Rename the document. |
| **Tab, then ← → / Home / End** (bar above the table) | The bar is one Tab stop; the arrows move between its controls (in Arabic the other way round). |
| **Alt+↑ / Alt+↓** | Move the open item up or down among its siblings (after saving). |
| **↑ / ↓** (in the table) | Previous / next row; the editor follows. |
| **→ / ←** (in the table) | Open a level / close it, or go to the parent (in Arabic the other way round: ← opens, → closes). |
| **→ / ←, Home / End** (on a row of tabs) | Next / previous tab, first / last tab — editor, Changes, Traceability, item types, Versions. |
| **Menu key / Shift+F10 / Delete** (in the table) | The row's menu: open, export, delete. |
| **Enter** (in the table) | Into the open item's fields. |
| **Ctrl+click / Shift+click** | Choose several rows (to move or export them together). |
| **Ctrl+Shift+C** | Open or close Changes. |
| **Esc** | Close a pop-up, a menu or a question. |
| **Ctrl+/** | This page. |

## 19. Coming from DOORS or Jama?

reqochet does the same work with fewer moving parts: the requirements are plain files in your project's Git
repository, and reqochet is the window that understands them. What you know maps like this:

| In DOORS / Jama | In reqochet | Where |
| --- | --- | --- |
| Module / project, document | The repository's requirements (several documents per repository, one folder each — since 0.17) | Start screen → Open |
| Object / item | Item: a heading, a requirement, a test … | the table and the editor |
| Object number (1.2.3) | Outline number, calculated from the tree, never stored | column **No.** |
| Attribute | Field (Status, Priority, Safety level …) | View → Edit fields…; Settings for the team |
| Object type / item type | Item type | the **Type** column; `schema.yaml` |
| Link module, link type | Link type (verifies, refines …) — links are stored on the item they start from | editor → Links |
| Suspect link | Suspect link: the linked item changed after the link was checked — **⚠ suspect** in the Links column | editor → Links: keep or unlink |
| Baseline | A named baseline (Git tag `baseline/<name>`) | Versions → Baselines, Compare |
| Change proposal / review | A branch, compared like a pull request, then pulled in | the branch button → Compare with… |
| View | Filters, search and the columns you choose | bar above the table: Filters, View |
| History | History of an item; Compare between any two versions | editor → History; Changes |
| Exchange with a supplier | ReqIF (the OMG standard) and Excel, both ways | toolbar: Import, Export |
| Licence, server, accounts | None: access = your Git host's permissions | — |

**First steps for a DOORS or Jama user:** export your module as **ReqIF** (or Excel), then here **Import** it — the
outline, types, fields and links come along, and every row is matched again on a later import. Then share with
**Push**: your team pulls it, edits, and every change is reviewable per requirement in **Changes** and **Compare**.

