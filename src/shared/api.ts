// The ONE contract between the UI (renderer) and the core (main process).
import type { CoverageRule, FieldDef, FieldValue, Item, ItemDiff, ItemIssue, ItemQuery, ItemTypeDef, KeptCopy, LinkTypeDef, QueryResult, Schema, SchemaProblem, SortKey } from './domain'
export type * from './domain'

// The UI can do exactly what is listed here and nothing else. Adding a capability = a method in ReqochetApi,
// its channel name in `Channels` below, and its handler in src/main/ipc.ts (the compiler reports a missing
// one). The preload builds window.reqochet from `Channels` automatically.

export interface AppInfo {
  /** The product name: reqochet (development tool) or reqochet (release tool). */
  name: string
  version: string
  platform: string
  electronVersion: string
  /** Full path of the log file, shown in the Diagnostics panel. */
  logFile: string
  /** Full path of the user's own theme.json (in %APPDATA%\\reqochet; survives updates). */
  themeFile: string
  /** The GitHub releases page of the update feed (from the installed app-update.yml), when known. */
  releasesPage?: string
}

export type GitInfo =
  | { installed: true; version: string }
  | { installed: false; reason: string; downloadUrl: string }

/** Design tokens loaded from config/theme.json. See docs/THEMING.md. */
export interface ThemeConfig {
  brand: { name: string; logo: string }
  typography: Record<string, string>
  shape: Record<string, string>
  spacing: Record<string, string>
  modes: { light: Record<string, string>; dark: Record<string, string>; ember: Record<string, string> }
}

/** 0.24.0 theme editor: the user's own values only (what differs from the app theme), group by group. */
export interface ThemeOverrides {
  typography?: Record<string, string>
  shape?: Record<string, string>
  spacing?: Record<string, string>
  modes?: { light?: Record<string, string>; dark?: Record<string, string>; ember?: Record<string, string> }
}

/** What the theme editor needs: the app theme without the user's values (for "Reset") and the user's values. */
export interface ThemeLayers {
  base: ThemeConfig
  user: ThemeOverrides
  /** The user's file as read (conflict check on save). */
  revision: string
}

export interface LoadedTheme {
  config: ThemeConfig
  /** Logo as a data: URL, ready for an <img src>. */
  logoDataUrl: string
  /** Top layer in use: the user's own theme.json, the app's shipped theme, or the built-in fallback. */
  source: 'user' | 'file' | 'default'
  warnings: string[]
}

export type UpdateStatus =
  | { state: 'disabled'; reason: string }
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'up-to-date'; checkedAt: string }
  /** 1.1.1: a newer version exists; nothing is downloaded until the user chooses Download. */
  | { state: 'available'; version: string; notesUrl: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }
  /** The user went back to an earlier version: automatic updates are paused until resumed (0.14.1). */
  | { state: 'held'; version: string }

/** Result of the built-in data self-test (generates, indexes and queries a temporary repository). */
export interface DataSelfTestResult {
  items: number
  writeMs: number
  /** 1.0.4: plain files written without checks on the same disk, for comparison (absent in older results). */
  plainFiles?: number
  plainWriteMs?: number
  firstIndexMs: number
  resyncMs: number
  slowestQueryMs: number
  queries: { name: string; ms: number; total: number }[]
}

// ---------- workspace (an opened requirements repository)

export interface FolderCheck {
  /** The folder reqochet will use: the top of the Git repository if the chosen folder is inside one. */
  root: string
  isGitRepository: boolean
  /** 'ready' = has a requirements folder; 'not-initialized' = can create one; 'missing' = folder not found. */
  state: 'ready' | 'not-initialized' | 'missing'
}

export interface RepoInfo {
  /** Set while an old version is shown in the table: every item here is from that commit, read-only. */
  version?: { ref: string; label: string }
  root: string
  /** Folder name, shown in the title bar. */
  name: string
  isGitRepository: boolean
  schema: Schema
  schemaProblems: SchemaProblem[]
  /** Hash of schema.yaml, passed back when saving schema changes (conflict check). */
  schemaRevision: string
  itemCount: number
  /** Whole-repository problems: duplicate IDs, broken links, missing parents, unreadable files. */
  issues: ItemIssue[]
  /** How long opening took and how much had to be re-read. */
  lastSync: { durationMs: number; full: boolean; changedFiles: number }
  /** The project still uses ReqMan's folder name `.reqman` (0.16: the window offers the rename). */
  legacyFolder?: true
  /** The documents: folders under requirements/, with their item counts; name '' = loose files. */
  documents: { name: string; itemCount: number }[]
  /** Where a new item goes when no document is chosen. */
  defaultDocument: string
}

/** One end of a link, as shown in the editor. */
export interface LinkInfo {
  /** The item on the other end. */
  id: string
  type: string
  /** Its title, if it exists. */
  title?: string
  exists: boolean
  /** The target changed since the link was confirmed — the source may need review. */
  suspect: boolean
}

// ---------- Git (M4)

/** One changed file under requirements/, as an item where possible. */
export interface ItemChange {
  /** Path relative to the repository top folder, forward slashes. */
  path: string
  kind: 'added' | 'modified' | 'deleted' | 'renamed' | 'conflict'
  /** Item ID when the file is an item file. */
  id?: string
  title?: string
  /** What to show: "SYS-K7Q3XM Temperature accuracy", "Schema (schema.yaml)", or the file path. */
  label: string
  /** 1.0.6 (staging): this file has staged changes (Git's index) … */
  staged?: boolean
  /** … and/or changes in the working folder that are not staged. */
  unstaged?: boolean
}

/** A baseline: a named, fixed version of the requirements (Git tag baseline/<name>). */
export interface Baseline {
  name: string
  commit: string
  by: string
  /** ISO 8601 */
  date: string
  note: string
  /** Made on this PC and not sent yet: it goes with the next Push. */
  pending: boolean
  /** The remote refused it: a baseline of that name is there already (from someone else) — this one is local only. */
  refused?: boolean
}

