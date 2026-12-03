// The trading UI's own chunk (ADR 0017), loaded after the first live Frame so the first load
// stays inside the 150 KB budget (ADR 0015). `scripts/bundle-budget.mjs` caps it separately.
import { paintAccount } from './account-panel.ts'
import { PositionsPanel } from './PositionsPanel.tsx'
import { useEffect } from 'react'
import { listenTicketKeys, usePhone } from './ticket-keys.ts'
import { PhoneTradeBar, TicketColumn, TicketSheet } from './TicketColumn.tsx'
import { paintEstimate } from './ticket-estimate.ts'
import { abandonPaper, settlePaper } from './paper-commands.ts'
import { trading } from './trading-bridge.ts'

trading.view = {
  paint() {
    paintAccount()
    paintEstimate()
  },
  reply: settlePaper,
  restarted: abandonPaper,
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
    </>
  )
}
