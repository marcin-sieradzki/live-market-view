// Measures the built JavaScript in dist/ (the app and the worker) against its targets (ADR 0019):
// 150 KB gzipped for the first load, 25 KB for the trading chunks. Going over is a warning and a
// number for the README, a debt to work down; it does not fail the check. Chunks loaded only in
// Stress mode (`?stress=1`, ADR 0008; their names start with "stress") are listed but not counted:
// a person using the app never loads them. The trading chunks ("trading", ADR 0017: the view's
// trading UI and the worker's Paper account) load after the first live Frame or Order: they are
// listed apart and together have their own target. The Market picker ("MarketPicker", ADR 0018)
// loads on its first open, in a chunk with a target of its own.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const BUDGET = 150 * 1024
// Another folder to measure may be named, as the script's own test does.
const dir = process.argv[2] ?? new URL('../dist/', import.meta.url).pathname

function* jsFiles(path) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name)
    if (entry.isDirectory()) yield* jsFiles(full)
    else if (entry.name.endsWith('.js')) yield full
  }
}

const STRESS_ONLY = /(^|\/)stress[^/]*\.js$/i
// The trading chunks (ADR 0017) load after the first live Frame or Order, so they are not part
// of the first load; together they have a target of their own.
const TRADING = /(^|\/)trading[^/]*\.js$/i
const TRADING_CAP = 25 * 1024
const PICKER = /(^|\/)MarketPicker[^/]*\.js$/
const PICKER_CAP = 36 * 1024

const files = [...jsFiles(dir)].map((file) => ({
  name: file.slice(dir.length),
  text: readFileSync(file, 'utf8'),
}))
// A chunk named for no group that only the picker's chunks import (ui-sdk's Dialog splits off a
// part of its own) is part of the picker too.
const isPicker = new Set(files.filter((f) => PICKER.test(f.name)).map((f) => f.name))
for (let grew = true; grew;) {
  grew = false
  for (const { name } of files) {
    if (isPicker.has(name) || STRESS_ONLY.test(name) || TRADING.test(name)) continue
    const base = name.split('/').pop()
    const importers = files.filter((f) => f.name !== name && f.text.includes(base))
    if (importers.length > 0 && importers.every((f) => isPicker.has(f.name))) {
      isPicker.add(name)
      grew = true
    }
  }
}

let total = 0
let stress = 0
let trading = 0
let picker = 0
for (const { name, text } of files) {
  const size = gzipSync(text, { level: 9 }).length
  if (STRESS_ONLY.test(name)) stress += size
  else if (TRADING.test(name)) trading += size
  else if (isPicker.has(name)) picker += size
  else total += size
  const note = STRESS_ONLY.test(name)
    ? '  (Stress mode only, not counted)'
    : TRADING.test(name)
      ? '  (trading, after the first live Frame or Order; with a target of its own)'
      : isPicker.has(name)
        ? '  (Market picker, on its first open; with a target of its own)'
        : ''
  console.log(`${(size / 1024).toFixed(1).padStart(7)} KB  ${name}${note}`)
}
console.log(`${(stress / 1024).toFixed(1).padStart(7)} KB  Stress mode only`)
console.log(
  `${(trading / 1024).toFixed(1).padStart(7)} KB  trading chunks, target ${TRADING_CAP / 1024} KB gzipped`,
)
console.log(
  `${(picker / 1024).toFixed(1).padStart(7)} KB  Market picker chunk, target ${PICKER_CAP / 1024} KB gzipped`,
)
console.log(
  `${(total / 1024).toFixed(1).padStart(7)} KB  first load, target ${BUDGET / 1024} KB gzipped`,
)
const over = (what, size, target, its = 'its') => {
  if (size <= target) return
  const by = ((size - target) / 1024).toFixed(1)
  console.error(`Warning: ${what} ${by} KB over ${its} ${target / 1024} KB target (ADR 0019).`)
}
over('the first load is', total, BUDGET)
over('the trading chunks are', trading, TRADING_CAP, 'their')
over('the Market picker chunk is', picker, PICKER_CAP)
