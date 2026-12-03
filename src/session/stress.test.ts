import { describe, expect, it } from 'vitest'
import { applyEvent, createMarketState, type MarketEvent } from '../market/market-state.ts'
import { createRecording, record } from './recording.ts'
import { stressLoad, stressSettingsFrom } from './stress.ts'

const T0 = 1_796_280_480_000
const INC = { price: '0.01', size: '0.00000001' }

const trade = (at: number, id: number, time = at - 40): MarketEvent => ({
  kind: 'trade',
  seq: 0,
  receivedAt: at,
  market: 'BTC-USD',
  tradeId: String(id),
  price: 5_000_000 + id,
  size: 10,
  side: 'buy',
  time,
})

const book = (at: number, seq: number, snapshot = false): MarketEvent => ({
  kind: 'book',
  seq,
  receivedAt: at,
  market: seq % 2 ? 'BTC-USD' : 'ETH-USD',
  snapshot,
  bids: [4_999_990, 5],
  asks: [5_000_010, 7],
})

/** A Recording made the way live makes one: each event recorded, then applied. */
function recordingOf(events: MarketEvent[]) {
  const recording = createRecording()
  const live = createMarketState()
  for (const event of events) {
    record(recording, event, live)
    applyEvent(live, event)
  }
  return recording
}

describe('the Stress load made from a Recording', () => {
  it('groups the events into the Feed messages they came in, timed from the first', () => {
    const load = stressLoad(
      recordingOf([
        { kind: 'increments', receivedAt: T0, market: 'BTC-USD', increments: INC },
        { kind: 'connection', receivedAt: T0, state: 'live' },
        book(T0, 1, true),
        book(T0, 1, true),
        trade(T0 + 100, 11),
        trade(T0 + 100, 12),
        book(T0 + 150, 3),
        book(T0 + 150, 4),
        trade(T0 + 400, 13),
      ]),
    )
    expect(load.messages.map((m) => [m.at, m.events.map((e) => e.kind).join('+')])).toEqual([
      [0, 'book+book'],
      [100, 'trade+trade'],
      [150, 'book'],
      [150, 'book'],
      [400, 'trade'],
    ])
    expect(load.period).toBe(400)
    expect(load.increments['BTC-USD']).toEqual(INC)
  })

  it('leaves out the recent Trades the Feed sends on connecting, which happened before the Recording', () => {
    const load = stressLoad(
      recordingOf([
        book(T0, 1, true),
        trade(T0 + 10, 1, T0 - 60_000),
        trade(T0 + 10, 2, T0 - 30_000),
        trade(T0 + 200, 3),
      ]),
    )
    expect(load.messages.flatMap((m) => m.events.map((e) => e.kind))).toEqual(['book', 'trade'])
  })

  it('opens with the Book its Snapshot held when the Recording starts mid-Session', () => {
    const recording = recordingOf([book(T0, 1, true), trade(T0 + 100, 1)])
    // Twenty seconds later the first chunk opens with a Snapshot of that Book.
    const live = createMarketState()
    for (const e of [book(T0, 1, true), trade(T0 + 100, 1)]) applyEvent(live, e)
    record(recording, trade(T0 + 20_000, 2), live)
    record(recording, trade(T0 + 320_000, 3), live)
    const load = stressLoad(recording)
    const first = load.messages[0]!
    expect(first.at).toBe(0)
    expect(first.events).toEqual([
      expect.objectContaining({ kind: 'book', snapshot: true, market: 'BTC-USD' }),
    ])
    expect(first.events[0]).toMatchObject({ bids: [4_999_990, 5], asks: [5_000_010, 7] })
  })
})

describe('Stress settings named in the address', () => {
  it('opens on the load and "before" switches named, the rest on their "after"', () => {
    const params = new URLSearchParams('stress=1&load=50&paint=message&book=every&parse=gpu')
    expect(stressSettingsFrom((name) => params.get(name))).toEqual({
      load: 50,
      paint: 'message',
      chart: 'layers',
      book: 'every',
      parse: 'worker',
    })
  })
})