/** One page of the current branch's history, newest first. */
export interface HistoryPage {
  commits: { hash: string; author: string; email: string; date: string; message: string }[]
  more: boolean
}

export interface CreateBaselineRequest {
  name: string
  note: string
  /** A commit from the history; omitted = the latest commit of the current branch. */
  commit?: string
  /** With uncommitted changes and no `commit`: commit them first (with this message), or make the baseline without them. */
  uncommitted?: 'commit' | 'without'
  commitMessage?: string
}

/** Coverage per rule (theme 1b): the items the rule applies to and those that break it ("gaps"). */
export interface CoverageReport {
  /** `gaps` lists at most the first 1,000; `gapCount` is exact. */
  rules: { rule: CoverageRule; total: number; gapCount: number; gaps: { id: string; title: string; document: string; number?: string }[] }[]
}

/** One item of an impact chain: everything below the root that depends on it, each item once. */
export interface ImpactNode {
  id: string
  title: string
  type: string
  document: string
  number?: string
  /** 1 = depends on the root directly. */
  depth: number
  /** The item it hangs under in the tree (the root's ID for depth 1). */
  parent: string
  /** How it depends: 'child' (it sits below in the hierarchy) or the link type it links with (verifies, refines…). */
  via: string
  /** Its link to the item above is suspect (that item changed since the link was confirmed). */
  suspect: boolean
}
export interface ImpactResult {
  nodes: ImpactNode[]
  /** Stopped at the size limit. */
  truncated: boolean
}

/** A traceability matrix: rows = filtered items of one type, columns = linked items of another. */
export interface MatrixRequest {
  rowType: string
  colType: string
  /** One link type only; all link types when missing. */
  link?: string
  /** The table's current filter (document, search, fields…); its types are replaced by `rowType`. */
  query?: ItemQuery
}
export interface MatrixHead {
  id: string
  title: string
  number?: string
}
export interface Matrix {
  rows: MatrixHead[]
  cols: MatrixHead[]
  /** A link between row `r` and column `c`: `out` = the row item links to the column item. */
  cells: { r: number; c: number; type: string; dir: 'out' | 'in'; suspect: boolean }[]
  /** More rows matched than are shown (the export has them all). */
  truncatedRows: boolean
  /** How many rows matched. */
  totalRows: number
}

export interface GitState {
  /** False when the folder is not a Git repository or Git is missing; `reason` says which. */
  available: boolean
  reason?: string
  branch: string | null
  detached: boolean
  /** e.g. "origin/main"; null when the branch is not on the remote yet. */
  upstream: string | null
  /** Commits to push / to pull, as of the last pull or fetch. */
  ahead: number
  behind: number
  hasRemote: boolean
  identity: { name: string | null; email: string | null }
  /** Uncommitted changes under requirements/. */
  changes: ItemChange[]
  /** e.g. Git too old for some checks; shown in the Git bar. */
  warning?: string
  /** The last commit can be taken back: it is not on the remote yet (and is not the first commit). */
  canUndoCommit: boolean
  lastCommitMessage: string | null
  /** The repository is in the middle of a merge with conflicts (started outside reqochet). */
  mergeInProgress: boolean
  /** Baselines made on this PC that go to the remote with the next Push. */
  pendingBaselines?: number
}

/** 1.0.5 (the owner, X-3): a project's Git hooks and what the user decided (none = it has no active hooks). */
export interface ProjectHooks {
  root: string
  /** The active hook scripts (file names, e.g. "pre-commit"). */
  names: string[]
  state: 'none' | 'on' | 'off' | 'ask'
}

/** The question asked before the first Commit, Push or Pull of a project with Git hooks (or after they changed). */
export interface HookQuestion {
  root: string
  names: string[]
}

export type GitResult =
  | { ok: true; message: string; state: GitState; /** Nothing happened ("Already up to date"): shown in blue (0.14.1). */ neutral?: true }
  | {
      ok: false
      message: string
      /** Nothing to do ("There is nothing to commit"): shown in blue, not as a problem (0.14.1). */
      neutral?: true
      /** The items the message is about (e.g. changed on both sides). */
      items?: ItemChange[]
      /** A pull needs the user's decisions first (M8): answer the questions and call finishPull. */
      plan?: MergePlan
      /** 1.0.5: the project has Git hooks nobody decided on yet — ask (setHookChoice), then do the action again. */
      hooks?: HookQuestion
      /** deleteBranch: the branch has commits no other branch has; ask before deleting with `force`. */
      unmerged?: boolean
      state: GitState
    }

// ---------- Branches and merging (M8)

export interface BranchInfo {
  /** "main", "feature-x", or "origin/feature-x" for a branch that is only on the remote */
  name: string
  kind: 'branch' | 'remote'
  hash: string
  current: boolean
}

/** One part of an item both sides changed differently (M8-3: field by field). */
export interface MergePart {
  /** "title", "type", "position", "text", "field:<id>", "extra:<key>", "item" (deleted vs changed), "file" */
  key: string
  label: string
  base: string
  mine: string
  theirs: string
  /** The user may type a value of their own. */
  editable: boolean
}

export interface MergeQuestion {
  /** Repository-relative file path. */
  path: string
  id?: string
  /** "REQ-K7Q3XMB Temperature accuracy", or a file name. */
  label: string
  parts: MergePart[]
}

export type MergeChoice = 'mine' | 'theirs' | { edit: string }
/** Answers per question (path) and part (key). */
export type MergeAnswers = Record<string, Record<string, MergeChoice>>

/** What a pull will do, worked out without changing anything (M8-6/M8-7). Finishing uses exactly these commits. */
export interface MergePlan {
  /** What is pulled in: "origin/main", "feature-x" … */
  source: string
  head: string
  theirs: string
  /** Items the other side changed. */
  incoming: number
  /** Items both sides changed in different parts: combined automatically. */
  combined: ItemChange[]
  /** Items that need a decision. */
  questions: MergeQuestion[]
  /** Items created on both sides with the same ID: this branch's item gets a new ID. */
  duplicates: ItemChange[]
  /**
   * Pull from another branch: the result is written as uncommitted changes to review in
   * Changes (keep or discard, then commit). False for a pull of the branch's own remote branch (that one commits).
   */
  uncommitted: boolean
}

