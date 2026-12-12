// PUBLIC ENTRY of the repository-store module. Other code may import only from this file.
// Responsibility: the requirements folder inside a project's Git repository — creating it, reading every
// item file, writing items safely, and checks that need the whole set (duplicate IDs, broken links).
// It reads and writes files only; it never runs Git.
//
// Layout:  <repo>/requirements/
//            .reqman/schema.yaml     the project's schema (copied from config/default-schema.yaml)
//            .gitattributes          keeps LF line endings so diffs are identical on every PC
//            <document>/<ID>.md      one file per item; every folder is a document; loose <ID>.md = document ''
import type { Item, ItemIssue } from '../items'
import type { KeptCopy } from '../../shared/domain'
import type { CoverageRule, FieldDef, ItemTypeDef, LinkTypeDef, Schema, SchemaProblem } from '../schema'
import { createFileRepositoryStore } from './fileStore'

export const REQUIREMENTS_FOLDER = 'requirements'

export interface ItemFileInfo {
  /** Path relative to the requirements folder, with forward slashes, e.g. "Specification/SYS-K7Q3XM.md". */
  path: string
  mtimeMs: number
  size: number
}

export interface FileProblem {
  path: string
  message: string
}

export interface LoadResult {
  items: Item[]
  /** Files that could not be read at all. They are left untouched. */
  fileProblems: FileProblem[]
  /** Problems inside readable items (schema violations, broken links, duplicates). */
  issues: ItemIssue[]
}

