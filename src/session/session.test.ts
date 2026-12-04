import { describe, expect, it } from 'vitest'
import type { MarketEvent, MarketId } from '../market/market-state.ts'
import { decodeRecording } from './recording-file.ts'
import { createSession, type PaperDesk } from './session.ts'
import { createPaperDesk } from './trading.ts'

const heartbeat: MarketEvent = { kind: 'heartbeat', seq: 1, receivedAt: 0, counter: 1 }

describe('the Session’s stats in the Frame update', () => {
  it('counts the Feed messages and market events received since the last pull', () => {
    const session = createSession()
    session.countMessage()
    session.receive(heartbeat)
    session.countMessage()
    session.receive(heartbeat)
    session.receive(heartbeat)
    expect(session.takeFrameUpdate()?.stats).toEqual({ messages: 2, events: 3 })
  })

  it('starts counting again from zero after each pull', () => {
    const session = createSession()
    session.countMessage()
    session.takeFrameUpdate()
    expect(session.takeFrameUpdate()).toBeNull()
    session.countMessage()
    expect(session.takeFrameUpdate()?.stats).toEqual({ messages: 1, events: 0 })
  })
})

const T0 = 1_796_280_480_000

function tradeAt(receivedAt: number, price: number, market: MarketId = 'BTC-USD'): MarketEvent {
  return {
    kind: 'trade',
    seq: receivedAt,
    receivedAt,
    market,
    tradeId: receivedAt,
    price,
    size: 1,
    side: 'buy',
    time: receivedAt - 30,
  }
}

/** A Session that received one BTC-USD Trade a second for `seconds`, priced 1000 + its second. */
function sessionWithTrades(seconds: number) {
  let now = T0
  const session = createSession({ now: () => now })
  for (let s = 0; s <= seconds; s += 1) session.receive(tradeAt(T0 + s * 1000, 1000 + s))
  now = T0 + seconds * 1000
  session.takeFrameUpdate()
  return {
    session,
    at: (ms: number) => {
      now = T0 + ms
    },
  }
}

describe('Replay through the Session', () => {
  it('starts at the Recording’s start, playing, and shows the state there', () => {
    const { session } = sessionWithTrades(60)
    session.command({ do: 'enter' })
    const update = session.takeFrameUpdate()
    expect(update?.reset).toBe(true)
    expect(update?.clock).toEqual({
      source: 'replay',
      playing: true,
      speed: 5,
      start: T0,
      end: T0 + 60_000,
      playhead: T0,
      markets: ['BTC-USD'],
    })
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(1000)
  })

  it('moves the Playhead by the time passed times the speed, paced by receive time', () => {
    const { session, at } = sessionWithTrades(60)
    session.command({ do: 'enter' })
    session.takeFrameUpdate()
    at(61_000)
    let update = session.takeFrameUpdate()
    expect(update?.clock?.playhead).toBe(T0 + 5_000)
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(1005)
    session.command({ do: 'speed', speed: 20 })
    at(62_000)
    update = session.takeFrameUpdate()
    expect(update?.clock?.playhead).toBe(T0 + 25_000)
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(1025)
  })

  it('holds the Playhead while paused, and goes on from there when played', () => {
    const { session, at } = sessionWithTrades(60)
    session.command({ do: 'enter' })
    session.command({ do: 'pause' })
    session.takeFrameUpdate()
    at(70_000)
    expect(session.takeFrameUpdate()).toBeNull()
    session.command({ do: 'play' })
    at(71_000)
    expect(session.takeFrameUpdate()?.clock).toMatchObject({ playing: true, playhead: T0 + 5_000 })
  })

  it('seeks, and steps 10 s either way within the Recording', () => {
    const { session } = sessionWithTrades(60)
    session.command({ do: 'enter' })
    session.command({ do: 'pause' })
    session.command({ do: 'seek', playhead: T0 + 30_500 })
    let update = session.takeFrameUpdate()
    expect(update?.reset).toBe(true)
    expect(update?.clock?.playhead).toBe(T0 + 30_500)
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(1030)
    session.command({ do: 'step', by: -10_000 })
    update = session.takeFrameUpdate()
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(1020)
    session.command({ do: 'step', by: -40_000 })
    expect(session.takeFrameUpdate()?.clock?.playhead).toBe(T0)
  })

  it('keeps recording live events during Replay, and Back to live shows them', () => {
    const { session, at } = sessionWithTrades(60)
    session.command({ do: 'enter' })
    session.command({ do: 'pause' })
    session.takeFrameUpdate()
    session.receive(tradeAt(T0 + 61_000, 2000))
    at(61_000)
    expect(session.takeFrameUpdate()?.clock).toMatchObject({ source: 'replay', end: T0 + 61_000 })
    session.command({ do: 'live' })
    const update = session.takeFrameUpdate()
    expect(update?.reset).toBe(true)
    expect(update?.clock).toMatchObject({ source: 'live', playhead: T0 + 61_000 })
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(2000)
  })

  it('goes back to live when the Playhead reaches now', () => {
    const { session, at } = sessionWithTrades(60)
    session.command({ do: 'enter' })
    session.command({ do: 'speed', speed: 20 })
    session.takeFrameUpdate()
    at(64_000)
    expect(session.takeFrameUpdate()?.clock).toMatchObject({
      source: 'replay',
      playhead: T0 + 60_000,
    })
    const update = session.takeFrameUpdate()
    expect(update?.reset).toBe(true)
    expect(update?.clock?.source).toBe('live')
  })

  it('keeps counting the live Feed’s messages for the status bar during Replay', () => {
    const { session } = sessionWithTrades(10)
    session.command({ do: 'enter' })
    session.command({ do: 'pause' })
    session.takeFrameUpdate()
    session.countMessage()
    session.receive(tradeAt(T0 + 11_000, 5))
    expect(session.takeFrameUpdate()?.stats).toEqual({ messages: 1, events: 1 })
  })
})