/** 0.28.0: the table set up as it is now, under a name. Missing keys = as by default. */
export interface SavedView {
  name: string
  /** The document shown: a name, '' for loose files; missing = all documents. */
  document?: string
  text?: string
  /** Item types, comma-separated (as the filter keeps them). */
  types?: string
  links?: 'suspect' | 'none' | 'incomplete' | 'gaps'
  /** Field filters: field id → value. */
  fields?: Record<string, string>
  sort?: { by: SortKey; descending: boolean }
  /** Columns hidden and their order. */
  hidden?: string[]
  order?: string[]
  /** Rows: one line per item (true) or title and text (false). */
  oneLine?: boolean
}
export type ViewPlace = 'personal' | 'shared'
export interface SavedViews {
  personal: SavedView[]
  shared: SavedView[]
  /** A views file could not be read (shown once; its views are left out). */
  problem?: string
}

/** 0.27.0 (A14): one change for many items. "set" with an empty value clears the field. */
export type ItemsChange =
  | { kind: 'set'; field: string; value: FieldValue }
  | { kind: 'clear'; field: string }
  | { kind: 'add'; field: string; values: string[] }
  | { kind: 'remove'; field: string; values: string[] }
  | { kind: 'type'; type: string }

export type ItemsChangeResult =
  | { ok: true; changed: number; unchanged: number; failed: { id: string; message: string }[] }
  | { ok: false; message: string }

export interface HistoryEntry {
  /** Full commit hash; "working" for the uncommitted version. */
  hash: string
  author: string
  email: string
  /** ISO 8601; empty for "working". */
  date: string
  message: string
}

export interface ItemVersionCompare {
  /** The version before this change (null: the item was created here). */
  before: Item | null
  /** The version after it (null: deleted). */
  after: Item | null
  diff: ItemDiff
  /** A version that exists but could not be read (e.g. hand-broken file in an old commit). */
  unreadable?: string
}

// ---------- Compare (M5)

/** One side of a comparison. */
export interface VersionLabel {
  /** Commit hash, or "WORKING" for the working folder (what is saved on this PC, committed or not). */
  ref: string
  /** "a1b2c3d Fix accuracy (Alice, 25 Oct 2026 14:02)" or "Your working folder" */
  label: string
}

export interface CompareOptions {
  /** What the last pull brought in: HEAD before and after it. Null if this PC never pulled anything. */
  lastPull: { from: string; to: string; date: string } | null
  /** Uncommitted changes exist under requirements/. */
  hasUncommitted: boolean
  /** Recent commits that changed the requirements folder, newest first. */
  commits: HistoryEntry[]
  /** Branches, remote branches and tags. */
  refs: { name: string; kind: 'branch' | 'remote' | 'tag'; hash: string }[]
  /** Current commit (null before the first commit). */
  head: string | null
}

export interface CompareEntry {
  id: string
  /** Title in the newer version (older one for deleted items). */
  title: string
  type: string
  kind: 'added' | 'deleted' | 'modified' | 'moved'
  /** What changed, in a few words: "Text, Status", "Parent, Position", "1 link added". */
  summary: string
  diff: ItemDiff
  /** Type, title or text changed: links pointing to this item become suspect. */
  contentChanged: boolean
  /** Links from other items to it that are still suspect today (0.15.2: links already reviewed — kept — do not count). */
  incoming: number
  /** Outline numbers in the older and the newer version ("1.2" → "3.5.1"), where it had one. */
  numberBefore?: string
  numberAfter?: string
  /** A version that exists but could not be read. */
  unreadable?: string
  /** The item's files in the two versions (one, or two when the file was renamed), repository-relative. */
  paths: string[]
}

/**
 * One part of an uncommitted change to take back (the ↶ arrows of the Changes view): a field row
 * (`DiffRow.key`: title, type, parent / order = the position, field:…, extra:…), the text, or one link.
 */
export type RevertPart = { kind: 'row'; key: string } | { kind: 'text' } | { kind: 'link'; type: string; target: string }

/** Keep (confirm against the target as it is now) or unlink one link. */
export interface LinkDecision {
  source: string
  type: string
  target: string
  keep: boolean
}

export interface LinkChange {
  source: string
  type: string
  target: string
  change: 'added' | 'removed'
}

export interface SchemaChange {
  fieldsAdded: string[]
  fieldsRemoved: string[]
  typesAdded: string[]
  typesRemoved: string[]
  linkTypesAdded: string[]
  linkTypesRemoved: string[]
  /** Something else changed (names, options, defaults…). */
  otherChanges: boolean
}

export interface CompareResult {
  from: VersionLabel
  to: VersionLabel
  /** Sorted by ID. */
  entries: CompareEntry[]
  links: LinkChange[]
  schema: SchemaChange | null
  /** Other changed files under requirements/ (e.g. .gitattributes), as paths. */
  otherFiles: string[]
  /**
   * Items whose file changed only by a link review (Keep → new confirmation): no content change, so not listed as
   * entries; their IDs are named in a note so the count matches the commit (0.15.0 step 3). Not for uncommitted
   * changes, where they are entries ("link review only").
   */
  reviewedOnly: string[]
  durationMs: number
}

// ---------- Export (M6)

/** 0.25.0: Word, PDF and one HTML file join. */
export type ExportFormat = 'csv' | 'markdown' | 'xlsx' | 'reqif' | 'docx' | 'pdf' | 'html'

