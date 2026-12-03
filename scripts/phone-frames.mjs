// Measures frame times on a phone: the built app on the recorded Feed (ADR 0008), in Playwright's
// Pixel 7 emulation with the CPU slowed 6x, while it sits at Latest, while one finger pans the
// chart and while two fingers pinch it. Prints a Markdown table for the README's "Phone" section.
// Run `npm run build` first; the numbers belong to the machine that runs it.
// The functions passed to page.evaluate run in the page.
/* global window, requestAnimationFrame */
import { chromium, devices } from 'playwright'
import { preview } from 'vite'

const SECONDS = Number(process.env.MEASURE_SECONDS ?? 15)
const THROTTLE = Number(process.env.THROTTLE ?? 6)

const server = await preview({
  preview: { host: '127.0.0.1', port: 4173, strictPort: false },
  logLevel: 'silent',
})
const url = `${server.resolvedUrls.local[0]}?feed=fixture`
const browser = await chromium.launch()

/** Frame deltas from requestAnimationFrame while `act` runs, then summed up. */
async function measure(page, act) {
  await page.evaluate(() => {
    const deltas = []
    let last = performance.now()
    window.__frames = { deltas, stop: false }
    const tick = (now) => {
      deltas.push(now - last)
      last = now
      if (!window.__frames.stop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await act()
  const deltas = await page.evaluate(() => {
    window.__frames.stop = true
    return window.__frames.deltas.slice(1)
  })
  const script = await page.locator('footer').innerText()
  return summarise(deltas, script.match(/SCRIPT\s+([\d.]+) ms/i)?.[1] ?? '—')
}

function summarise(deltas, script) {
  const sorted = [...deltas].sort((a, b) => a - b)
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
  const total = deltas.reduce((sum, d) => sum + d, 0)
  return {
    fps: total > 0 ? (1000 * deltas.length) / total : 0,
    p50: at(0.5),
    p95: at(0.95),
    max: sorted.at(-1) ?? 0,
    // A frame over 1.5 vsyncs at 60 Hz missed at least one.
    dropped: deltas.filter((d) => d > 25).length / Math.max(1, deltas.length),
    script,
  }
}

const context = await browser.newContext({ ...devices['Pixel 7'] })
const page = await context.newPage()
const cdp = await context.newCDPSession(page)
const chart = page.getByRole('img', { name: /Candlestick chart/ })
await page.goto(url)
await chart.waitFor()
await page.waitForTimeout(3000)
await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE })

const box = await chart.boundingBox()
const y = box.y + box.height / 3
const touch = (type, points) =>
  cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map(([x, py], id) => ({ x, y: py, id })),
  })
/** Repeats a gesture, finger positions at t from 0 to 1, until the time is up. */
async function gesture(fingers) {
  const end = Date.now() + SECONDS * 1000
  while (Date.now() < end) {
    await touch('touchStart', fingers(0))
    for (let i = 1; i <= 30; i += 1) {
      await touch('touchMove', fingers(i / 30))
      await page.waitForTimeout(16)
    }
    await touch('touchEnd', [])
  }
}
const left = box.x + box.width * 0.2
const mid = box.x + box.width * 0.45
const swing = (t) => Math.sin(t * Math.PI) * box.width * 0.5

const rows = [
  ['At Latest', await measure(page, () => page.waitForTimeout(SECONDS * 1000))],
  ['One-finger pan', await measure(page, () => gesture((t) => [[left + swing(t), y]]))],
  [
    'Pinch',
    await measure(page, () =>
      gesture((t) => [
        [mid - 20 - swing(t) / 4, y],
        [mid + 20 + swing(t) / 4, y],
      ]),
    ),
  ],
]

const ms = (n) => `${n.toFixed(1)} ms`
console.log(`Pixel 7 emulation, CPU ${THROTTLE}x slower, ${SECONDS} s each, ?feed=fixture\n`)
console.log(
  '| While | FPS | Frame p50 | Frame p95 | Longest | Frames over 25 ms | Script per Frame |',
)
console.log('| --- | --- | --- | --- | --- | --- | --- |')
for (const [name, r] of rows) {
  const dropped = `${(r.dropped * 100).toFixed(1)} %`
  console.log(
    `| ${name} | ${r.fps.toFixed(0)} | ${ms(r.p50)} | ${ms(r.p95)} | ${ms(r.max)} | ${dropped} | ${r.script} ms |`,
  )
}

await browser.close()
await new Promise((resolve) => server.httpServer.close(resolve))
