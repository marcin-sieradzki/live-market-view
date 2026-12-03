import type { MarketState } from '../market/market-state.ts'
import {
  applyMarketEvent,
  cancelOrder,
  closePosition,
  createPaperAccount,
  placeLimitOrder,
  placeMarketOrder,
  valueAccount,
} from '../market/paper-account.ts'
import type { PaperCommand, PaperDesk } from './session.ts'

/**
 * The worker's trading chunk (ADR 0017): a fresh Paper account behind the Session's desk. It loads
 * on the first Order or the first live Frame, so the worker's first load stays small; the budget
 * script caps it with the view's trading chunk.
 */
export function createPaperDesk(): PaperDesk {
  const account = createPaperAccount()
  return {
    trade(command: PaperCommand, live: MarketState, at: number) {
      switch (command.do) {
        case 'close':
          return closePosition(account, live, command.market)
        case 'cancel':
          return cancelOrder(account, live, command.id)
        case 'limit': {
          const { market, side, size, price } = command
          return placeLimitOrder(account, live, { market, side, size, price }, at)
        }
        case 'order': {
          const { market, side, size } = command
          return placeMarketOrder(account, live, { market, side, size })
        }
      }
    },
    receive(event, live) {
      applyMarketEvent(account, live, event)
    },
    value: (live) => valueAccount(account, live),
  }
}
