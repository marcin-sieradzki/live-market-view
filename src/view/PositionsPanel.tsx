import { Button } from '@ui-sdk/react/button'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { useState } from 'react'
import { MARKETS, MAX_ORDERS, type MarketId } from '../session/protocol.ts'
import { attachAccount } from './account-panel.ts'
import { cn } from './cn.ts'
import { ExitsForm } from './ExitsForm.tsx'
import { CELL, HistoryTable, SIGNED, StatsList, TableHead } from './HistoryPanels.tsx'
import { sendPaper } from './paper-commands.ts'
import { POSITIONS_PLACE } from './trading-frames.ts'

const POSITION_COLUMNS = [
  'Side',
  'Size',
  'Entry',
  'Mid price',
  'Unrealised P&L',
  'Margin',
  'Liquidation',
  'Take-profit / Stop-loss',
]
const ORDER_COLUMNS = [
  'Side',
  'Type',
  'Size',
  'Limit price',
  'Away from mid',
  'Take-profit / Stop-loss',
  'Placed',
]
const TAB =
  'side-tab h-9 border-0 bg-transparent px-3.5 text-[14px] font-medium text-mut hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 data-[selected]:text-fg'
const PANEL =
  'relative min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px]'
const MINI =
  'h-[26px] rounded-[8px] border-0 bg-raise px-2.5 text-[12px] font-medium text-fg shadow-[inset_0_0_0_1px_var(--hair)]'

/**
 * One row per Market, as there is one Position per Market (ADR 0017). The frame loop shows or
 * hides each and writes its cells; React only renders them and the Close button.
 */
function PositionRow({
  market,
  onClose,
  onEdit,
}: {
  market: MarketId
  onClose(market: MarketId): void
  onEdit(market: MarketId): void
}) {
  return (
    <tr data-position={market} hidden className="h-8 shadow-[inset_0_1px_0_var(--hair)]">
      <th scope="row" className={cn(CELL, 'text-left font-semibold')}>
        {market}
        <span
          data-part="paused"
          hidden
          title="The Book is Stale: no Fill, Take-profit, Stop-loss or Liquidation until it is rebuilt."
          className="ms-1.5 rounded-[6px] bg-raise px-1.5 py-px text-[11px] font-medium text-warn shadow-[inset_0_0_0_1px_var(--hair)]"
        >
          prices paused
        </span>
      </th>
      <td data-cell="lead" className={CELL}>
        <span data-part="side" className={SIGNED} />{' '}
        <span data-part="leverage" className="text-mut" />
      </td>
      <td data-part="size" data-label="Size" className={CELL} />
      <td data-part="entry" data-label="Entry" className={CELL} />
      <td data-part="mid" data-label="Mid price" className={CELL} />
      <td data-part="pnl" data-label="Unrealised P&L" className={cn(CELL, SIGNED)} />
      <td data-part="margin" data-label="Margin" className={CELL} />
      <td data-part="liquidation" data-label="Liquidation" className={cn(CELL, 'text-warn')} />
      <td data-label="Take-profit / Stop-loss" className={CELL}>
        <span data-part="tp" className="text-up" /> <span className="text-mut">/</span>{' '}
        <span data-part="sl" className="text-down" />
      </td>
      <td data-cell="actions" className={CELL}>
        <Button
          onClick={() => onEdit(market)}
          aria-label={`Edit the ${market} Take-profit and Stop-loss`}
          className={cn(MINI, 'me-1.5')}
        >
          Edit
        </Button>
        <Button
          onClick={() => onClose(market)}
          aria-label={`Close the ${market} Position at market`}
          className={MINI}
        >
          Close
        </Button>
      </td>
    </tr>
  )
}

const ORDER_SLOTS = Array.from({ length: MAX_ORDERS }, (_, i) => i)

/**
 * One of a fixed set of rows for resting Orders (the Paper account caps them at MAX_ORDERS). The
 * frame loop gives each row its Order's id and writes its cells; Cancel reads the id back.
 */
