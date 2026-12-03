import { chromium } from 'playwright'
import { preview } from 'vite'
const out = process.argv[2]
const server = await preview({ preview: { host: '127.0.0.1', port: 4180, strictPort: false }, logLevel: 'silent' })
const base = server.resolvedUrls.local[0]
const browser = await chromium.launch()
for (const theme of ['dark', 'light']) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: theme })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`${base}?stress=1`)
  await page.waitForTimeout(4000)
  const steps = [
    ['after', {}],
    ['x50', { load: 50 }],
    ['paint', { paint: 'message' }],
    ['chart', { paint: 'frame', chart: 'whole' }],
    ['book', { chart: 'layers', book: 'every' }],
    ['parse', { book: 'changed', parse: 'main' }],
    ['back', { parse: 'worker' }],
  ]
  for (const [name, change] of steps) {
    await page.evaluate((c) => window.__lmv.stress.set(c), change)
    await page.waitForTimeout(2500)
    const m = await page.evaluate(() => { const m = window.__lmv.stress.metrics(); return { fps: m.fps.toFixed(0), mps: m.messagesPerSecond.toFixed(0), script: m.scriptMs.toFixed(2) } })
    const status = await page.locator('footer').innerText()
    const conn = await page.locator('[data-state]').first().getAttribute('data-state').catch(() => '?')
    console.log(theme, name, JSON.stringify(m), conn, status.replace(/\s+/g, ' ').slice(0, 160))
  }
  await page.screenshot({ path: `${out}/stress-${theme}.png` })
  console.log(theme, 'errors:', errors)
  await ctx.close()
}
await browser.close()
await new Promise((r) => server.httpServer.close(r))
