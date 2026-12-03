// Writes fixtures/coinbase-candles-1m.json: what the Exchange API's candles endpoint
// (docs/coinbase-feed.md) would give for BTC-USD and ETH-USD at granularity 60, 3,000 rows each,
// `[time, low, high, open, close, volume]` newest first, as JSON numbers. The newest row is the
// minute the feed fixture (coinbase-60s.ndjson) starts in, and its close is that fixture's first
// price, so the backfilled Candles run into the Trades. A seeded random walk, run backwards from
// there, gives the same file every time.
import { writeFileSync } from 'node:fs'

const OUT = new URL('../fixtures/coinbase-candles-1m.json', import.meta.url)
const NEWEST = Date.UTC(2026, 11, 3, 6, 48) / 1000
const ROWS = 3000

let seed = 20261204
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}
const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())

const markets = [
  { id: 'BTC-USD', close: 56962.43, move: 0.0006, volume: 9, places: 8 },
  { id: 'ETH-USD', close: 1596.72, move: 0.0008, volume: 160, places: 8 },
]

const out = {}
for (const market of markets) {
  const rows = []
  let close = market.close
  // Slow swings on top of the noise, so the chart has a shape at every zoom.
  let trend = 0
  for (let i = 0; i < ROWS; i += 1) {
    trend = trend * 0.97 + normal() * market.move * 0.08
    const open = close * (1 - trend - normal() * market.move)
    const wick = () => Math.abs(normal()) * market.move * 0.6 * close
    const high = Math.max(open, close) + wick()
    const low = Math.min(open, close) - wick()
    const busy = 1 + Math.abs(open - close) / (close * market.move)
    const volume = market.volume * (0.3 + random() * 1.4) * busy
    const cents = (p) => Math.round(p * 100) / 100
    rows.push([
      NEWEST - i * 60,
      cents(low),
      cents(high),
      cents(open),
      cents(close),
      Number(volume.toFixed(market.places)),
    ])
    close = open
  }
  out[market.id] = rows
}
writeFileSync(OUT, JSON.stringify(out) + '\n')
console.log(`${ROWS} rows per Market written to ${OUT.pathname}`)
