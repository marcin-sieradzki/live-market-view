// Writes fixtures/coinbase-60s.ndjson: about 60 s of heartbeats, market_trades and level2 for
// BTC-USD and ETH-USD in Coinbase Advanced Trade's exact format (docs/coinbase-feed.md), one
// `<receivedAt ms>\t<message json>` per line, with one contiguous sequence_num from 0.
// Prices follow a seeded random walk, so running it again gives the same file. The Book has its own
// seed, so adding it left every Trade as it was; its Levels stay on their side of the last Trade.
import { writeFileSync } from 'node:fs'

const OUT = new URL('../fixtures/coinbase-60s.ndjson', import.meta.url)
const START = Date.UTC(2026, 11, 3, 6, 48, 6, 200)
const SECONDS = 60

let seed = 20261203
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}

let bookSeed = 4242
function bookRandom() {
  bookSeed = (bookSeed * 1664525 + 1013904223) >>> 0
  return bookSeed / 2 ** 32
}

// `gap`: the widest step between neighbouring Levels in the snapshot, in cents; `reach`: how far
// from the last Trade an update lands, in cents.
const markets = [
  {
    id: 'BTC-USD',
    cents: 5696243,
    step: 400,
    perSecond: 6,
    size: 0.02,
    tradeId: 1155430900,
    gap: 40,
    reach: 600,
    lot: 0.4,
    path: [],
  },
  {
    id: 'ETH-USD',
    cents: 159672,
    step: 25,
    perSecond: 4,
    size: 0.4,
    tradeId: 859725700,
    gap: 3,
    reach: 60,
    lot: 6,
    path: [],
  },
]

const iso = (ms, extra = '') => new Date(ms).toISOString().replace('Z', `${extra}Z`)
const nanos = () => String(Math.floor(random() * 1e6)).padStart(6, '0')
const price = (cents) => (cents / 100).toFixed(2)
const size = (base) => (base * (0.05 + random() * 2)).toFixed(8)

function trade(market, time) {
  market.cents += Math.round((random() - 0.5) * market.step)
  market.tradeId += 1
  market.path.push({ time, cents: market.cents })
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
// level2: a snapshot per Market, then about 8 updates a second each, kept either side of the
// last Trade's price. Real snapshots hold tens of thousands of Levels; 400 a side is enough here.
const LEVELS = 400
const lotSize = (lot) => (lot * bookRandom() ** 3 + 0.00001).toFixed(8)
const level = (side, cents, quantity, time) => ({
  side,
  event_time: iso(time, '000'),
  price_level: price(cents),
  new_quantity: quantity,
})
for (const market of markets) {
  const path = [...market.path].sort((a, b) => a.time - b.time)
  let p = 0
  const priceAt = (t) => {
    while (p + 1 < path.length && path[p + 1].time <= t) p += 1
    return path[p].cents
  }
  const bids = new Map()
  const asks = new Map()
  const snapshotAt = START + 100
  const mid = priceAt(snapshotAt)
  const snapshot = []
  for (const [side, book, sign] of [
    ['bid', bids, -1],
    ['offer', asks, 1],
  ]) {
    let cents = mid
    for (let i = 0; i < LEVELS; i += 1) {
      cents += sign * (1 + Math.floor(bookRandom() * market.gap))
      const quantity = lotSize(market.lot)
      book.set(cents, quantity)
      snapshot.push(level(side, cents, quantity, snapshotAt))
    }
  }
  messages.push({ at: snapshotAt, channel: 'l2_data', type: 'snapshot', market, updates: snapshot })

  let t = snapshotAt
  const end = START + SECONDS * 1000
  while (t < end) {
    t += 20 + Math.round(bookRandom() * 230)
    const last = priceAt(t)
    const updates = []
    const set = (side, book, cents, quantity) => {
      if (quantity === '0') book.delete(cents)
      else book.set(cents, quantity)
      updates.push(level(side, cents, quantity, t - 40))
    }
    // The last Trade moved through these: they have been taken.
    for (const cents of [...bids.keys()]) if (cents >= last) set('bid', bids, cents, '0')
    for (const cents of [...asks.keys()]) if (cents <= last) set('offer', asks, cents, '0')
    const count = 1 + Math.floor(bookRandom() * 6)
    for (let i = 0; i < count; i += 1) {
      const isBid = bookRandom() < 0.5
      const [side, book, sign] = isBid ? ['bid', bids, -1] : ['offer', asks, 1]
      const cents = last + sign * (1 + Math.floor(bookRandom() ** 2 * market.reach))
      const remove = book.has(cents) && bookRandom() < 0.35
      set(side, book, cents, remove ? '0' : lotSize(market.lot))
    }
    messages.push({ at: t, channel: 'l2_data', type: 'update', market, updates })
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
        : m.channel === 'l2_data'
          ? [{ type: m.type, product_id: m.market.id, updates: m.updates }]
          : [{ type: m.type, trades: m.trades }],
  }
  return `${m.at + 1796280487223 - START - 300}\t${JSON.stringify(body)}`
})
writeFileSync(OUT, lines.join('\n') + '\n')
console.log(`${lines.length} messages written to ${OUT.pathname}`)