describe('Replay across Markets (ADR 0018)', () => {
  /** BTC-USD throughout; SOL-USD streamed from 20 s on, as a tab opened then. */
  function sessionWithSol() {
    let now = T0
    const session = createSession({ now: () => now })
    session.receive({ kind: 'streams', receivedAt: T0, markets: ['BTC-USD'] })
    for (let s = 0; s <= 60; s += 1) {
      if (s === 20)
        session.receive({
          kind: 'streams',
          receivedAt: T0 + s * 1000,
          markets: ['BTC-USD', 'SOL-USD'],
        })
      session.receive(tradeAt(T0 + s * 1000, 1000 + s))
      if (s >= 20) session.receive(tradeAt(T0 + s * 1000 + 1, 50 + s, 'SOL-USD'))
    }
    now = T0 + 60_000
    session.takeFrameUpdate()
    return session
  }

  it('reports the Markets the Recording holds at the Playhead, and none while live', () => {
    const session = sessionWithSol()
    expect(session.takeFrameUpdate()?.clock?.markets).toBeUndefined()
    session.command({ do: 'enter' })
    session.command({ do: 'pause' })
    session.command({ do: 'seek', playhead: T0 + 10_000 })
    expect(session.takeFrameUpdate()?.clock?.markets).toEqual(['BTC-USD'])
    session.command({ do: 'seek', playhead: T0 + 30_000 })
    expect(session.takeFrameUpdate()?.clock?.markets).toEqual(['BTC-USD', 'SOL-USD'])
  })

  it('keeps the Playhead when the Market shown changes', () => {
    const session = sessionWithSol()
    session.command({ do: 'enter' })
    session.command({ do: 'pause' })
    session.command({ do: 'seek', playhead: T0 + 30_500 })
    const sought = session.takeFrameUpdate({ market: 'BTC-USD', panel: 'trades' })
    expect(sought?.markets['SOL-USD']?.lastPrice).toBe(80)
    const update = session.takeFrameUpdate({ market: 'SOL-USD', panel: 'depth' })
    expect(update?.clock).toBeUndefined()
    expect(update?.reset).toBeUndefined()
    expect(update?.markets['SOL-USD']?.depth).toBeDefined()
    expect(session.takeFrameUpdate({ market: 'SOL-USD', panel: 'depth' })?.clock).toBeUndefined()
  })

  it('names a loaded file’s Markets until Back to live', async () => {
    const saved = await decodeRecording(await sessionWithSol().exportRecording())
    const session = createSession({ now: () => T0 + 7_200_000 })
    session.load(saved, 'sol.lmvr')
    expect(session.takeFrameUpdate()?.clock?.recorded).toEqual(['BTC-USD', 'SOL-USD'])
  })
})

