// Writes fixtures/coinbase-60s.ndjson: about 60 s of heartbeats and market_trades for BTC-USD and
// ETH-USD in Coinbase Advanced Trade's exact format (docs/coinbase-feed.md), one
// `<receivedAt ms>\t<message json>` per line, with one contiguous sequence_num from 0.
// Prices follow a seeded random walk, so running it again gives the same file.
import { writeFileSync } from 'node:fs'

const OUT = new URL('../fixtures/coinbase-60s.ndjson', import.meta.url)
const START = Date.UTC(2026, 11, 3, 6, 48, 6, 200)
const SECONDS = 60

let seed = 20261203
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}

const markets = [
  { id: 'BTC-USD', cents: 5696243, step: 400, perSecond: 6, size: 0.02, tradeId: 1155430900 },
  { id: 'ETH-USD', cents: 159672, step: 25, perSecond: 4, size: 0.4, tradeId: 859725700 },
]

const iso = (ms, extra = '') => new Date(ms).toISOString().replace('Z', `${extra}Z`)
const nanos = () => String(Math.floor(random() * 1e6)).padStart(6, '0')
const price = (cents) => (cents / 100).toFixed(2)
const size = (base) => (base * (0.05 + random() * 2)).toFixed(8)

function trade(market, time) {
  market.cents += Math.round((random() - 0.5) * market.step)
  market.tradeId += 1
  return {
    product_id: market.id,
    trade_id: String(market.tradeId),
    price: price(market.cents),
    size: size(market.size),
    time: iso(time, String(Math.floor(random() * 1000)).padStart(3, '0')),
    side: random() < 0.5 ? 'BUY' : 'SELL',
  }
}

const messages = []
for (const market of markets) {
  const recent = []
  for (let i = 20; i > 0; i -= 1) recent.push(trade(market, START - i * 900))
  recent.reverse()
  messages.push({ at: START + 150, channel: 'market_trades', type: 'snapshot', trades: recent })
}
for (let s = 0; s < SECONDS; s += 1) {
  messages.push({ at: START + 400 + s * 1000, channel: 'heartbeats', counter: 717 + s })
}
for (const market of markets) {
  let t = START + 300
  const end = START + SECONDS * 1000
  while (t < end) {
    t += Math.max(5, Math.round(-Math.log(1 - random()) * (1000 / market.perSecond)))
    const batch = random() < 0.2 ? 2 + Math.floor(random() * 3) : 1
    const trades = []
    for (let i = 0; i < batch; i += 1) trades.push(trade(market, t - 120 + i))
    trades.reverse()
    messages.push({ at: t, channel: 'market_trades', type: 'update', trades })
  }
}
messages.sort((a, b) => a.at - b.at)

const lines = messages.map((m, seq) => {
  const sent = m.at - 30 - Math.floor(random() * 40)
  const body = {
    channel: m.channel,
    timestamp: iso(sent, nanos()),
    sequence_num: seq,
    events:
      m.channel === 'heartbeats'
        ? [
            {
              current_time: `${new Date(sent).toISOString().replace('T', ' ').replace('Z', '')}1234 +0000 UTC m=+${m.counter}.303198677`,
              heartbeat_counter: m.counter,
            },
          ]
        : [{ type: m.type, trades: m.trades }],
  }
  return `${m.at + 1796280487223 - START - 300}\t${JSON.stringify(body)}`
})
writeFileSync(OUT, lines.join('\n') + '\n')
console.log(`${lines.length} messages written to ${OUT.pathname}`)