function OrderRow({ onCancel }: { onCancel(row: HTMLElement | null): void }) {
  return (
    <tr data-order-slot hidden className="h-8 shadow-[inset_0_1px_0_var(--hair)]">
      <th scope="row" data-part="market" className={cn(CELL, 'text-left font-semibold')} />
      <td data-part="side" data-cell="lead" className={cn(CELL, SIGNED)} />
      <td data-cell="lead" className={CELL}>
        Limit
      </td>
      <td data-part="size" data-label="Size" className={CELL} />
      <td data-part="price" data-label="Limit price" className={CELL} />
      <td data-part="away" data-label="Away from mid" className={CELL} />
      <td data-label="Take-profit / Stop-loss" className={CELL}>
        <span data-part="tp" className="text-up" /> <span className="text-mut">/</span>{' '}
        <span data-part="sl" className="text-down" />
      </td>
      <td data-part="placed" data-label="Placed" className={cn(CELL, 'text-mut')} />
      <td data-cell="actions" className={cn(CELL, 'w-[80px]')}>
        <Button
          data-part="cancel"
          onClick={(event) => onCancel(event.currentTarget.closest('tr'))}
          aria-label="Cancel this Order"
          className={MINI}
        >
          Cancel
        </Button>
      </td>
    </tr>
  )
}

/** Layout T2's panel under the chart (ADR 0017): the Paper account's Positions, Orders, History and Stats. */
export function PositionsPanel() {
  const [note, setNote] = useState<string | null>(null)
  const [editing, setEditing] = useState<MarketId | null>(null)
  const close = async (market: MarketId) => {
    const result = await sendPaper({ do: 'close', market })
    setNote(result.filled ? null : (result.reason ?? null))
    if (result.filled && editing === market) setEditing(null)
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
      aria-label="Paper account: Positions, Orders and history"
      data-paper-panel=""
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
          <TabsTab value="history" className={TAB}>
            History{' '}
            <span ref={attachAccount} className="font-number text-[11px] text-mut">
              <span data-account="trades">0</span>
            </span>
          </TabsTab>
          <TabsTab value="stats" className={TAB}>
            Stats
          </TabsTab>
        </TabsList>
        {/* Each panel scrolls, so each takes focus even when its rows' buttons are hidden (axe). */}
        <TabsPanel value="positions" keepMounted tabIndex={0} className={PANEL}>
          <div ref={attachAccount} className="fit-rows">
            <table className="font-number w-full border-collapse text-[12px] tabular-nums">
              <caption className="sr-only">Open Positions, valued at the Mid price</caption>
              <TableHead columns={POSITION_COLUMNS} actions="Edit or close" />
              <tbody>
                {MARKETS.map((market) => (
                  <PositionRow key={market} market={market} onClose={close} onEdit={setEditing} />
                ))}
              </tbody>
            </table>
            {editing && (
              <ExitsForm key={editing} market={editing} onDone={() => setEditing(null)} />
            )}
            <p data-account="empty" className="m-0 max-w-[60ch] px-3 py-4 text-[13px] text-mut">
              No open Positions. A filled Order opens one.
            </p>
            {note && <p className="m-0 px-3 pb-3 text-[12px] text-down">{note}</p>}
          </div>
        </TabsPanel>
        <TabsPanel value="orders" keepMounted tabIndex={0} className={PANEL}>
          <div ref={attachAccount} className="fit-rows">
            <table className="font-number w-full border-collapse text-[12px] tabular-nums">
              <caption className="sr-only">Resting limit Orders</caption>
              <TableHead columns={ORDER_COLUMNS} actions="Cancel" />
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
        <TabsPanel value="history" keepMounted className={PANEL}>
          <HistoryTable />
        </TabsPanel>
        <TabsPanel value="stats" keepMounted className={PANEL}>
          <StatsList />
        </TabsPanel>
      </Tabs>
    </section>
  )
}
