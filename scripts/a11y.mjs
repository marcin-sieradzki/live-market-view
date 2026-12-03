// The axe check (ticket #13): the built app on the recorded Feed (ADR 0008), in both themes, on
// each side tab and with the Book forced Stale by a fixture Gap. Exits 1 on any violation.
// Needs a browser, so it runs on Marcin's computer and is not part of `npm run check`.
// `npm run a11y` builds first.
// The functions passed to page.evaluate run in the page.
/* global window, document */
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
import { preview } from 'vite'

const axeSource = createRequire(import.meta.url).resolve('axe-core/axe.min.js')

const server = await preview({
  preview: { host: '127.0.0.1', port: 4173, strictPort: false },
  logLevel: 'silent',
})
const base = server.resolvedUrls.local[0]
const browser = await chromium.launch()

/** Runs axe on the page as it stands; returns one line per violation. */
async function audit(page, where) {
  await page.addScriptTag({ path: axeSource })
  const violations = await page.evaluate(async () => {
    const result = await window.axe.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'],
      },
    })
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
    }))
  })
  console.log(`${violations.length === 0 ? 'ok  ' : 'FAIL'} ${where}`)
  return violations.map(
    (v) => `${where}: ${v.id} (${v.impact}) ${v.help}\n    ${v.targets.join('\n    ')}`,
  )
}

const failures = []
for (const theme of ['light', 'dark']) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    colorScheme: theme,
  })
  await page.goto(`${base}?feed=fixture`)
  await page.waitForFunction(
    () => document.querySelector('header [data-state]')?.textContent === 'live',
  )
  await page.waitForTimeout(1500)
  for (const tab of ['Order book', 'Trades', 'Depth']) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
    await page.waitForTimeout(500)
    failures.push(...(await audit(page, `${theme}, ${tab} tab`)))
  }
  // A Gap 3 s in: the Book is Stale until the next snapshot rebuilds it (ADR 0007).
  await page.goto(`${base}?feed=fixture&gap=3`)
  await page.waitForFunction(
    () => document.querySelector('[data-book-panel]')?.dataset.stale === 'true',
    null,
    { timeout: 15_000 },
  )
  failures.push(...(await audit(page, `${theme}, Stale Book`)))
  await page.close()
}

await browser.close()
await server.close()
if (failures.length > 0) {
  console.error(`\n${failures.length} axe violation(s):\n${failures.join('\n')}`)
  process.exit(1)
}
console.log('\nNo axe violations in either theme.')
