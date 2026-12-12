// Hill-climbing measurement: main-thread busy time per second of Stress playback, A/B interleaved.
// `DISTS=dist-a,dist-b node scripts/perf-hill.mjs` serves each built copy and alternates them,
// SAMPLES fresh pages each, so both see the same machine state. Metric: CDP Performance
// TaskDuration (all main-thread work: script, style, layout, paint) per wall second, at
// LOAD (x10) with the CPU slowed THROTTLE (4x). Also prints script, style+layout, frame p95.
/* global window, requestAnimationFrame */
import { chromium } from 'playwright'
import { preview } from 'vite'

const SECONDS = Number(process.env.MEASURE_SECONDS ?? 8)
const WARMUP = Number(process.env.WARMUP_SECONDS ?? 3)
const THROTTLE = Number(process.env.THROTTLE ?? 4)
const LOAD = process.env.LOAD ?? '10'
const SAMPLES = Number(process.env.SAMPLES ?? 5)
const PANEL = process.env.PANEL ?? ''
const DISTS = (process.env.DISTS ?? 'dist').split(',')

const servers = []
for (const outDir of DISTS) {
  servers.push(
    await preview({
      build: { outDir },
      preview: { host: '127.0.0.1', port: 4300 + servers.length, strictPort: true },
      logLevel: 'silent',
    }),
  )
}
const browser = await chromium.launch()

async function sample(server) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await page.goto(`${server.resolvedUrls.local[0]}?stress=1&load=${LOAD}`)
  await page.getByRole('img', { name: /Candlestick chart/ }).waitFor()
  await page.waitForFunction(() => window.__lmv?.stress?.metrics().messagesPerSecond > 0, null, {
    timeout: 30_000,
  })
  if (PANEL) await page.getByRole('tab', { name: new RegExp(PANEL, 'i') }).click()
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE })
  await cdp.send('Performance.enable')
  await page.waitForTimeout(WARMUP * 1000)
  const read = async () =>
    Object.fromEntries(
      (await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]),
    )
  await page.evaluate(() => {
    const deltas = []
    let last = performance.now()
    window.__f = { deltas, stop: false }
    const tick = (now) => {
      deltas.push(now - last)
      last = now
      if (!window.__f.stop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const a = await read()
  await page.waitForTimeout(SECONDS * 1000)
  const b = await read()
  const deltas = await page.evaluate(() => {
    window.__f.stop = true
    return window.__f.deltas.slice(1)
  })
  const rate = await page.evaluate(() => window.__lmv.stress.metrics().messagesPerSecond)
  await context.close()
  const wall = b.Timestamp - a.Timestamp
  const d = (k) => ((b[k] - a[k]) * 1000) / wall
  const sorted = [...deltas].sort((x, y) => x - y)
  return {
    busy: d('TaskDuration'),
    script: d('ScriptDuration'),
    styleLayout: d('RecalcStyleDuration') + d('LayoutDuration'),
    fps: deltas.length / wall,
    p95: sorted[Math.floor(0.95 * sorted.length)],
    rate,
  }
}

const results = DISTS.map(() => [])
for (let i = 0; i < SAMPLES; i++) {
  for (let j = 0; j < DISTS.length; j++) {
    const r = await sample(servers[j])
    results[j].push(r)
    process.stderr.write(`${DISTS[j]} #${i + 1}: busy ${r.busy.toFixed(0)} ms/s\n`)
  }
}
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}
console.log(
  `x${LOAD}, CPU ${THROTTLE}x, ${SAMPLES} samples of ${SECONDS} s, panel ${PANEL || 'book'}`,
)
console.log(
  '| Build | Main-thread busy ms/s | Script ms/s | Style+layout ms/s | FPS | p95 frame ms | msg/s |',
)
console.log('| --- | --- | --- | --- | --- | --- | --- |')
DISTS.forEach((name, j) => {
  const m = (k) => median(results[j].map((r) => r[k])).toFixed(1)
  console.log(
    `| ${name} | ${m('busy')} | ${m('script')} | ${m('styleLayout')} | ${m('fps')} | ${m('p95')} | ${m('rate')} |`,
  )
})
console.log(JSON.stringify(results.map((rs) => rs.map((r) => Math.round(r.busy)))))
await browser.close()
for (const s of servers) await new Promise((r) => s.httpServer.close(r))
