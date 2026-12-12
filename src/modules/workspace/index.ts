// PUBLIC ENTRY of the workspace module. Other code may import only from this file.
// Responsibility: the requirements repository the user has open — opening/creating it, keeping its index
// up to date, and every item operation the UI performs (query, read, create, save, delete, reorder),
// with the rules that need the whole repository (no parent loops, conflict-safe saving).
// Implementation: workspace.ts (facade + queue) over small services — see the file list there.
import type {
  SavedView,
  SavedViews,
  ViewPlace,
  ItemsChange,
  ItemsChangeResult,
  Baseline,
  CoverageReport,
  ImpactResult,
  Matrix,
  MatrixRequest,
  CreateBaselineRequest,
  HistoryPage,
  FieldCheck,
  CompareOptions,
  CompareResult,
  ExportFormat,
  ExportItemsRequest,
  FieldDef,
  FolderCheck,
  GitResult,
  BranchInfo,
  MergeAnswers,
  MergePlan,
  GitState,
  HistoryEntry,
  ImportPreview,
  ImportResult,
  ImportSettings,
  ImportSource,
  ItemVersionCompare,
  Item,
  ProjectHooks,
  ItemDetails,
  ItemQuery,
  ItemTypeDef,
  LinkTypeDef,
  LinkDecision,
  QueryResult,
  RevertPart,
  RecentRepository,
  RepoInfo,
  SaveResult,
  TidyChange,
  TidyResult
} from '../../shared/api'
import type { CoverageRule, KeptCopy } from '../../shared/domain'
import type { CellEdit } from '../import-export'
import { cacheFileName, createWorkspace, type WorkspaceDeps } from './workspace'

import type { OpResult } from './context'
export type { OpResult }

