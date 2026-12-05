import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const script = fileURLToPath(new URL('./bundle-budget.mjs', import.meta.url))

/** A dist/ folder whose files gzip to about the sizes given, in KB. */
function distWith(files) {
  const dir = mkdtempSync(join(tmpdir(), 'budget-'))
  mkdirSync(join(dir, 'assets'))
  for (const [name, kb] of Object.entries(files)) {
    // Random bytes as base64 gzip to about three quarters of their length.
    const text = randomBytes(kb * 1024)
      .toString('base64')
      .slice(0, Math.ceil((kb * 1024 * 4) / 3))
    writeFileSync(join(dir, 'assets', name), text)
  }
  return dir + '/'
}

const run = (dir) => spawnSync(process.execPath, [script, dir], { encoding: 'utf8' })

describe('npm run budget (ADR 0019: the budgets are targets)', () => {
  it('says nothing more when the first load and the trading chunk are within target', () => {
    const out = run(distWith({ 'index-a.js': 100, 'trading-b.js': 20 }))
    expect(out.status).toBe(0)
    expect(out.stderr).toBe('')
  })

  it('warns by how much the first load is over 150 KB, and does not fail', () => {
    const out = run(distWith({ 'index-a.js': 160, 'trading-b.js': 20 }))
    expect(out.status).toBe(0)
    expect(out.stderr).toMatch(/Warning: the first load is \d+\.\d KB over its 150 KB target/)
    expect(out.stderr).not.toMatch(/trading/)
  })

  it('warns by how much the trading chunks are over 25 KB, and does not fail', () => {
    const out = run(distWith({ 'index-a.js': 100, 'trading-b.js': 30 }))
    expect(out.status).toBe(0)
    expect(out.stderr).toMatch(/Warning: the trading chunks are \d+\.\d KB over their 25 KB target/)
  })

  it('still fails when there is no build to measure', () => {
    expect(() =>
      execFileSync(process.execPath, [script, join(tmpdir(), 'no-such-dist/')], { stdio: 'pipe' }),
    ).toThrow()
  })
})
