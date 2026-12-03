// Fails when the built JavaScript in dist/ (the app and the worker) is over 150 KB gzipped
// (ADR 0015: going over is a finding for the README, not a reason to raise the budget). Chunks
// loaded only in Stress mode (`?stress=1`, ADR 0008; their names start with "stress") are listed
// but not counted: a person using the app never loads them. The trading UI's chunk ("trading",
// ADR 0017) loads after the first live Frame: it is listed apart and has its own 25 KB cap.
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
// The trading UI (ADR 0017) loads after the first live Frame, so it is not part of the first
// load; it has a cap of its own, which later paper-trading tickets grow into.
const TRADING = /(^|\/)trading[^/]*\.js$/i
const TRADING_CAP = 25 * 1024

let total = 0
let stress = 0
let trading = 0
for (const file of jsFiles(dir)) {
  const size = gzipSync(readFileSync(file), { level: 9 }).length
  const name = file.slice(dir.length)
  if (STRESS_ONLY.test(name)) stress += size
  else if (TRADING.test(name)) trading += size
  else total += size
  const note = STRESS_ONLY.test(name)
    ? '  (Stress mode only, not counted)'
    : TRADING.test(name)
      ? '  (trading UI, after the first live Frame; capped on its own)'
      : ''
  console.log(`${(size / 1024).toFixed(1).padStart(7)} KB  ${name}${note}`)
}
console.log(`${(stress / 1024).toFixed(1).padStart(7)} KB  Stress mode only`)
console.log(
  `${(trading / 1024).toFixed(1).padStart(7)} KB  trading UI, cap ${TRADING_CAP / 1024} KB gzipped`,
)
console.log(
  `${(total / 1024).toFixed(1).padStart(7)} KB  total, budget ${BUDGET / 1024} KB gzipped`,
)
if (trading > TRADING_CAP) console.error('The trading UI is over its own cap.')
if (total > BUDGET) console.error('Over the JavaScript bundle budget.')
if (trading > TRADING_CAP || total > BUDGET) process.exit(1)
