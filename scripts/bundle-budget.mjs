// Fails when the built JavaScript in dist/ (the app and the worker) is over 150 KB gzipped
// (ADR 0015: going over is a finding for the README, not a reason to raise the budget). Chunks
// loaded only in Stress mode (`?stress=1`, ADR 0008; their names start with "stress") are listed
// but not counted: a person using the app never loads them. The trading chunks ("trading",
// ADR 0017: the view's trading UI and the worker's Paper account) load after the first live Frame
// or Order: they are listed apart and together have their own 25 KB cap.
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
// The trading chunks (ADR 0017) load after the first live Frame or Order, so they are not part
// of the first load; together they have a cap of their own, which later tickets grow into.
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
      ? '  (trading, after the first live Frame or Order; capped on its own)'
      : ''
  console.log(`${(size / 1024).toFixed(1).padStart(7)} KB  ${name}${note}`)
}
console.log(`${(stress / 1024).toFixed(1).padStart(7)} KB  Stress mode only`)
console.log(
  `${(trading / 1024).toFixed(1).padStart(7)} KB  trading chunks, cap ${TRADING_CAP / 1024} KB gzipped`,
)
console.log(
  `${(total / 1024).toFixed(1).padStart(7)} KB  total, budget ${BUDGET / 1024} KB gzipped`,
)
if (trading > TRADING_CAP) console.error('The trading chunks are over their own cap.')
if (total > BUDGET) console.error('Over the JavaScript bundle budget.')
if (trading > TRADING_CAP || total > BUDGET) process.exit(1)