export interface ExportItemsRequest {
  /**
   * "all" = every item in document order (hierarchy); "filtered" = the current search/filter result;
   * "chosen" = the items in `ids` (and everything below them with `includeBelow`), in document order (M7).
   */
  scope: 'all' | 'filtered' | 'chosen'
  /** For "filtered": the table's query (search, filters, sort). */
  query?: Omit<ItemQuery, 'limit' | 'offset' | 'brief'>
  /** For "chosen". */
  ids?: string[]
  includeBelow?: boolean
  /** Column keys in order: id, title, type, parent, level, text, links, linkedFrom, field:<id>. */
  columns: string[]
  format: ExportFormat
  /** Word / PDF / HTML (0.25.0): the document's name on the title page (default: the project folder's name). */
  title?: string
  /** Word / PDF / HTML: the traceability table at the end. */
  traceTable?: boolean
  /** Word: the template's name in requirements/.reqochet/templates/ (no name = the built-in layout; the dialog preselects the first template). */
  template?: string
}

// ---------- Excel / CSV import (M7)

/**
 * What a file column becomes: a built-in part, a field ("field:status"), this item's links of one type
 * ("link:verifies" — the cell lists target IDs), or links of one type stored in other items ("linkFrom:verifies",
 * e.g. a "Verified by" column). "links" / "linkedFrom" are reqochet's own export format ("verifies REQ-…; …").
 */
export type ImportTarget =
  | 'ignore'
  | 'id'
  | 'number'
  | 'title'
  | 'text'
  | 'type'
  | 'parent'
  | 'level'
  | 'links'
  | 'linkedFrom'
  | `field:${string}`
  | `link:${string}`
  | `linkFrom:${string}`

/** A file chosen for import; its contents stay in the main process (the window refers to it by `token`). */
export interface ImportFile {
  token: string
  name: string
  path: string
  kind: 'xlsx' | 'csv' | 'reqif'
  sheets: { name: string; rowCount: number; sample: string[][] }[]
}

export interface ImportSettings {
  token: string
  sheet: string
  /** 0-based row of the column names. */
  headerRow: number
  /** One target per column; leave out to let reqochet guess from the column names. */
  mapping?: ImportTarget[]
  /** Type of rows without a (known) type. */
  defaultType: string
  /** Set by the main process, never by the window: the file is CSV text, where every row has all its cells. */
  textFile?: boolean
  /** The document new items go into; new items under an existing parent go into that parent's document. */
  document?: string
}

export interface ImportProblem {
  /** Row number in the file (1-based, as Excel shows it). */
  row: number
  column?: string
  message: string
  severity: 'error' | 'warning'
}

export interface ImportPlanRow {
  row: number
  action: 'create' | 'update' | 'unchanged' | 'skip'
  id: string
  type: string
  title: string
}

export interface ImportPreview {
  headers: string[]
  mapping: ImportTarget[]
  counts: { create: number; update: number; unchanged: number; skip: number }
  /** Links added to existing items that are not rows of the file ("Verified by" columns). */
  extraLinks: number
  problems: ImportProblem[]
  /** The first rows, as they would be imported. */
  rows: ImportPlanRow[]
}

export type ImportResult =
  | { ok: true; created: number; updated: number; unchanged: number; skipped: number; committed: boolean; info: RepoInfo }
  | { ok: false; message: string }

/** The file the repository was last imported from on this PC ("Update the Excel file"). */
export interface ImportSource {
  path: string
  name: string
  kind: 'xlsx' | 'csv' | 'reqif'
  sheet: string
}

export type ExportResult = { ok: true; path: string; count: number } | { ok: false; canceled: true } | { ok: false; canceled?: false; message: string }

export interface ItemDetails {
  item: Item
  /** Hash of the file as read; saving with an outdated revision is refused (someone else changed it). */
  revision: string
  /** Links stored in this item, pointing to other items. */
  outgoing: LinkInfo[]
  /** Links from other items to this one. */
  incoming: LinkInfo[]
  childCount: number
  /** Outline number ("2.3.1"); none when the item is outside the hierarchy (missing parent, loop). */
  number?: string
  /** Schema problems in this item. */
  issues: ItemIssue[]
}

export type SaveResult =
  | { ok: true; details: ItemDetails }
  | { ok: false; reason: 'conflict' | 'invalid' | 'error'; message: string; issues?: ItemIssue[] }

/** Items holding values a changed field definition would no longer allow (shown before saving). */
export interface FieldCheck {
  fieldId: string
  name: string
  count: number
  /** Up to five of their IDs. */
  examples: string[]
}

export interface RecentRepository {
  root: string
  name: string
  openedAt: string
}

/** 1.1.0 (3a) "Tidy all texts": one item's text as the window was given it, and its editor form. */
export interface TidyChange {
  id: string
  from: string
  to: string
}
export interface TidyResult {
  ok: boolean
  written: number
  skipped: string[]
  message: string
}

export interface ReqochetApi {
  getAppInfo(): Promise<AppInfo>
  getGitInfo(): Promise<GitInfo>
  getTheme(): Promise<LoadedTheme>
  /** Opens the folder containing the log file in Windows Explorer. */
  openLogFolder(): Promise<void>
  /** Creates the user's theme.json if needed, then shows it in Windows Explorer. */
  openThemeFolder(): Promise<void>
  /** 0.25.0: the Word templates of the open project (requirements/.reqochet/templates/*.docx), names without .docx. */
  wordTemplates(): Promise<string[]>
  /** 0.25.0: the title bar follows the app's colour mode and the icon stands out on it (white tile on dark, dark tile on light). */
  setWindowIcon(mode: 'system' | 'light' | 'dark' | 'ember'): Promise<void>
  /** 0.24.0 theme editor: the app theme and the user's own values. */
  getThemeLayers(): Promise<ThemeLayers>
  /** 0.24.0 theme editor: writes the user's own values (checked; atomic); returns the theme as now loaded. */
  saveUserTheme(user: ThemeOverrides, revision: string): Promise<LoadedTheme>
  getUpdateStatus(): Promise<UpdateStatus>
  checkForUpdates(): Promise<void>
  /** 1.1.1: downloads the offered update — only from the user's Download button. */
  downloadUpdate(): Promise<void>
  /** Restarts reqochet to install a downloaded update. */
  installUpdate(): Promise<void>
  /** Published versions one can go back to (older than this one, from GitHub Releases) — 0.14.1. */
  listEarlierVersions(): Promise<{ ok: true; versions: { version: string; date: string }[] } | { ok: false; message: string }>
  /** Downloads that version's installer, pauses automatic updates and installs it (reqochet closes and reopens). */
  installEarlierVersion(version: string): Promise<{ ok: false; message: string; canceled?: boolean } | { ok: true }>
  /** Ends the pause after going back: automatic updates run again. */
  resumeUpdates(): Promise<void>
  /** Subscribes to update status changes; returns an unsubscribe function. */
  onUpdateStatus(listener: (status: UpdateStatus) => void): () => void
  /** Subscribes to messages from the core that no single call returns (1.0.3: saved files not confirmed on the disk). */
  onWorkspaceNotice(listener: (message: string) => void): () => void
  /** 1.0.5: where a running export is (the progress window listens). */
  onExportProgress(listener: (progress: ExportProgress) => void): () => void
  /** 1.0.5: stops the running export; nothing is written (the call that started it answers `canceled`). */
  cancelExport(): Promise<void>

