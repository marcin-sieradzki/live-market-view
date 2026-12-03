import { Button } from '@ui-sdk/react/button'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { useState } from 'react'
import { MARKETS, MAX_ORDERS, type MarketId } from '../session/protocol.ts'
import { attachAccount } from './account-panel.ts'
import { cn } from './cn.ts'
import { sendPaper } from './paper-commands.ts'
import { POSITIONS_PLACE } from './trading-frames.ts'

const HEAD =
  'px-3 pt-1.5 pb-1 text-right text-[10.5px] font-normal tracking-[0.07em] text-mut uppercase'
const CELL = 'px-3 text-right whitespace-nowrap'
const SIGNED = 'data-[sign=up]:text-up data-[sign=down]:text-down'

/**
 * One row per Market, as there is one Position per Market (ADR 0017). The frame loop shows or
 * hides each and writes its cells; React only renders them and the Close button.
 */
function PositionRow({ market, onClose }: { market: MarketId; onClose(market: MarketId): void }) {
  return (
    <tr data-position={market} hidden className="h-8 shadow-[inset_0_1px_0_var(--hair)]">
      <th scope="row" className={cn(CELL, 'text-left font-semibold')}>
        {market}
      </th>
      <td className={CELL}>
        <span data-part="side" className={SIGNED} />{' '}
        <span data-part="leverage" className="text-mut" />
      </td>
      <td data-part="size" className={CELL} />
      <td data-part="entry" className={CELL} />
      <td data-part="mid" className={CELL} />
      <td data-part="pnl" className={cn(CELL, SIGNED)} />
      <td data-part="margin" className={CELL} />
      <td data-part="liquidation" className={cn(CELL, 'text-warn')} />
      <td className={cn(CELL, 'w-[72px]')}>
        <Button
          onClick={() => onClose(market)}
          aria-label={`Close the ${market} Position at market`}
          className="h-[26px] rounded-[8px] border-0 bg-raise px-2.5 text-[12px] font-medium text-fg shadow-[inset_0_0_0_1px_var(--hair)]"
        >
          Close
        </Button>
      </td>
    </tr>
  )
}

const TAB =
  'side-tab h-9 border-0 bg-transparent px-3.5 text-[14px] font-medium text-mut hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 data-[selected]:text-fg'
const ORDER_SLOTS = Array.from({ length: MAX_ORDERS }, (_, i) => i)

/**
 * One of a fixed set of rows for resting Orders (the Paper account caps them at MAX_ORDERS). The
 * frame loop gives each row its Order's id and writes its cells; Cancel reads the id back.
 */
function OrderRow({ onCancel }: { onCancel(row: HTMLElement | null): void }) {
  return (
    <tr data-order-slot hidden className="h-8 shadow-[inset_0_1px_0_var(--hair)]">
      <th scope="row" data-part="market" className={cn(CELL, 'text-left font-semibold')} />
      <td data-part="side" className={cn(CELL, SIGNED)} />
      <td className={CELL}>Limit</td>
      <td data-part="size" className={CELL} />
      <td data-part="price" className={CELL} />
      <td data-part="away" className={CELL} />
      <td data-part="placed" className={cn(CELL, 'text-mut')} />
      <td className={cn(CELL, 'w-[80px]')}>
        <Button
          data-part="cancel"
          onClick={(event) => onCancel(event.currentTarget.closest('tr'))}
          aria-label="Cancel this Order"
          className="h-[26px] rounded-[8px] border-0 bg-raise px-2.5 text-[12px] font-medium text-fg shadow-[inset_0_0_0_1px_var(--hair)]"
        >
          Cancel
        </Button>
      </td>
    </tr>
  )
}