export interface RequirementsRepo {
  /** The Git repository folder. */
  readonly root: string
  /** <root>/requirements */
  readonly folder: string
  /** The project folder in use: '.reqochet', or '.reqman' in a project not yet renamed (0.16). */
  readonly metaDir: '.reqochet' | '.reqman'
  readonly schema: Schema
  readonly schemaProblems: SchemaProblem[]
  /** Hash of schema.yaml as read, for conflict-safe schema edits. */
  readonly schemaRevision: string
  /**
   * Replaces the schema's field list (keeping comments and other sections). Refuses with a ConflictError if
   * schema.yaml changed since this repository was opened. The repository must be re-opened afterwards.
   */
  writeSchemaFields(fields: FieldDef[], expectedRevision: string): Promise<void>
  /** Replaces the item and link type lists the same way: other keys and comments stay as written. */
  writeSchemaTypes(itemTypes: ItemTypeDef[], linkTypes: LinkTypeDef[], expectedRevision: string): Promise<void>
  /** Replaces the coverage rules (theme 1b); `[]` writes `rules: []` (the team chose none). Same conflict check. */
  writeSchemaRules(rules: CoverageRule[], expectedRevision: string): Promise<void>
  listItemFiles(): Promise<ItemFileInfo[]>
  /** The documents: folders directly under requirements/, byte-wise sorted. */
  listDocuments(): Promise<string[]>
  /** Where a new item goes when no document is given: the only document, "items" (before 0.17) or the first. */
  readonly defaultDocument: string
  /**
   * Reads one item file. `allKeysAsFields`: every header key with a simple value goes to `fields`, whether or not
   * the schema defines it (the index stores them all, so adding or removing a field needs no re-index).
   */
  /**
   * `listed`: the file's entry from `listItemFiles` just before — it was checked there (a plain file, its size), so it is
   * opened once without following links (1.0.4: one check per file instead of two). Windows cannot open without
   * following links, so there the file is still checked first.
   */
  readItemFile(path: string, opts?: { allKeysAsFields?: boolean; listed?: ItemFileInfo }): Promise<{ ok: true; item: Item } | { ok: false; error: string }>
  /** One item file by its path, with the revision a later write is checked against; null when it does not exist. */
  readItemAt(path: string): Promise<{ ok: true; item: Item; revision: string } | { ok: false; error: string; revision: string } | null>
  /** Path of an item's file relative to the requirements folder — where it really is (see OpenOptions.locate). */
  itemPath(id: string, document?: string): string
  /** Where the item's file should be: <document>/<ID>.md (the default document when none is given; '' = loose). */
  defaultItemPath(id: string, document?: string): string
  /**
   * Renames a file whose name does not match its ID to <document>/<ID>.md in its own document (Git sees a rename, so history is kept).
   * Refuses if that name is taken. Returns the new path.
   */
  fixFileName(id: string): Promise<string>
  /**
   * Reads one item by ID, with a revision (hash of the file content) for conflict-safe saving.
   * `null` if no file exists.
   */
  readItem(id: string): Promise<({ ok: true; item: Item } | { ok: false; error: string }) & { revision: string } | null>
  /** Reads every item and runs all checks. */
  loadAll(): Promise<LoadResult>
  /** A new item with a fresh unique ID and the schema's default values. Not saved yet. */
  createItem(typeId: string, takenIds: ReadonlySet<string>, init?: Partial<Pick<Item, 'title' | 'text' | 'parent' | 'order' | 'document'>>): Item
  /**
   * Saves an item atomically (a crash never leaves a half-written file) and returns its new revision.
   * With `expectedRevision`, refuses with a ConflictError if the file changed since it was read
   * (`null` = the file must not exist yet). With `path` (relative to the requirements folder), that exact file is
   * checked and written — needed when the same ID exists in two files (a copied document).
   */
  /** `flush`: write it through to the disk before it replaces the old file (the editor's save; bulk writes leave it out). */
  writeItem(item: Item, options?: { expectedRevision?: string | null; path?: string; flush?: boolean }): Promise<string>
  deleteItem(id: string, options?: { expectedRevision?: string }): Promise<void>
  /**
   * Flushes every file `writeItem` wrote without `flush` since the last call (1.0.3: the workspace calls it once at the
   * end of each queued action, so a bulk write is on the disk when the action ends). Returns the files that could not
   * be flushed — their content is written, but the disk did not confirm it.
   */
  flushWrites?(): Promise<FlushReport>
  /**
   * Copies kept after a save did not finish (CR102-16, 1.0.3), newest first. `minAgeMs` (default 60 s) leaves out
   * younger ones: a save in progress (another window) looks the same for a moment.
   */
  keptCopies?(opts?: { minAgeMs?: number }): Promise<KeptCopy[]>
  /** Deletes one kept copy; refuses any path that is not a kept copy's name inside the requirements folder. */
  removeKeptCopy?(path: string): Promise<void>
  /**
   * 1.0.5 (the owner, D-7): writes `content` as a kept copy of the item file `rel` (`<rel>.<8 hex>.tmp`), the same kind
   * of copy a save leaves when it cannot finish — so it is listed and can be restored or discarded the same way.
   * Returns the copy's path inside the requirements folder.
   */
  writeKeptCopy?(rel: string, content: string): Promise<string>
}

export interface FlushReport {
  flushed: number
  failed: { path: string; message: string }[]
}

export interface OpenOptions {
  /**
   * Where an item's file really is (path relative to the requirements folder), if known — e.g. from the index.
   * Without it, <default document>/<ID>.md is assumed.
   */
  locate?: (id: string) => string | undefined
}

export type FolderState = 'ready' | 'not-initialized' | 'missing'

export interface RepositoryStore {
  /** Is there a requirements folder in this repository? */
  inspect(repoRoot: string): Promise<FolderState>
  /** Creates the requirements folder with the default schema. Refuses if it already exists. */
  /** `firstDocument`: the name of the first document folder (default "items"; the window passes "Specification"). */
  initialize(repoRoot: string, firstDocument?: string): Promise<RequirementsRepo>
  open(repoRoot: string, options?: OpenOptions): Promise<RequirementsRepo>
  /**
   * Renames requirements/.reqman to .reqochet (0.16; `back` undoes it). Returns both paths, or null when there is nothing
   * to rename. An empty folder in the way is removed; a full one: Error('both-folders').
   */
  renameLegacyFolder(repoRoot: string, back?: boolean): Promise<{ from: string; to: string } | null>
}

export { createFileRepositoryStore }
export { ATTACHMENTS_DIR, FIRST_DOCUMENT, isDocumentName, isSafeFileId } from './fileStore'
export { ConflictError } from './errors'
export { checkRepository } from './checks'
