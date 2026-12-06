// 1.0.5 (the owner: long exports must never freeze the window): the CPU-heavy part of an export — turning the collected
// items into a file's content — as one plain-data job. The main process runs it in a worker thread
// (src/main/formatWorker.ts), so the window keeps answering and Cancel can stop it at once; tests and fallbacks run it
// here with `runFormatJob`. Everything in a job must survive structured cloning (no functions).
import type { Schema } from '../../shared/domain'
import { itemsToDocx, itemsToHtml, itemsToPrintParts, type DocumentData } from './document'
import { itemsToCsv, itemsToMarkdown, itemsToSheet, type ExportColumn, type ExportItem } from './items'
import { writeReqif, type ReqifItem } from './reqif'
import { writeXlsx, type SheetData } from './xlsx'

export type FormatJob =
  | { kind: 'docx'; data: DocumentData; template?: Uint8Array }
  | { kind: 'html'; data: DocumentData }
  | { kind: 'printParts'; data: DocumentData }
  | { kind: 'reqif'; schema: Schema; items: ReqifItem[]; title: string }
  | { kind: 'markdown'; schema: Schema; rows: ExportItem[]; columns: ExportColumn[]; title: string }
  | { kind: 'csv'; schema: Schema; rows: ExportItem[]; columns: ExportColumn[] }
  | { kind: 'xlsxItems'; schema: Schema; rows: ExportItem[]; columns: ExportColumn[] }
  | { kind: 'xlsxSheets'; sheets: SheetData[] }

export type FormatResult = string | Uint8Array | string[]

/** Runs a format job in this thread. */
export async function runFormatJob(job: FormatJob): Promise<FormatResult> {
  switch (job.kind) {
    case 'docx':
      return itemsToDocx(job.data, job.template)
    case 'html':
      return itemsToHtml(job.data)
    case 'printParts':
      return itemsToPrintParts(job.data)
    case 'reqif':
      return writeReqif(job.schema, job.items, job.title)
    case 'markdown':
      return itemsToMarkdown(job.schema, job.rows, job.columns, job.title)
    case 'csv':
      return itemsToCsv(job.schema, job.rows, job.columns)
    case 'xlsxItems':
      return writeXlsx([itemsToSheet(job.schema, job.rows, job.columns)])
    case 'xlsxSheets':
      return writeXlsx(job.sheets)
  }
}

/** Where format jobs run: in a worker thread (the app) or here (tests). `cancel` stops the running job at once. */
export interface FormatRunner {
  run(job: FormatJob): Promise<FormatResult>
}

export const inThisThread: FormatRunner = { run: runFormatJob }