export interface WorkspaceService {
  checkFolder(path: string): Promise<FolderCheck>
  /** `firstDocument`: the first document folder's name (the core's default is "items"). */
  initialize(root: string, firstDocument?: string): Promise<RepoInfo>
  open(root: string): Promise<RepoInfo>
  close(): void
  /** Re-reads what changed on disk. `focus`: the window got focus again (also re-checks Git settings). */
  refresh(focus?: boolean): Promise<RepoInfo>
  /** The repository summary as the index has it now, without touching the disk. */
  repoInfo(): RepoInfo
  isOpen(): boolean
  recent(): Promise<RecentRepository[]>
  forgetRecent(root: string): Promise<void>
  query(q: ItemQuery): QueryResult
  getItem(id: string): Promise<ItemDetails | null>
  /** `after`: the new item goes right below that item, at its level. */
  newItem(type: string, parent?: string, after?: string, document?: string): Item
  saveItem(item: Item, revision: string | null): Promise<SaveResult>
  /** `removeIncomingLinks`: also remove the links other items have to it, so none point to nothing. */
  deleteItem(id: string, revision: string, opts?: { removeIncomingLinks?: boolean }): Promise<OpResult>
  addLink(source: string, type: string, target: string): Promise<OpResult>
  removeLink(source: string, type: string, target: string): Promise<OpResult>
  confirmLinks(source: string, target?: string): Promise<OpResult>
  decideLinks(decisions: LinkDecision[]): Promise<{ ok: true; kept: number; unlinked: number } | { ok: false; message: string }>
  revertChange(id: string, part: RevertPart): Promise<OpResult>
  /** Renames a file whose name does not match the ID inside it to <ID>.md. */
  fixFileName(id: string): Promise<OpResult>
  /** Copies kept after a save did not finish (CR102-16), newest first; `recent` = also those younger than 60 s. */
  /** 1.0.5 (X-3): a project's Git hooks and the user's decision; the open project or a recent one only. */
  projectHooks(root: string): Promise<ProjectHooks>
  setHookChoice(root: string, choice: 'run' | 'off'): Promise<ProjectHooks>
  /** The folder with the project's hook scripts, or null. */
  hookFolder(root: string): Promise<string | null>
  keptCopies(recent?: boolean): Promise<KeptCopy[]>
  /** 1.0.5 (D-7): keeps the typed version as a kept copy before "Reload" after a conflict. */
  keepRescueCopy(item: Item): Promise<{ ok: true; path: string } | { ok: false; message: string }>
  allTexts(): Promise<{ id: string; text: string }[]>
  addPicture(id: string, name: string, type: string, bytes: Uint8Array): Promise<{ ok: true; path: string } | { ok: false; message: string }>
  readPicture(path: string): Promise<string | null>
  itemPictures(id: string): Promise<string[]>
  deletePictures(id: string): Promise<number>
  tidyTexts(changes: TidyChange[]): Promise<TidyResult>
  /** Writes a kept item copy through the normal conflict-checked save, then deletes the copy. */
  restoreKeptCopy(path: string): Promise<{ ok: true; info: RepoInfo; id: string } | { ok: false; message: string }>
  /** Deletes a kept copy (the window asked again first). */
  discardKeptCopy(path: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** The absolute path of a kept copy, for "Show the file"; null when it is not one. */
  keptCopyFile(path: string): Promise<string | null>
  /** Two files hold one ID: the copied one gets a new ID (and file name). */
  renewCopyId(id: string): Promise<OpResult & { newId?: string }>
  listViews(): Promise<SavedViews>
  saveView(view: SavedView, place: ViewPlace): Promise<OpResult>
  deleteView(name: string, place: ViewPlace): Promise<OpResult>
  duplicateItem(id: string, withChildren: boolean): Promise<{ ok: true; newId: string; count: number } | { ok: false; message: string }>
  changeItems(ids: string[], change: ItemsChange): Promise<ItemsChangeResult>
  restoreItemVersion(id: string, hash: string): Promise<OpResult>
  /** Before saving field definitions: items whose values the changed definitions would not allow. */
  checkFields(fields: FieldDef[]): FieldCheck[]
  moveItem(id: string, direction: 'up' | 'down'): Promise<OpResult>
  reparentItem(id: string, parent: string | null, before?: string | null): Promise<OpResult>
  /** Several items at once, in document order, placed together (each keeps its children). */
  reparentItems(ids: string[], parent: string | null, before?: string | null): Promise<OpResult>
  ancestors(id: string): string[]
  /** Values a field already has, most used first (suggestions while typing). */
  fieldValues(field: string): string[]
  saveSchemaFields(fields: FieldDef[], schemaRevision: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** How many items / links use each type. */
  typeUsage(): { items: Record<string, number>; links: Record<string, number> }
  /** Saves the item and link types (required fields); a type still in use cannot be removed. */
  saveSchemaTypes(itemTypes: ItemTypeDef[], linkTypes: LinkTypeDef[], schemaRevision: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** Renames requirements/.reqman to .reqochet and commits the rename (0.16). */
  renameProjectFolder(): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** A new empty document (folder under requirements/). */
  createDocument(name: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** Renames a document folder, or moves the loose files ('') into a new one — one commit, history kept. */
  renameDocument(from: string, to: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** Moves every item of document `from` into `into`; copies that differ stay in `from` (O-6). */
  /** Deletes a document folder and its items; Discard brings it back until committed. */
  deleteDocument(name: string): Promise<{ ok: true; info: RepoInfo; removed: number } | { ok: false; message: string }>
  mergeDocument(from: string, into: string): Promise<{ ok: true; info: RepoInfo; differing: string[] } | { ok: false; message: string }>
  // Git (M4) — see gitOps.ts for the rules
  gitState(): Promise<GitState>
  commit(message: string, staged?: boolean): Promise<GitResult>
  stageChanges(paths: string[]): Promise<GitResult>
  unstageChanges(paths: string[]): Promise<GitResult>
  pull(): Promise<GitResult>
  // Pull from a branch, decisions per requirement, branches (M8) — see merging.ts for the rules
  pullFrom(source: string): Promise<GitResult>
  finishPull(plan: MergePlan, answers: MergeAnswers): Promise<GitResult>
  listBranches(): Promise<BranchInfo[]>
  createBranch(name: string): Promise<GitResult>
  /** Baselines and the history list. */
  listBaselines(): Promise<Baseline[]>
  createBaseline(req: CreateBaselineRequest): Promise<GitResult & { baseline?: Baseline; needs?: 'uncommitted-decision' }>
  getHistory(req: { search?: string; skip?: number }): Promise<HistoryPage>
  openVersion(ref: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  /** Traceability (theme 1b): coverage per rule, the impact chain of one item, the matrix and its Excel file. */
  saveSchemaRules(rules: CoverageRule[], schemaRevision: string): Promise<{ ok: true; info: RepoInfo } | { ok: false; message: string }>
  getCoverage(document?: string): CoverageReport
  starterRules(): CoverageRule[]
  getImpact(id: string): ImpactResult
  getMatrix(req: MatrixRequest): Matrix
  exportMatrix(req: MatrixRequest): Promise<{ content: Uint8Array; count: number }>
  closeVersion(): Promise<RepoInfo>
  createBranchAt(name: string, commit: string): Promise<GitResult>
  switchBranch(name: string, changes: 'take' | 'discard'): Promise<GitResult>
  branchRange(name: string): Promise<{ from: string; to: string } | null>
  deleteBranch(name: string, force: boolean): Promise<GitResult>
  push(): Promise<GitResult>
  discardChanges(paths: string[], keepStaged?: boolean): Promise<GitResult>
  setGitIdentity(name: string, email: string): Promise<GitResult>
  undoLastCommit(): Promise<GitResult>
  itemHistory(id: string): Promise<HistoryEntry[]>
  compareItemVersion(id: string, hash: string): Promise<ItemVersionCompare>
  // Compare (M5) — see compare.ts
  compareOptions(): Promise<CompareOptions>
  compareVersions(from: string, to: string): Promise<CompareResult>
  // Export (M6): builds the file content; the main process asks where to save it
  /** "New project from a file": creates `root`, a Git repository and a requirements folder, and opens it. */
  createProject(root: string, firstDocument?: string): Promise<RepoInfo>
  /** Adds the remote "origin" and pushes for the first time. */
  publish(url: string): Promise<GitResult>
  /** What importing these rows (a whole sheet) would do. */
  previewImport(sheet: string[][], settings: ImportSettings): Promise<ImportPreview>
  /** Imports them (uncommitted changes; committed when `commitMessage` is given) and remembers the file. */
  runImport(sheet: string[][], settings: ImportSettings, source: Omit<ImportSource, 'sheet'>, commitMessage?: string): Promise<ImportResult>
  /** The file this repository was last imported from on this PC. */
  importSource(): Promise<ImportSource | null>
  /** The cells "Update the Excel file" changes in that file (given as its current rows) and the rows it adds. */
  sourceUpdate(sheet: string[][]): Promise<{ edits: CellEdit[]; append: string[][]; sheet: string; changedItems: number; added: number }>
  /** PDF (1.0.3): `content` is the print HTML in parts (`itemsToPrintParts`); the main process prints and joins them. */
  exportItems(request: ExportItemsRequest): Promise<{ content: string | Uint8Array | string[]; count: number }>
  /** 0.25.0: the Word templates of the open project (names without .docx). */
  wordTemplates(): Promise<string[]>
  exportCompare(from: string, to: string, format: ExportFormat): Promise<{ content: string | Uint8Array; count: number }>
}

export { createWorkspace, cacheFileName, type WorkspaceDeps }
/** Pure ordering rules, exported for tests and future tools (import, merge). */
export { compareOutline, documentOrderOf, outlineNumbers, planInsert, planSwap, planTidy } from './structure'
export { explainGitError } from './gitOps'
export { cleanView } from './views'
export { readChecked, sameIgnoringConfirmations } from './compare'
export { pictureFileName } from './pictures'
