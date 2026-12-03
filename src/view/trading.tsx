// The trading UI's own chunk (ADR 0017), loaded after the first live Frame so the first load
// stays inside the 150 KB budget (ADR 0015). `scripts/bundle-budget.mjs` caps it separately.
import { incrementsFor, paintAccount } from './account-panel.ts'
import { PositionsPanel } from './PositionsPanel.tsx'
import { useEffect } from 'react'
import { listenTicketKeys, usePhone } from './ticket-keys.ts'
import { PhoneTradeBar, TicketColumn, TicketSheet } from './TicketColumn.tsx'
import { paintEstimate } from './ticket-estimate.ts'
import { abandonPaper, settlePaper } from './paper-commands.ts'
import { trading } from './trading-bridge.ts'
import { announce } from './frame-loop.ts'
import { chartLines, paintLines, readLineColours, type LineColours } from './trading-lines.ts'
import { describeAway, describeNews, describeReply } from './trading-news.ts'
import { accountMoved, showToast, Toasts } from './trading-toasts.tsx'
import type { AccountEvent, AccountView, MarketId } from '../session/protocol.ts'
import type { Palette } from './palette.ts'
import type { ChartLine } from './trading-lines.ts'

/**
 * Toasts for what the account did by itself; returns what the live region should say. What was
 * caught up from the time the tab was closed is told once, as a summary.
 */
function tell(): string[] {
  const news = trading.news.splice(0)
  if (news.length === 0) return []
  accountMoved()
  const away = news.filter((event) => event.at !== undefined)
  const told = news
    .filter((event): event is AccountEvent => event.at === undefined)
    .map((event) => describeNews(event, incrementsFor(event.market)))
  if (away.length > 0) told.unshift(describeAway(away, incrementsFor))
  for (const one of told) showToast(one)
  return told.map((one) => one.said)
}

// The lines are worked out again only when the account, Market or increments change.
let linesFor: { account: AccountView | null; market: MarketId; increment: string } | null = null
let lines: ChartLine[] = []
let coloursFor: Palette | null = null
let colours: LineColours | null = null

trading.view = {
  paint() {
    paintAccount()
    paintEstimate()
    // News that came before this chunk loaded.
    if (trading.news.length > 0) announce(tell())
  },
  reply(id, result) {
    const command = settlePaper(id, result)
    if (!command) return
    // A cancel or a close changes what the ticket's last result line said.
    if ('cancelled' in result || (command.do === 'close' && 'filled' in result && result.filled))
      accountMoved()
    if (command.do === 'cancel') return
    const told = describeReply(command, result, incrementsFor(command.market))
    if (!told) return
    showToast(told)
    announce([told.said])
  },
  restarted: abandonPaper,
  tell,
  lines(ctx, layout, market, increment, palette) {
    const account = trading.account
    if (
      linesFor?.account !== account ||
      linesFor.market !== market ||
      linesFor.increment !== increment
    ) {
      linesFor = { account, market, increment }
      lines = chartLines(account, market, incrementsFor(market))
    }
    if (palette !== coloursFor || !colours) {
      coloursFor = palette
      colours = readLineColours(document.documentElement, palette)
    }
    paintLines(ctx, layout, lines, increment, colours)
  },
}

export { PhoneTradeBar }

/**
 * Layout T2's trading panels: the ticket column (a sheet on a phone) and, under the chart, the
 * Positions panel; with them, B, S and Esc (ADR 0017).
 */
export default function Trading() {
  const phone = usePhone()
  useEffect(listenTicketKeys, [])
  return (
    <>
      {phone ? <TicketSheet /> : <TicketColumn />}
      <PositionsPanel />
      <Toasts />
    </>
  )
}
