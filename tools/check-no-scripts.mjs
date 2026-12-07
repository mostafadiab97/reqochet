// The owner's rule (3 Dec 2026): no batch, command, PowerShell or VBScript files in this repository or in the public
// copy. The company antivirus flagged the old update-dev.bat (it copied itself to %TEMP% and started an .exe — the
// pattern of a malware "dropper") even inside .git/objects. Use Node scripts (tools/*.mjs) instead.
// Runs next to the privacy check: CI (build, release) and tools/public-copy.mjs. Untracked files count too — the
// public copy is checked before its files are committed.
//   node tools/check-no-scripts.mjs [repo folder]      (default: this folder)
import { execFileSync } from 'node:child_process'

const dir = process.argv[2] ?? '.'
const SCRIPT = /\.(bat|cmd|ps1|vbs)$/i
const listed = execFileSync('git', ['-C', dir, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
const found = listed.split('\n').filter((f) => SCRIPT.test(f))
for (const f of found) console.error(`✗ ${f}: a .bat / .cmd / .ps1 / .vbs file — not allowed (antivirus heuristics); write a Node script (tools/*.mjs)`)
if (found.length > 0) {
  console.error(`\n${found.length} script file(s) found. See docs/PITFALLS.md → "Batch and PowerShell scripts".`)
  process.exit(1)
}
console.log('No batch or PowerShell files.')
