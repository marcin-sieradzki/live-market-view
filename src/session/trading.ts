import type { MarketState } from '../market/market-state.ts'
import {
  checkExits,
  closePosition,
  createPaperAccount,
  placeMarketOrder,
  setExits,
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
    trade(command: PaperCommand, live: MarketState) {
      if (command.do === 'close') return closePosition(account, live, command.market)
      if (command.do === 'exits') return setExits(account, live, command)
      return placeMarketOrder(account, live, command)
    },
    receive(trade, live) {
      checkExits(account, live, trade)
    },
    value: (live) => valueAccount(account, live),
  }
}
