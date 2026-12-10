#!/usr/bin/env node
// A harmless Git hook for testing reqochet's "Git hooks" question (the owner, 7 Dec 2026).
//   node tools/sample-hook.mjs <repository>            installs a pre-commit hook
//   node tools/sample-hook.mjs <repository> --remove   takes it out again
// The hook only adds one line ("<time> reqochet sample hook ran") to .git/reqochet-sample-hook.log and exits 0, so a
// commit always goes through. It goes where Git looks for hooks (core.hooksPath respected). A pre-commit hook that is
// not this sample is never replaced or removed. A Node script, not a batch file (antivirus rule, 3 Dec 2026).
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MARKER = '# reqochet sample hook (tools/sample-hook.mjs)'
export const HOOK = `#!/bin/sh
${MARKER} — harmless: writes one line to a log file and lets the commit go on
echo "$(date '+%Y-%m-%d %H:%M:%S') reqochet sample hook ran" >> "$(git rev-parse --git-dir)/reqochet-sample-hook.log"
exit 0
`

/** The pre-commit file Git would run in this repository. */
export function hookFile(repo) {
  const where = execFileSync('git', ['-C', repo, 'rev-parse', '--git-path', 'hooks'], { encoding: 'utf8' }).trim()
  return join(isAbsolute(where) ? where : join(repo, where), 'pre-commit')
}

/** Installs (or with remove: takes out) the sample; returns what happened, in a sentence. */
export function sampleHook(repo, remove = false) {
  const file = hookFile(repo)
  const ours = existsSync(file) && readFileSync(file, 'utf8').includes(MARKER)
  if (remove) {
    if (!existsSync(file)) return `No pre-commit hook in ${repo}; nothing to remove.`
    if (!ours) throw new Error(`${file} is not the sample hook; it was left as it is.`)
    rmSync(file)
    return `Removed the sample hook from ${repo}. The log (.git/reqochet-sample-hook.log) was kept.`
  }
  if (existsSync(file) && !ours) throw new Error(`${file} already exists and is not the sample hook; it was left as it is.`)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, HOOK)
  chmodSync(file, 0o755)
  return `Installed the sample pre-commit hook in ${repo}. Each commit adds a line to .git/reqochet-sample-hook.log.`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const repo = args.find((a) => !a.startsWith('--'))
  if (!repo) {
    console.error('Usage: node tools/sample-hook.mjs <repository> [--remove]')
    process.exit(2)
  }
  try {
    console.log(sampleHook(resolve(repo), args.includes('--remove')))
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    process.exit(1)
  }
}