/** Layout T2's panel under the chart (ADR 0017): the Paper account's Positions and Orders. */
export function PositionsPanel() {
  const [note, setNote] = useState<string | null>(null)
  const close = async (market: MarketId) => {
    const result = await sendPaper({ do: 'close', market })
    setNote(result.filled ? null : (result.reason ?? null))
  }
  const [orderNote, setOrderNote] = useState<string | null>(null)
  const cancel = async (row: HTMLElement | null) => {
    const id = Number(row?.dataset.orderId)
    if (!Number.isSafeInteger(id)) return
    const result = await sendPaper({ do: 'cancel', id })
    setOrderNote(result.filled ? null : (result.reason ?? null))
  }
  return (
    <section
      aria-label="Paper account: Positions and Orders"
      className={cn(
        'flex min-w-0 flex-col overflow-hidden rounded-[10px] border border-hair bg-panel',
        POSITIONS_PLACE,
      )}
    >
      <Tabs defaultValue="positions" className="flex min-h-0 flex-1 flex-col">
        <TabsList
          aria-label="Paper account panels"
          className="flex shrink-0 shadow-[inset_0_-1px_0_var(--hair)]"
        >
          <TabsTab value="positions" className={TAB}>
            Positions{' '}
            <span ref={attachAccount} className="font-number text-[11px] text-mut">
              <span data-account="count">0</span>
            </span>
          </TabsTab>
          <TabsTab value="orders" className={TAB}>
            Orders{' '}
            <span ref={attachAccount} className="font-number text-[11px] text-mut">
              <span data-account="order-count">0</span>
            </span>
          </TabsTab>
        </TabsList>
        <TabsPanel
          value="positions"
          className="relative min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
        >
          <div ref={attachAccount}>
            <table className="font-number w-full min-w-[760px] border-collapse text-[12px] tabular-nums">
              <caption className="sr-only">Open Positions, valued at the Mid price</caption>
              <thead>
                <tr>
                  <th scope="col" className={cn(HEAD, 'text-left')}>
                    Market
                  </th>
                  <th scope="col" className={HEAD}>
                    Side
                  </th>
                  <th scope="col" className={HEAD}>
                    Size
                  </th>
                  <th scope="col" className={HEAD}>
                    Entry
                  </th>
                  <th scope="col" className={HEAD}>
                    Mid price
                  </th>
                  <th scope="col" className={HEAD}>
                    Unrealised P&amp;L
                  </th>
                  <th scope="col" className={HEAD}>
                    Margin
                  </th>
                  <th scope="col" className={HEAD}>
                    Liquidation
                  </th>
                  <th scope="col" className={HEAD}>
                    <span className="sr-only">Close</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {MARKETS.map((market) => (
                  <PositionRow key={market} market={market} onClose={close} />
                ))}
              </tbody>
            </table>
            <p data-account="empty" className="m-0 max-w-[60ch] px-3 py-4 text-[13px] text-mut">
              No open Positions. A filled Order opens one.
            </p>
            {note && <p className="m-0 px-3 pb-3 text-[12px] text-down">{note}</p>}
          </div>
        </TabsPanel>
        <TabsPanel
          value="orders"
          className="relative min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
        >
          <div ref={attachAccount}>
            <table className="font-number w-full min-w-[760px] border-collapse text-[12px] tabular-nums">
              <caption className="sr-only">Resting limit Orders</caption>
              <thead>
                <tr>
                  <th scope="col" className={cn(HEAD, 'text-left')}>
                    Market
                  </th>
                  <th scope="col" className={HEAD}>
                    Side
                  </th>
                  <th scope="col" className={HEAD}>
                    Type
                  </th>
                  <th scope="col" className={HEAD}>
                    Size
                  </th>
                  <th scope="col" className={HEAD}>
                    Limit price
                  </th>
                  <th scope="col" className={HEAD}>
                    Away from mid
                  </th>
                  <th scope="col" className={HEAD}>
                    Placed
                  </th>
                  <th scope="col" className={HEAD}>
                    <span className="sr-only">Cancel</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ORDER_SLOTS.map((slot) => (
                  <OrderRow key={slot} onCancel={cancel} />
                ))}
              </tbody>
            </table>
            <p
              data-account="orders-empty"
              className="m-0 max-w-[60ch] px-3 py-4 text-[13px] text-mut"
            >
              No open Orders. A limit Order rests here until a Trade prints through its price.
            </p>
            {orderNote && <p className="m-0 px-3 pb-3 text-[12px] text-down">{orderNote}</p>}
          </div>
        </TabsPanel>
      </Tabs>
    </section>
  )
}
