import { describe, expect, it } from 'vitest'
import type { Increments } from '../session/protocol.ts'
import { describeAway, describeExits, describeNews, describeReply } from './trading-news.ts'

const steps: Increments = { price: '0.01', size: '0.00000001' }
const USD = 1_000_000

describe('what a toast and the live region say about the Paper account (ADR 0017)', () => {
  it('tells a Take-profit with its P&L after fees, and announces it without the price', () => {
    const told = describeNews(
      {
        reason: 'take-profit',
        market: 'BTC-USD',
        side: 'long',
        size: 3_090_000,
        price: 9_747_800,
        fee: 1_500_000,
        pnl: 12 * USD,
        returned: 1_010 * USD,
      },
      steps,
    )
    expect(told).toEqual({
      title: 'Take-profit hit',
      body: 'Long 0.03090 BTC closed at 97,478.00, P&L +$12.00, fee $1.50',
      tone: 'up',
      said: 'Take-profit hit: BTC-USD long closed, P&L +$12.00.',
      market: 'BTC-USD',
    })
    expect(told.said).not.toContain('97,478')
  })

  it('tells a Stop-loss and a Liquidation in their own tones', () => {
    const closed = {
      market: 'ETH-USD',
      side: 'short',
      size: 43_870_000,
      price: 341_818,
      fee: 750_000,
      pnl: -9_010_000,
      returned: 0,
    } as const
    expect(describeNews({ ...closed, reason: 'stop-loss' }, steps)).toMatchObject({
      title: 'Stop-loss hit',
      tone: 'down',
      said: 'Stop-loss hit: ETH-USD short closed, P&L -$9.01.',
    })
    expect(describeNews({ ...closed, reason: 'liquidation' }, steps)).toMatchObject({
      title: 'Liquidated',
      tone: 'warn',
      said: 'Liquidated: ETH-USD short closed, $0.00 of its margin returned.',
    })
  })

  it('tells a resting Order a Trade filled', () => {
    expect(
      describeNews(
        {
          filled: true,
          reason: 'limit',
          order: 3,
          market: 'BTC-USD',
          side: 'buy',
          size: 1_000_000,
          price: 9_689_000,
          notional: 968_900_000,
          fee: 193_780,
          levels: 0,
        },
        steps,
      ),
    ).toEqual({
      title: 'Limit Order filled',
      body: 'Bought 0.01000 BTC at 96,890.00, fee $0.19',
      tone: 'up',
      said: 'Limit Order filled on BTC-USD: bought 0.01000 BTC.',
      market: 'BTC-USD',
    })
  })

  it('shows sizes without increments as money', () => {
    expect(
      describeNews(
        {
          reason: 'stop-loss',
          market: 'BTC-USD',
          side: 'long',
          size: 1,
          price: 1,
          fee: 0,
          pnl: -USD,
          returned: 0,
        },
        null,
      ).body,
    ).toBe('Long closed, P&L -$1.00, fee $0.00')
  })

  it('tells an Order the ticket placed that filled, and a close from the Positions tab', () => {
    const fill = {
      filled: true,
      market: 'BTC-USD',
      side: 'sell',
      size: 1_000_000,
      price: 10_000_000,
      notional: USD * 1000,
      fee: 500_000,
      levels: 2,
    } as const
    expect(
      describeReply(
        { do: 'order', market: 'BTC-USD', side: 'sell', size: { usd: 1 } },
        fill,
        steps,
      ),
    ).toEqual({
      title: 'Order filled',
      body: 'Sold 0.01000 BTC at 100,000.00 across 2 Levels, fee $0.50',
      tone: 'down',
      said: 'Order filled: sold 0.01000 BTC.',
    })
    // A close says its P&L after fees, the same as its row in the History.
    const closed = { ...fill, pnl: -1_250_000 }
    expect(describeReply({ do: 'close', market: 'BTC-USD' }, closed, steps)).toEqual({
      title: 'Position closed',
      body: 'Sold 0.01000 BTC at 100,000.00 across 2 Levels, P&L -$1.25, fee $0.50',
      tone: 'down',
      said: 'BTC-USD Position closed: sold 0.01000 BTC, P&L -$1.25.',
    })
  })

  it('announces saved exits without their prices (ADR 0019)', () => {
    const exits = (takeProfit: number | null, stopLoss: number | null) =>
      describeExits({ do: 'exits', market: 'BTC-USD', takeProfit, stopLoss })
    expect(exits(10_400, 9_900)).toBe('BTC-USD Take-profit and Stop-loss set.')
    expect(exits(null, 9_900)).toBe('BTC-USD Stop-loss set, no Take-profit.')
    expect(exits(10_400, null)).toBe('BTC-USD Take-profit set, no Stop-loss.')
    expect(exits(null, null)).toBe('BTC-USD Take-profit and Stop-loss removed.')
  })

  it('says nothing for a refusal, a resting Order, a cancel or exits set', () => {
    const order = {
      do: 'limit',
      market: 'BTC-USD',
      side: 'buy',
      size: { usd: 1 },
      price: 1,
    } as const
    expect(describeReply(order, { filled: false, reason: 'Too small.' }, steps)).toBeNull()
    expect(
      describeReply(
        { do: 'exits', market: 'BTC-USD', takeProfit: null, stopLoss: null },
        { set: true },
        steps,
      ),
    ).toBeNull()
  })
})

describe('what the account did while the tab was closed, told once on load (ADR 0017)', () => {
  it('sums up every caught-up event in one toast and one announcement, prices left unsaid', () => {
    const told = describeAway(
      [
        {
          at: 0,
          reason: 'stop-loss',
          market: 'BTC-USD',
          side: 'long',
          size: 1_000_000,
          price: 5_690_000,
          fee: 280_000,
          pnl: -2_500_000,
          returned: 0,
        },
        {
          at: 60_000,
          filled: true,
          reason: 'limit',
          order: 2,
          market: 'ETH-USD',
          side: 'sell',
          size: 1_000_000,
          price: 159_000,
          notional: 0,
          fee: 0,
          levels: 0,
        },
      ],
      () => steps,
    )
    expect(told).toEqual({
      title: 'While you were away',
      body: 'Stop-loss hit on BTC-USD at 56,900.00, P&L -$2.50. Limit Order filled on ETH-USD at 1,590.00.',
      tone: 'down',
      said: 'While you were away: Stop-loss hit on BTC-USD, P&L -$2.50. Limit Order filled on ETH-USD.',
    })
  })

  it('takes the Liquidation’s tone when there was one', () => {
    const liquidation = {
      at: 0,
      reason: 'liquidation',
      market: 'BTC-USD',
      side: 'long',
      size: 1,
      price: 1,
      fee: 0,
      pnl: 0,
      returned: 0,
    } as const
    expect(describeAway([liquidation], () => null)).toMatchObject({
      tone: 'warn',
      body: 'Liquidated on BTC-USD, P&L $0.00.',
    })
  })

  it('says once when catch-up did not get every Candle, and that it will try again', () => {
    const told = describeAway([{ reason: 'incomplete', markets: ['ETH-USD'], at: 0 }], () => steps)
    expect(told).toEqual({
      title: 'While you were away',
      body: 'Catch-up is incomplete on ETH-USD: the Exchange did not give every Candle. It will try again on the next load.',
      tone: 'warn',
      said: 'While you were away: Catch-up is incomplete on ETH-USD: the Exchange did not give every Candle. It will try again on the next load.',
    })
  })
})