describe('a Recording file in the Session', () => {
  it('exports the Recording, and loading it replays that file from its start', async () => {
    const { session: recorded } = sessionWithTrades(60)
    const bytes = await recorded.exportRecording()
    // Another Session, hours later, with live trades of its own.
    let now = T0 + 7_200_000
    const session = createSession({ now: () => now })
    session.receive(tradeAt(now, 9999))
    session.takeFrameUpdate()
    session.load(await decodeRecording(bytes), 'btc.lmvr')
    let update = session.takeFrameUpdate()
    expect(update?.reset).toBe(true)
    expect(update?.clock).toEqual({
      source: 'replay',
      file: 'btc.lmvr',
      recorded: ['BTC-USD'],
      playing: true,
      speed: 5,
      start: T0,
      end: T0 + 60_000,
      playhead: T0,
      markets: ['BTC-USD'],
    })
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(1000)
    now += 2_000
    session.command({ do: 'seek', playhead: T0 + 30_500 })
    update = session.takeFrameUpdate()
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(1030)
  })

  it('pauses at the end of a loaded file rather than going live', async () => {
    const { session: recorded } = sessionWithTrades(60)
    const saved = await decodeRecording(await recorded.exportRecording())
    let now = T0 + 7_200_000
    const session = createSession({ now: () => now })
    session.load(saved, 'a.lmvr')
    session.command({ do: 'speed', speed: 20 })
    session.takeFrameUpdate()
    now += 10_000
    const update = session.takeFrameUpdate()
    expect(update?.clock).toMatchObject({ source: 'replay', playing: false, playhead: T0 + 60_000 })
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(1060)
  })

  it('Back to live leaves the file and shows the live events recorded meanwhile', async () => {
    const { session: recorded } = sessionWithTrades(60)
    const saved = await decodeRecording(await recorded.exportRecording())
    const now = T0 + 7_200_000
    const session = createSession({ now: () => now })
    session.load(saved, 'a.lmvr')
    session.takeFrameUpdate()
    session.receive(tradeAt(now, 4242))
    session.command({ do: 'live' })
    const update = session.takeFrameUpdate()
    expect(update?.clock).toMatchObject({ source: 'live', end: now, playhead: now })
    expect(update?.clock?.file).toBeUndefined()
    expect(update?.clock?.recorded).toBeUndefined()
    expect(update?.markets['BTC-USD']?.lastPrice).toBe(4242)
  })
})

describe('the Paper account in the Session', () => {
  const book = (seq: number, bid: number, ask: number): MarketEvent => ({
    kind: 'book',
    seq,
    receivedAt: T0 + seq,
    market: 'BTC-USD',
    snapshot: true,
    bids: [bid, 1_000_000_000],
    asks: [ask, 1_000_000_000],
  })
  const increments: MarketEvent = {
    kind: 'increments',
    receivedAt: T0,
    market: 'BTC-USD',
    increments: { price: '0.01', size: '0.00000001' },
  }

  it('liquidates a live Position on the Book change that crosses its liquidation price', async () => {
    const session = createSession({ now: () => T0 })
    session.attachPaper(await createPaperDesk({ storage: null }))
    session.receive(increments)
    session.receive(book(1, 9999, 10000))
    session.trade({
      do: 'order',
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: 100_000_000 },
      leverage: 10,
    })
    expect(session.takeFrameUpdate()?.account?.positions[0]?.liquidation).toBe(9045)
    session.receive(book(2, 9040, 9041))
    expect(session.takeFrameUpdate()?.account?.positions).toEqual([])
  })

  it('names as Held the Markets with a Position or a resting Order (ADR 0018)', async () => {
    const session = createSession({ now: () => T0 })
    session.attachPaper(await createPaperDesk({ storage: null }))
    session.receive(increments)
    session.receive(book(1, 9999, 10000))
    session.takeFrameUpdate()
    expect(session.held()).toEqual([])
    session.trade({ do: 'order', market: 'BTC-USD', side: 'buy', size: { usd: 100_000_000 } })
    session.trade({
      do: 'limit',
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: 100_000_000 },
      price: 9000,
    })
    session.takeFrameUpdate()
    expect(session.held()).toEqual(['BTC-USD'])
    session.trade({ do: 'close', market: 'BTC-USD' })
    session.takeFrameUpdate()
    // The resting Order still holds it.
    expect(session.held()).toEqual(['BTC-USD'])
  })

  it('applies the Trades that arrive while the Paper account loads, in order, once it attaches', () => {
    const session = createSession({ now: () => T0 })
    session.receive(increments)
    // The worker starts loading the account's chunk: catch-up fetches Candles meanwhile.
    session.paperLoading()
    session.receive(book(1, 9999, 10000))
    session.receive(tradeAt(T0 + 1, 9900))
    session.receive(tradeAt(T0 + 2, 9899))
    const applied: number[] = []
    const desk = {
      apply(event: MarketEvent) {
        if (event.kind === 'trade') applied.push(event.price)
        return []
      },
      value: () => undefined,
      news: () => [],
    } as unknown as PaperDesk
    session.attachPaper(desk)
    expect(applied).toEqual([9900, 9899])
    session.receive(tradeAt(T0 + 3, 9898))
    expect(applied).toEqual([9900, 9899, 9898])
  })

  it('fills a resting limit Order when a live Trade prints through its price', async () => {
    const session = createSession({ now: () => T0 })
    session.receive(increments)
    session.receive(book(1, 9999, 10000))
    session.attachPaper(await createPaperDesk({ storage: null }))
    const placed = session.trade({
      do: 'limit',
      market: 'BTC-USD',
      side: 'buy',
      price: 9900,
      size: { usd: 99_000_000 },
    })
    expect(placed).toMatchObject({ filled: false, resting: { id: 1 } })
    expect(session.takeFrameUpdate()?.account?.orders).toHaveLength(1)

    session.receive(tradeAt(T0 + 1, 9900))
    expect(session.takeFrameUpdate()?.account?.orders).toBeUndefined()
    session.receive(tradeAt(T0 + 2, 9899))
    const account = session.takeFrameUpdate()?.account
    expect(account?.orders).toEqual([])
    expect(account?.positions).toMatchObject([{ side: 'long', entry: 9900 }])
  })

  it('estimates the ticket from the live Book, sending it only when it changed', async () => {
    const session = createSession({ now: () => T0 })
    session.attachPaper(await createPaperDesk({ storage: null }))
    session.receive({
      kind: 'increments',
      receivedAt: T0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    session.receive(book(1, 9999, 10000))
    expect(session.takeFrameUpdate()?.estimate).toBeUndefined()
    session.setTicket({ market: 'BTC-USD', side: 'buy', size: { usd: 50_000_000 }, leverage: 1 })
    expect(session.takeFrameUpdate()?.estimate?.order).toMatchObject({
      filled: true,
      price: 10000,
      size: 50_000_000,
    })
    expect(session.takeFrameUpdate()?.estimate).toBeUndefined()
    session.receive(book(2, 10009, 10010))
    expect(session.takeFrameUpdate()?.estimate?.order).toMatchObject({ price: 10010 })
    session.setTicket(null)
    expect(session.takeFrameUpdate()?.estimate).toBeNull()
  })
})

