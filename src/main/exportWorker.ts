// 1.0.5: the worker thread that does the heavy part of an export (src/main/formatWorker.ts starts one per job), so the
// window never freezes and Cancel can stop it at once. It runs plain-data jobs only: the import-export module's format
// jobs and the PDF join. Built as its own file next to main (electron.vite.config.mts → out/main/exportWorker.js).
import { parentPort } from 'node:worker_threads'
import { runFormatJob, type FormatJob, type FormatResult } from '../modules/import-export'
import { joinPdfParts, type JoinOptions } from './pdfJoin'

export type WorkerJob = FormatJob | { kind: 'pdfJoin'; printed: Uint8Array[]; parts: string[]; options: JoinOptions }
export type WorkerAnswer = { ok: true; result: FormatResult | { pdf: Uint8Array; pages: number } } | { ok: false; message: string }

export async function runWorkerJob(job: WorkerJob): Promise<FormatResult | { pdf: Uint8Array; pages: number }> {
  return job.kind === 'pdfJoin' ? joinPdfParts(job.printed, job.parts, job.options) : runFormatJob(job)
}

parentPort?.on('message', (job: WorkerJob) => {
  runWorkerJob(job).then(
    (result) => {
      const bytes = result instanceof Uint8Array ? result : !Array.isArray(result) && typeof result === 'object' ? result.pdf : null
      parentPort?.postMessage({ ok: true, result } satisfies WorkerAnswer, bytes ? [bytes.buffer as ArrayBuffer] : [])
    },
    (e: unknown) => parentPort?.postMessage({ ok: false, message: e instanceof Error ? e.message : String(e) } satisfies WorkerAnswer)
  )
})