  // workspace
  /** Shows the Windows folder picker; null if cancelled. */
  pickFolder(): Promise<string | null>
  checkFolder(path: string): Promise<FolderCheck>
  /** Creates the requirements folder (default schema) in a repository that has none, then opens it. */
  initializeRepository(root: string): Promise<RepoInfo>
  openRepository(root: string): Promise<RepoInfo>
  closeRepository(): Promise<void>
  /**
   * Re-reads files changed on disk (by reqochet, a Git pull or a hand edit) — only the changed ones when the
   * folder can be watched. `focus`: the window got focus again, so Git settings are re-read too.
   */
  refreshRepository(focus?: boolean): Promise<RepoInfo>
  getRecentRepositories(): Promise<RecentRepository[]>
  /** 1.0.5: a project's Git hooks and the user's decision (the open project or one on the recent list). */
  projectHooks(root: string): Promise<ProjectHooks>
  /** 1.0.5: run the project's Git hooks in reqochet, or not; remembered on this PC until the hook files change. */
  setHookChoice(root: string, choice: 'run' | 'off'): Promise<ProjectHooks>
  /** 1.0.5: opens the folder with the project's hook scripts ("Show me the scripts"). */
  showHookScripts(root: string): Promise<void>
  forgetRecentRepository(root: string): Promise<void>
  queryItems(query: ItemQuery): Promise<QueryResult>
  getItem(id: string): Promise<ItemDetails | null>
  /** A new, unsaved item of `type` with a fresh ID, placed last under `parent`. */
  /** `after`: right below that item, at its level (else at the end of `parent`, or of the top level). */
  newItem(type: string, parent?: string, after?: string, document?: string): Promise<Item>
  /** `revision` null = a new item. */
  saveItem(item: Item, revision: string | null): Promise<SaveResult>
  deleteItem(id: string, revision: string, opts?: { removeIncomingLinks?: boolean }): Promise<{ ok: true } | { ok: false; message: string }>
  /**
   * Makes `parent` the new parent of `id` (null = top level); the item keeps its children.
   * Placed before the sibling `before`, or last when `before` is not given.
   */
  reparentItem(id: string, parent: string | null, before?: string | null): Promise<{ ok: true } | { ok: false; message: string }>
  /** Moves several items at once: they keep their order, land together before `before` (or last), keep their children. */
  reparentItems(ids: string[], parent: string | null, before?: string | null): Promise<{ ok: true } | { ok: false; message: string }>
  /** IDs from the top-level item down to the item's parent (empty for a top-level item). */
  getAncestors(id: string): Promise<string[]>
  /** Renames the project folder .reqman → .reqochet and commits that rename (0.16). */
  renameProjectFolder(): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** A new empty document (folder under requirements/). */
  createDocument(name: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** Renames a document folder, or moves the loose files ('') into a new document, in one commit. */
  renameDocument(from: string, to: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** Moves every item of document `from` into `into` (two names for one document — O-6); differing copies stay in `from`. */
  /** Deletes a document folder and its items (0.21.3); Discard brings it back until committed. */
  deleteDocument(name: string): Promise<{ ok: true; info: RepoInfo; removed: number } | { ok: false; message: string }>
  mergeDocument(from: string, into: string): Promise<{ ok: true; info: RepoInfo; differing: string[] } | { ok: false; message: string }>
  /** Values a field already has in this repository, most used first (suggestions). */
  getFieldValues(field: string): Promise<string[]>
  /** Replaces the project's field definitions in schema.yaml and re-opens the repository. */
  saveSchemaFields(fields: FieldDef[], schemaRevision: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** How many items / links use each type (the Types window). */
  getTypeUsage(): Promise<{ items: Record<string, number>; links: Record<string, number> }>
  /** Saves the item and link types with their required fields. */
  saveSchemaTypes(itemTypes: ItemTypeDef[], linkTypes: LinkTypeDef[], schemaRevision: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** The coverage rules (theme 1b): `[]` = the team chose none. Same conflict check as the types. */
  saveSchemaRules(rules: CoverageRule[], schemaRevision: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** The starter coverage rules for this project's types, for "Add the starter rules". */
  starterRules(): Promise<CoverageRule[]>
  /** Coverage per rule: one document, or all when missing. */
  getCoverage(document?: string): Promise<CoverageReport>
  /** Everything that depends on an item, all levels down. */
  getImpact(id: string): Promise<ImpactResult>
  /** The traceability matrix. */
  getMatrix(req: MatrixRequest): Promise<Matrix>
  /** The whole matrix as an Excel file (asks where to save it). */
  exportMatrix(req: MatrixRequest): Promise<ExportResult>
  /** Adds a link stored in `source` ("source verifies target"); confirmed against the target as it is now. */
  addLink(source: string, type: string, target: string): Promise<{ ok: true } | { ok: false; message: string }>
  removeLink(source: string, type: string, target: string): Promise<{ ok: true } | { ok: false; message: string }>
  /** Keeps (confirms) or removes each of these links; one file write per source item. */
  decideLinks(decisions: LinkDecision[]): Promise<{ ok: true; kept: number; unlinked: number } | { ok: false; message: string }>
  /** Takes back one part of an item's uncommitted change: that part becomes as in the last commit. */
  revertChange(id: string, part: RevertPart): Promise<{ ok: true } | { ok: false; message: string }>
  /** Renames the file holding `id` to <ID>.md when its name does not match (a repository problem). */
  fixFileName(id: string): Promise<{ ok: true } | { ok: false; message: string }>
  /** Two files hold one ID (usually a copied file): the copy gets a new ID and file name. */
  renewCopyId(id: string): Promise<{ ok: true; newId?: string } | { ok: false; message: string }>
  /** Copies kept after a save did not finish (CR102-16, 1.0.3), newest first; `recent` = also those younger than 60 s. */
  keptCopies(recent?: boolean): Promise<KeptCopy[]>
  /** 1.0.5 (the owner, D-7): "Reload" after a conflict first keeps the typed version as a kept copy (restorable). */
  keepRescueCopy(item: Item): Promise<{ ok: true; path: string } | { ok: false; message: string }>
  /** 1.1.0 (3a): every item's ID and text, for "Tidy all texts" (the editor's form is made in the window). */
  allTexts(): Promise<{ id: string; text: string }[]>
  /** 1.1.0 (R-05): saves a picture for the item in requirements/attachments/<ID>/; the answer is the link for the text. */
  addPicture(id: string, name: string, type: string, bytes: Uint8Array): Promise<{ ok: true; path: string } | { ok: false; message: string }>
  /** A picture of the project (a link from a text) as a data address, or null. */
  readPicture(path: string): Promise<string | null>
  /** The item's pictures, as links. */
  itemPictures(id: string): Promise<string[]>
  /** Deletes the item's pictures; the answer is how many. */
  deletePictures(id: string): Promise<number>
  /** 1.1.0 (3a): writes the tidied texts; each only if its text is still `from` (else it is skipped and counted). */
  tidyTexts(changes: TidyChange[]): Promise<TidyResult>
  /** Writes a kept item copy through the normal conflict-checked save, then deletes the copy. */
  restoreKeptCopy(path: string): Promise<{ ok: true; info: RepoInfo; id: string } | { ok: false; message: string }>
  /** Deletes a kept copy (the window asks again first). */
  discardKeptCopy(path: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** Shows a kept copy in Windows Explorer. */
  showKeptCopy(path: string): Promise<void>
  /** 0.28.0: saved views — personal on this PC, shared in requirements/.reqochet/views.yaml (travels with Git). */
  listViews(): Promise<SavedViews>
  saveView(view: SavedView, place: ViewPlace): Promise<{ ok: true } | { ok: false; message: string }>
  deleteView(name: string, place: ViewPlace): Promise<{ ok: true } | { ok: false; message: string }>
  /** 0.27.0: a copy right below the item, new ID, no links; with the items below it when asked. */
  duplicateItem(id: string, withChildren: boolean): Promise<{ ok: true; newId: string; count: number } | { ok: false; message: string }>
  /** 0.27.0: one change for many items; each is checked and written on its own (skipped ones are listed). */
  changeItems(ids: string[], change: ItemsChange): Promise<ItemsChangeResult>
  /** 0.27.0: title, type, text and fields as in that commit; place and links stay. An uncommitted change. */
  restoreItemVersion(id: string, hash: string): Promise<{ ok: true } | { ok: false; message: string }>
  /** Before saving field definitions: how many items have values the changed definitions do not allow. */
  checkFields(fields: FieldDef[]): Promise<FieldCheck[]>
  // --- Git (all operate on the open repository; only requirements/ is committed)
  getGitState(): Promise<GitState>
  /** Commits all changes under requirements/. */
  /**
   * Commits. 1.0.6: `staged` = only what is staged (the staging list); without it every change under the requirements
   * folder (the window's "Commit all" when nothing is staged).
   */
  commit(message: string, staged?: boolean): Promise<GitResult>
  /** 1.0.6: stages these files (paths from `GitState.changes`). */
  stageChanges(paths: string[]): Promise<GitResult>
  /** 1.0.6: takes these files out of the staged set; the files keep their changes. */
  unstageChanges(paths: string[]): Promise<GitResult>
  /**
   * Fetches and merges the remote branch. Items both sides changed are combined field by field; when some part was
   * changed differently on both sides, nothing is changed yet and the result carries a `plan` with the questions.
   */
  pull(): Promise<GitResult>
  /** Like pull, from any branch (local or remote) into the current one (M8-6). */
  pullFrom(source: string): Promise<GitResult>
  /** Completes a pull with the user's answers to the plan's questions. */
  finishPull(plan: MergePlan, answers: MergeAnswers): Promise<GitResult>
  /** Local branches, and remote branches that have no local branch of the same name. */
  listBranches(): Promise<BranchInfo[]>
  /** Creates a branch from the current one and switches to it; uncommitted changes come along. */
  createBranch(name: string): Promise<GitResult>
  /** Baselines of this repository, newest first. */
  listBaselines(): Promise<Baseline[]>
  /** Makes a baseline; `needs: 'uncommitted-decision'` = ask "commit first / without them" and call again. */
  createBaseline(req: CreateBaselineRequest): Promise<GitResult & { baseline?: Baseline; needs?: 'uncommitted-decision' }>
  /** The current branch's commits, newest first, 100 at a time. */
  getHistory(req: { search?: string; skip?: number }): Promise<HistoryPage>
  /**
   * Shows an old version in the table: every read call (items, tree, search, export) answers from that commit
   * until `closeVersion`; writes and Git actions are refused meanwhile. `info.version` says which version is shown.
   */
  openVersion(ref: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** Back to now: the table shows the working folder again. */
  closeVersion(): Promise<RepoInfo>
  /** A new branch starting at an older commit (the current branch stays). */
  createBranchAt(name: string, commit: string): Promise<GitResult>
  /**
   * Switches branch. Uncommitted changes: `take` brings them along (refused, with the blocking items, when the
   * other branch has a different version of those files); `discard` throws them away first.
   */
  switchBranch(name: string, changes: 'take' | 'discard'): Promise<GitResult>
  /** The window's language (0.13.0): core messages follow it. */
  setLanguage(lang: 'en' | 'de' | 'fr' | 'es' | 'ar'): Promise<void>
  /** Deletes a branch on this PC (never the current one, never on the remote). `force` also when it has unmerged commits. */
  deleteBranch(name: string, force: boolean): Promise<GitResult>
  /** What a branch would bring into the current one, like a pull request: common ancestor → that branch. */
  branchRange(name: string): Promise<{ from: string; to: string } | null>
  /** Never forces. Publishes the branch if it is not on the remote yet. */
  push(): Promise<GitResult>
  /** Undoes uncommitted changes of these files (paths from GitState.changes). */
  /**
   * Discards changes. 1.0.6: `keepStaged` = only what is not staged — a staged version stays (the file goes back to
   * it); a file with only staged changes is not touched.
   */
  discardChanges(paths: string[], keepStaged?: boolean): Promise<GitResult>
  setGitIdentity(name: string, email: string): Promise<GitResult>
  /** Takes back the last commit if it was not pushed; its changes become uncommitted again. */
  undoLastCommit(): Promise<GitResult>
  /** Commits that changed this item, newest first; first entry "working" if it has uncommitted changes. */
  getItemHistory(id: string): Promise<HistoryEntry[]>
  /** What one history entry changed in the item. */
  compareItemVersion(id: string, hash: string): Promise<ItemVersionCompare>
  // --- Compare (M5)
  getCompareOptions(): Promise<CompareOptions>
  /** Requirement-level differences between two versions; `to` may be "WORKING". */
  compareVersions(from: string, to: string): Promise<CompareResult>
  // --- Export (M6): each asks where to save, then writes the file
  // --- Excel / CSV import (M7)
  /** Asks for an .xlsx or .csv file and reads it; null when the user cancels. */
  chooseImportFile(): Promise<ImportFile | null>
  /** Reads a file dropped on the import window; the path comes from `pathOfDroppedFile`. */
  openImportFile(path: string): Promise<ImportFile>
  /** The path on disk of a file dropped on the window (answered by the preload, no round trip). */
  pathOfDroppedFile(file: File): string
  /** What importing the chosen sheet would do (nothing is written). */
  previewImport(settings: ImportSettings): Promise<ImportPreview>
  /** Imports it as uncommitted changes; with `commitMessage` (new project) commits right away. */
  runImport(settings: ImportSettings, commitMessage?: string): Promise<ImportResult>
  /** Asks for a file and an empty folder, creates a Git repository with a requirements folder there and opens it. */
  newProjectFromFile(): Promise<{ ok: true; info: RepoInfo; file: ImportFile } | { ok: false; canceled: true } | { ok: false; canceled?: false; message: string }>
  /** The file this repository was imported from on this PC, if any ("Update the Excel file"). */
  getImportSource(): Promise<ImportSource | null>
  /** Writes the current requirements back into that file (only changed cells, new items as new rows), or into a copy. */
  updateSourceFile(mode: 'original' | 'copy'): Promise<ExportResult>
  /** Connects the repository to an empty GitHub repository ("origin") and pushes for the first time. */
  publishToRemote(url: string): Promise<GitResult>
  exportItems(request: ExportItemsRequest): Promise<ExportResult>
  exportCompare(from: string, to: string, format: ExportFormat): Promise<ExportResult>
  /** Opens Explorer with the file selected. */
  showInFolder(path: string): Promise<void>
  /** Moves an item one place up or down among its siblings. */
  moveItem(id: string, direction: 'up' | 'down'): Promise<{ ok: true } | { ok: false; message: string }>
  /** Records an error that happened in the UI in the log file. */
  reportUiError(message: string): void
  /** A plain-text summary (versions, paths, checks) to paste into a bug report. */
  getDiagnostics(): Promise<string>
  /**
   * "Report a problem": asks where to save, writes one text file with the description, the diagnostics and
   * the end of the log, and shows it in Explorer. Nothing is sent anywhere.
   */
  saveProblemReport(description: string): Promise<{ ok: true; path: string } | { ok: false; canceled?: boolean; message?: string }>
  /** Measures the data layer on this PC with `count` generated items in a temporary folder. */
  runDataSelfTest(count: number): Promise<DataSelfTestResult>
  /**
   * Runs the main actions (create, edit, links, commit, pull with a clash, push, compare, export) on a practice
   * repository with a fake "GitHub" in a temporary folder — never the user's data — and reports each step.
   */
  runReleaseSelfTest(): Promise<ReleaseSelfTestResult>
}

/** Calls that go through `ipcRenderer.invoke` (all except the event subscription and the fire-and-forget log). */
/**
 * 1.0.5: a running export's step — collecting the items, preparing the file's content, the save dialog (the progress
 * window hides then), printing part `done` of `total` (PDF), joining (PDF), writing the file; `done` when it ended.
 */
export interface ExportProgress {
  step: 'collect' | 'choose' | 'print' | 'join' | 'write' | 'done'
  done?: number
  total?: number
}

export type InvokeMethod = Exclude<keyof ReqochetApi, 'onUpdateStatus' | 'onWorkspaceNotice' | 'onExportProgress' | 'reportUiError' | 'pathOfDroppedFile'>

export interface ReleaseSelfTestStep {
  name: string
  ok: boolean
  ms: number
  /** What went wrong, or a short note. */
  detail?: string
}

export interface ReleaseSelfTestResult {
  ok: boolean
  version: string
  gitVersion: string | null
  startedAt: string
  totalMs: number
  steps: ReleaseSelfTestStep[]
}

/** IPC channel names, shared so main and preload can never drift apart. */
export const Channels = {
  getAppInfo: 'app:getInfo',
  getGitInfo: 'git:getInfo',
  getTheme: 'theme:get',
  openLogFolder: 'diag:openLogFolder',
  openThemeFolder: 'diag:openThemeFolder',
  wordTemplates: 'export:wordTemplates',
  setWindowIcon: 'app:setWindowIcon',
  getThemeLayers: 'theme:layers',
  saveUserTheme: 'theme:saveUser',
  reportUiError: 'diag:reportUiError',
  getDiagnostics: 'diag:get',
  saveProblemReport: 'diag:saveProblemReport',
  runDataSelfTest: 'diag:runDataSelfTest',
  runReleaseSelfTest: 'diag:runReleaseSelfTest',
  getUpdateStatus: 'update:getStatus',
  listEarlierVersions: 'update:listEarlier',
  installEarlierVersion: 'update:installEarlier',
  resumeUpdates: 'update:resume',
  checkForUpdates: 'update:check',
  installUpdate: 'update:install',
  downloadUpdate: 'update:download',
  updateStatusChanged: 'update:statusChanged',
  workspaceNotice: 'ws:notice',
  exportProgress: 'export:progress',
  cancelExport: 'export:cancel',
  pickFolder: 'ws:pickFolder',
  checkFolder: 'ws:checkFolder',
  initializeRepository: 'ws:initialize',
  openRepository: 'ws:open',
  closeRepository: 'ws:close',
  refreshRepository: 'ws:refresh',
  projectHooks: 'ws:projectHooks',
  setHookChoice: 'ws:setHookChoice',
  showHookScripts: 'ws:showHookScripts',
  getRecentRepositories: 'ws:recent',
  forgetRecentRepository: 'ws:forgetRecent',
  queryItems: 'ws:query',
  getItem: 'ws:getItem',
  newItem: 'ws:newItem',
  saveItem: 'ws:saveItem',
  deleteItem: 'ws:deleteItem',
  moveItem: 'ws:moveItem',
  reparentItem: 'ws:reparentItem',
  reparentItems: 'ws:reparentItems',
  getAncestors: 'ws:ancestors',
  renameProjectFolder: 'ws:renameProjectFolder',
  createDocument: 'ws:createDocument',
  renameDocument: 'ws:renameDocument',
  mergeDocument: 'ws:mergeDocument',
  deleteDocument: 'ws:deleteDocument',
  getFieldValues: 'ws:fieldValues',
  saveSchemaFields: 'ws:saveSchemaFields',
  getTypeUsage: 'ws:getTypeUsage',
  saveSchemaTypes: 'ws:saveSchemaTypes',
  saveSchemaRules: 'ws:saveSchemaRules',
  getCoverage: 'trace:coverage',
  starterRules: 'trace:starterRules',
  getImpact: 'trace:impact',
  getMatrix: 'trace:matrix',
  exportMatrix: 'trace:exportMatrix',
  addLink: 'ws:addLink',
  removeLink: 'ws:removeLink',
  decideLinks: 'ws:decideLinks',
  revertChange: 'ws:revertChange',
  fixFileName: 'ws:fixFileName',
  renewCopyId: 'ws:renewCopyId',
  keepRescueCopy: 'ws:keepRescueCopy',
  allTexts: 'ws:allTexts',
  addPicture: 'ws:addPicture',
  readPicture: 'ws:readPicture',
  itemPictures: 'ws:itemPictures',
  deletePictures: 'ws:deletePictures',
  tidyTexts: 'ws:tidyTexts',
  keptCopies: 'ws:keptCopies',
  restoreKeptCopy: 'ws:restoreKeptCopy',
  discardKeptCopy: 'ws:discardKeptCopy',
  showKeptCopy: 'ws:showKeptCopy',
  duplicateItem: 'ws:duplicateItem',
  listViews: 'views:list',
  saveView: 'views:save',
  deleteView: 'views:delete',
  changeItems: 'ws:changeItems',
  restoreItemVersion: 'git:restoreItemVersion',
  checkFields: 'ws:checkFields',
  getGitState: 'git:state',
  commit: 'git:commit',
  stageChanges: 'git:stage',
  unstageChanges: 'git:unstage',
  pull: 'git:pull',
  pullFrom: 'git:pullFrom',
  finishPull: 'git:finishPull',
  listBranches: 'git:listBranches',
  createBranch: 'git:createBranch',
  listBaselines: 'git:listBaselines',
  createBaseline: 'git:createBaseline',
  getHistory: 'git:getHistory',
  openVersion: 'git:openVersion',
  closeVersion: 'git:closeVersion',
  createBranchAt: 'git:createBranchAt',
  switchBranch: 'git:switchBranch',
  branchRange: 'git:branchRange',
  deleteBranch: 'git:deleteBranch',
  setLanguage: 'app:setLanguage',
  push: 'git:push',
  discardChanges: 'git:discard',
  setGitIdentity: 'git:setIdentity',
  undoLastCommit: 'git:undoLastCommit',
  getItemHistory: 'git:itemHistory',
  compareItemVersion: 'git:compareItemVersion',
  getCompareOptions: 'compare:options',
  compareVersions: 'compare:versions',
  chooseImportFile: 'import:choose',
  openImportFile: 'import:open',
  previewImport: 'import:preview',
  runImport: 'import:run',
  newProjectFromFile: 'import:newProject',
  getImportSource: 'import:source',
  updateSourceFile: 'import:updateSource',
  publishToRemote: 'git:publish',
  exportItems: 'export:items',
  exportCompare: 'export:compare',
  showInFolder: 'app:showInFolder'
} as const satisfies Record<Exclude<keyof ReqochetApi, 'onUpdateStatus' | 'onWorkspaceNotice' | 'onExportProgress' | 'pathOfDroppedFile'> | 'updateStatusChanged' | 'workspaceNotice' | 'exportProgress', string>