describe('Take-profit and Stop-loss through the Session (ADR 0017)', () => {
  const BTC = 100_000_000
  const book = (seq: number, bid: number, ask: number): MarketEvent => ({
    kind: 'book',
    seq,
    receivedAt: 0,
    market: 'BTC-USD',
    snapshot: true,
    bids: [bid, 10 * BTC],
    asks: [ask, 10 * BTC],
  })
  const trade = (n: number, price: number) => tradeAt(T0 + n, price)

  async function trading() {
    const session = createSession()
    session.receive({
      kind: 'increments',
      receivedAt: 0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    session.receive(book(1, 9999, 10000))
    session.attachPaper(await createPaperDesk({ storage: null }))
    return session
  }

  it('closes the live Position when a live Trade reaches its Stop-loss', async () => {
    const session = await trading()
    session.trade({
      do: 'order',
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: 100_000_000 },
      stopLoss: 9500,
    })
    expect(session.takeFrameUpdate()?.account?.positions).toHaveLength(1)
    session.receive(book(2, 9400, 9401))
    session.receive(trade(1, 9600))
    expect(session.takeFrameUpdate()?.account?.positions).toHaveLength(1)
    session.receive(trade(2, 9500))
    expect(session.takeFrameUpdate()?.account?.positions).toEqual([])
  })

  it('sets and clears them by command', async () => {
    const session = await trading()
    session.trade({ do: 'order', market: 'BTC-USD', side: 'buy', size: { usd: 100_000_000 } })
    expect(
      session.trade({ do: 'exits', market: 'BTC-USD', takeProfit: 10500, stopLoss: null }),
    ).toEqual({ set: true })
    expect(session.takeFrameUpdate()?.account?.positions[0]).toMatchObject({
      takeProfit: 10500,
      stopLoss: null,
    })
    session.trade({ do: 'exits', market: 'BTC-USD', takeProfit: null, stopLoss: null })
    expect(session.takeFrameUpdate()?.account?.positions[0]).toMatchObject({ takeProfit: null })
  })
})

describe('trading while Replay is shown (ADR 0017)', () => {
  const BTC = 100_000_000
  const book = (seq: number, bid: number, ask: number): MarketEvent => ({
    kind: 'book',
    seq,
    receivedAt: T0 + seq,
    market: 'BTC-USD',
    snapshot: true,
    bids: [bid, 10 * BTC],
    asks: [ask, 10 * BTC],
  })

  async function replaying() {
    const session = createSession({ now: () => T0 })
    session.receive({
      kind: 'increments',
      receivedAt: T0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    session.receive(book(1, 9999, 10000))
    session.receive(tradeAt(T0 + 2, 10000))
    session.attachPaper(await createPaperDesk({ storage: null }))
    return session
  }

  it('refuses new Orders while Replay is shown, and takes them again Back to live', async () => {
    const session = await replaying()
    session.command({ do: 'enter' })
    const order = { market: 'BTC-USD', side: 'buy', size: { usd: 100_000_000 } } as const
    expect(session.trade({ do: 'order', ...order })).toEqual({
      filled: false,
      reason: 'Trading is off during Replay: go Back to live to trade.',
    })
    expect(session.trade({ do: 'limit', price: 9900, ...order })).toMatchObject({
      filled: false,
      reason: 'Trading is off during Replay: go Back to live to trade.',
    })
    session.command({ do: 'live' })
    expect(session.trade({ do: 'order', ...order })).toMatchObject({ filled: true })
  })

  it('still fires a live Stop-loss on a live Trade while Replay is shown', async () => {
    const session = await replaying()
    session.trade({
      do: 'order',
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: 100_000_000 },
      stopLoss: 9500,
    })
    session.command({ do: 'enter' })
    expect(session.takeFrameUpdate()?.clock?.source).toBe('replay')
    session.receive(book(3, 9400, 9401))
    session.receive(tradeAt(T0 + 4, 9450))
    const update = session.takeFrameUpdate()
    expect(update?.clock?.source ?? 'replay').toBe('replay')
    expect(update?.account?.positions).toEqual([])
  })

  it('sends the account again when a Position\u2019s prices pause for a Stale Book', async () => {
    const session = await replaying()
    session.trade({ do: 'order', market: 'BTC-USD', side: 'buy', size: { usd: 100_000_000 } })
    expect(session.takeFrameUpdate()?.account?.positions[0]?.paused).toBeUndefined()
    session.receive({ kind: 'stale', receivedAt: T0 + 5, reason: 'gap' })
    expect(session.takeFrameUpdate()?.account?.positions[0]).toMatchObject({ paused: true })
  })
})

describe('what the Paper account did, in the Frame update (ADR 0017)', () => {
  const book = (seq: number, bid: number, ask: number): MarketEvent => ({
    kind: 'book',
    seq,
    receivedAt: T0 + seq,
    market: 'BTC-USD',
    snapshot: true,
    bids: [bid, 1_000_000_000],
    asks: [ask, 1_000_000_000],
  })

  async function trading() {
    const session = createSession({ now: () => T0 })
    session.receive({
      kind: 'increments',
      receivedAt: T0,
      market: 'BTC-USD',
      increments: { price: '0.01', size: '0.00000001' },
    })
    session.receive(book(1, 9999, 10000))
    session.attachPaper(await createPaperDesk({ storage: null }))
    session.takeFrameUpdate()
    return session
  }

  it('carries a Liquidation once, in the next Frame update only', async () => {
    const session = await trading()
    session.trade({
      do: 'order',
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: 100_000_000 },
      leverage: 10,
    })
    expect(session.takeFrameUpdate()?.news).toBeUndefined()
    session.receive(book(2, 9040, 9041))
    expect(session.takeFrameUpdate()?.news).toMatchObject([
      { reason: 'liquidation', market: 'BTC-USD', side: 'long' },
    ])
    session.receive(book(3, 9040, 9042))
    expect(session.takeFrameUpdate()?.news).toBeUndefined()
  })

  it('carries a Take-profit and a resting Order filled by the same Trade together', async () => {
    const session = await trading()
    session.trade({
      do: 'order',
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: 100_000_000 },
      takeProfit: 10500,
    })
    session.trade({
      do: 'limit',
      market: 'BTC-USD',
      side: 'sell',
      price: 10400,
      size: { usd: 104_000_000 },
    })
    session.takeFrameUpdate()
    session.receive(tradeAt(T0 + 5, 10600))
    const news = session.takeFrameUpdate()?.news
    expect(news?.map((n) => n.reason)).toEqual(['take-profit', 'limit'])
  })

  it('carries nothing a Reset left unsaid', async () => {
    const session = await trading()
    session.trade({
      do: 'order',
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: 100_000_000 },
      leverage: 10,
    })
    session.receive(book(2, 9040, 9041))
    session.resetPaper()
    expect(session.takeFrameUpdate()?.news).toBeUndefined()
  })
})
