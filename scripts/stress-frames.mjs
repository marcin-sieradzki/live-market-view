// Measures frame times in Stress mode (ADR 0008): the built app with `?stress=1` plays the same
// Recording at x1, x10 and x50 its message rate, desktop Chrome with the CPU slowed 4x, once with
// every switch on its "after" and once with each switch alone on its "before". Each row opens a
// fresh page, so a row that falls behind (painting per message queues work) cannot slow the next.
// Prints the Markdown table for the README's "Measurements" section. `RECORDING=/run.lmvr` plays
// that Recording file (put it in public/ or dist/) instead of the fixture minute.
// Run `npm run build` first; the numbers belong to the machine that runs it.
// The functions passed to page.evaluate run in the page.
/* global window, requestAnimationFrame */
import { chromium } from 'playwright'
import { preview } from 'vite'

const SECONDS = Number(process.env.MEASURE_SECONDS ?? 10)
const WARMUP_SECONDS = Number(process.env.WARMUP_SECONDS ?? 3)
const THROTTLE = Number(process.env.THROTTLE ?? 4)
const LOADS = (process.env.LOADS ?? '1,10,50').split(',').map(Number)

const RECORDING = process.env.RECORDING
/** Each row: every switch on its "after", or one switch alone on its "before". */
const ROWS = [
  ['All after', {}],
  ['Paint per message', { paint: 'message' }],
  ['Whole chart every Frame', { chart: 'whole' }],
  ['Every Book cell', { book: 'every' }],
  ['Parse on the main thread', { parse: 'main' }],
]

const server = await preview({
  preview: { host: '127.0.0.1', port: 4173, strictPort: false },
  logLevel: 'silent',
})
const browser = await chromium.launch()

/** A fresh page in Stress mode at `load`, with the switches in `change` on their "before". */
async function open(load, change) {
  const params = new URLSearchParams({ stress: '1', load: String(load), ...change })
  if (RECORDING) params.set('recording', RECORDING)
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await page.goto(`${server.resolvedUrls.local[0]}?${params}`)
  await page.getByRole('img', { name: /Candlestick chart/ }).waitFor()
  // The Stress load is recorded in the worker before it plays; wait until it plays.
  await page.waitForFunction(() => window.__lmv?.stress?.metrics().messagesPerSecond > 0, null, {
    timeout: 30_000,
  })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE })
  return { page, context }
}

/** Frame deltas from requestAnimationFrame over `SECONDS`, plus the status bar's own numbers. */
async function measure(page) {
  await page.evaluate(() => {
    const deltas = []
    let last = performance.now()
    window.__frames = { deltas, stop: false, longFrames: 0 }
    new PerformanceObserver((list) => {
      window.__frames.longFrames += list.getEntries().length
    }).observe({ type: 'long-animation-frame' })
    const tick = (now) => {
      deltas.push(now - last)
      last = now
      if (!window.__frames.stop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await page.waitForTimeout(SECONDS * 1000)
  return page.evaluate(() => {
    window.__frames.stop = true
    const m = window.__lmv.stress.metrics()
    return {
      deltas: window.__frames.deltas.slice(1),
      longFrames: window.__frames.longFrames,
      script: m.scriptMs,
      rate: m.messagesPerSecond,
    }
  })
}

function summarise({ deltas, longFrames, script, rate }) {
  const sorted = [...deltas].sort((a, b) => a - b)
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
  const total = deltas.reduce((sum, d) => sum + d, 0)
  return {
    fps: total > 0 ? (1000 * deltas.length) / total : 0,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    longFrames,
    script,
    rate,
  }
}

const results = []
for (const load of LOADS) {
  for (const [name, change] of ROWS) {
    const { page, context } = await open(load, change)
    await page.waitForTimeout(WARMUP_SECONDS * 1000)
    results.push({ load, name, ...summarise(await measure(page)) })
    await context.close()
    process.stderr.write(`x${load} ${name} done\n`)
  }
}

const ms = (n) => n.toFixed(1)
console.log(
  `Desktop Chrome 1440x900, CPU ${THROTTLE}x slower, ${SECONDS} s per row after ${WARMUP_SECONDS} s warm-up, ?stress=1${RECORDING ? ` playing ${RECORDING}` : ''}\n`,
)
console.log(
  '| Load | Switch on its "before" | FPS | p50 ms | p95 ms | p99 ms | Long frames | Script per Frame ms | Messages/s |',
)
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
for (const r of results) {
  console.log(
    `| x${r.load} | ${r.name} | ${r.fps.toFixed(0)} | ${ms(r.p50)} | ${ms(r.p95)} | ${ms(r.p99)} | ${r.longFrames} | ${ms(r.script)} | ${r.rate.toFixed(0)} |`,
  )
}

await browser.close()
await new Promise((resolve) => server.httpServer.close(resolve))
