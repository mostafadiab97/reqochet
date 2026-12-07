// 1.0.5 (the owner: long exports never freeze the window): runs export jobs in a worker thread, one fresh thread per job.
// `cancel()` ends the running thread at once (nothing is written: the file is written only after the job, atomically).
// If the worker file is missing or the thread cannot start (a test run from the sources), the job runs in this thread.
import { existsSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import type { FormatJob, FormatResult, FormatRunner } from '../modules/import-export'
import { runWorkerJob, type WorkerAnswer, type WorkerJob } from './exportWorker'

export class CanceledError extends Error {
  constructor() {
    super('canceled')
    this.name = 'CanceledError'
  }
}

export interface WorkerRunner extends FormatRunner {
  runJob<T = FormatResult>(job: WorkerJob): Promise<T>
  /** Stops the running jobs; their promises reject with CanceledError. */
  cancel(): void
}

/**
 * Which jobs go to the worker (measured on the sandbox, 10,005 items): copying a job's items to the worker and its text
 * back costs about as much as the light formats themselves (CSV, Markdown, HTML, ReqIF, Word: 0.25–0.5 s either way),
 * so those run here; Excel (exceljs, 0.9 s in one piece) and the PDF join (bytes copy fast) go there.
 */
const IN_WORKER = new Set<WorkerJob['kind']>(['xlsxItems', 'xlsxSheets', 'pdfJoin'])

export function createWorkerRunner(workerFile: string, log: { warn(m: string): void }): WorkerRunner {
  const running = new Set<{ worker: Worker; reject: (e: Error) => void }>()
  // a worker that cannot load its code (e.g. a library not found inside the packed app) — the main thread does the
  // jobs from then on, so an export never fails because of the worker (CR105-05)
  let broken = false
  const runJob = <T>(job: WorkerJob): Promise<T> => {
    if (broken || !IN_WORKER.has(job.kind) || !existsSync(workerFile)) return runWorkerJob(job) as Promise<T>
    return new Promise<T>((resolve, reject) => {
      let worker: Worker
      try {
        worker = new Worker(workerFile)
      } catch (e) {
        log.warn(`Export worker could not start (${(e as Error).message}); running in the main thread`)
        runWorkerJob(job).then((r) => resolve(r as T), reject)
        return
      }
      const entry = { worker, reject }
      running.add(entry)
      const done = (): void => {
        running.delete(entry)
        void worker.terminate()
      }
      worker.once('message', (a: WorkerAnswer) => {
        done()
        if (a.ok) resolve(a.result as T)
        else reject(new Error(a.message))
      })
      worker.once('error', (e) => {
        done()
        broken = true
        log.warn(`Export worker failed (${e.message}); running in the main thread`)
        runWorkerJob(job).then((r) => resolve(r as T), reject)
      })
      worker.once('exit', (code) => {
        if (running.has(entry)) {
          running.delete(entry)
          reject(code === 1 ? new CanceledError() : new Error(`Export worker stopped (${code})`))
        }
      })
      // the PDF parts are copied, not moved: a join the worker cannot do falls back to pdf-lib here, on the same parts
      // (copying 20–40 MB of bytes takes a few milliseconds)
      worker.postMessage(job)
    })
  }
  return {
    run: (job: FormatJob) => runJob<FormatResult>(job),
    runJob,
    cancel() {
      for (const r of [...running]) {
        running.delete(r)
        r.reject(new CanceledError())
        void r.worker.terminate()
      }
    }
  }
}
