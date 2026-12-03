// Fails when the built JavaScript in dist/ (the app and the worker) is over 150 KB gzipped
// (ADR 0015: going over is a finding for the README, not a reason to raise the budget). Chunks
// loaded only in Stress mode (`?stress=1`, ADR 0008; their names start with "stress") are listed
// but not counted: a person using the app never loads them.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const BUDGET = 150 * 1024
const dir = new URL('../dist/', import.meta.url).pathname

function* jsFiles(path) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name)
    if (entry.isDirectory()) yield* jsFiles(full)
    else if (entry.name.endsWith('.js')) yield full
  }
}

const STRESS_ONLY = /(^|\/)stress[^/]*\.js$/i

let total = 0
let stress = 0
for (const file of jsFiles(dir)) {
  const size = gzipSync(readFileSync(file), { level: 9 }).length
  const name = file.slice(dir.length)
  if (STRESS_ONLY.test(name)) stress += size
  else total += size
  const note = STRESS_ONLY.test(name) ? '  (Stress mode only, not counted)' : ''
  console.log(`${(size / 1024).toFixed(1).padStart(7)} KB  ${name}${note}`)
}
console.log(`${(stress / 1024).toFixed(1).padStart(7)} KB  Stress mode only`)
console.log(
  `${(total / 1024).toFixed(1).padStart(7)} KB  total, budget ${BUDGET / 1024} KB gzipped`,
)
if (total > BUDGET) {
  console.error('Over the JavaScript bundle budget.')
  process.exit(1)
}
