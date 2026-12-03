import { Button } from '@ui-sdk/react/button'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { useId, useState, type FormEvent } from 'react'
import { MARKETS, MAX_ORDERS, type MarketId } from '../session/protocol.ts'
import { attachAccount, incrementsFor } from './account-panel.ts'
import { cn } from './cn.ts'
import { exitsFrom, PRICE_INPUT } from './exits.ts'
import { formatUnits } from './format.ts'
import { HistoryTable, StatsList } from './HistoryPanels.tsx'
import { sendPaper } from './paper-commands.ts'
import { trading } from './trading-bridge.ts'
import { POSITIONS_PLACE } from './trading-frames.ts'

const HEAD =
  'px-3 pt-1.5 pb-1 text-right text-[10.5px] font-normal tracking-[0.07em] whitespace-nowrap text-mut uppercase'
const CELL = 'px-3 text-right whitespace-nowrap'
const SIGNED = 'data-[sign=up]:text-up data-[sign=down]:text-down'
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
          className="h-[26px] rounded-[8px] border-0 bg-raise px-2.5 text-[12px] font-medium text-fg shadow-[inset_0_0_0_1px_var(--hair)]"
        >
          Cancel
        </Button>
      </td>
    </tr>
  )
}

/** A Position's exits as typed text, filled from what the account last showed. */
function typedExits(market: MarketId): { takeProfit: string; stopLoss: string } {
  const position = trading.account?.positions.find((p) => p.market === market)
  const steps = incrementsFor(market)
  const text = (ticks: number | null | undefined) =>
    ticks == null || !steps ? '' : formatUnits(ticks, steps.price)
  return { takeProfit: text(position?.takeProfit), stopLoss: text(position?.stopLoss) }
}

/**
 * Sets, changes or clears an open Position's Take-profit and Stop-loss. The typed prices are UI
 * state (ADR 0016); the worker judges them against the Mid price.
 */
function ExitsEditor({ market, onDone }: { market: MarketId; onDone(): void }) {
  const [typed, setTyped] = useState(() => typedExits(market))
  const [note, setNote] = useState<string | null>(null)
  const id = useId()
  const save = async (takeProfit: string, stopLoss: string) => {
    const exits = exitsFrom(market, takeProfit, stopLoss)
    if ('reason' in exits) return setNote(exits.reason)
    const result = await sendPaper({ do: 'exits', market, ...exits })
    if (result.set) onDone()
    else setNote(result.reason)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void save(typed.takeProfit, typed.stopLoss)
  }
  return (
    <form
      onSubmit={submit}
      aria-label={`${market} Take-profit and Stop-loss`}
      className="flex flex-wrap items-end gap-2 px-3 py-2.5 shadow-[inset_0_1px_0_var(--hair)]"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDone()
      }}
    >
      <div className="flex w-[150px] flex-col gap-1">
        <label htmlFor={`${id}-tp`} className={cn(HEAD, 'p-0 text-left')}>
          {market} Take-profit
        </label>
        <input
          id={`${id}-tp`}
          value={typed.takeProfit}
          onChange={(event) => setTyped({ ...typed, takeProfit: event.target.value })}
          inputMode="decimal"
          autoComplete="off"
          placeholder="None"
          autoFocus
          className={PRICE_INPUT}
        />
      </div>
      <div className="flex w-[150px] flex-col gap-1">
        <label htmlFor={`${id}-sl`} className={cn(HEAD, 'p-0 text-left')}>
          Stop-loss
        </label>
        <input
          id={`${id}-sl`}
          value={typed.stopLoss}
          onChange={(event) => setTyped({ ...typed, stopLoss: event.target.value })}
          inputMode="decimal"
          autoComplete="off"
          placeholder="None"
          className={PRICE_INPUT}
        />
      </div>
      <Button type="submit" className={cn(MINI, 'h-[34px] bg-fg text-panel')}>
        Save
      </Button>
      <Button type="button" onClick={() => void save('', '')} className={cn(MINI, 'h-[34px]')}>
        Clear both
      </Button>
      <Button type="button" onClick={onDone} className={cn(MINI, 'h-[34px]')}>
        Cancel
      </Button>
      {note && <p className="m-0 basis-full text-[12px] text-down">{note}</p>}
    </form>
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
                    Take-profit / Stop-loss
                  </th>
                  <th scope="col" className={HEAD}>
                    <span className="sr-only">Edit or close</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {MARKETS.map((market) => (
                  <PositionRow key={market} market={market} onClose={close} onEdit={setEditing} />
                ))}
              </tbody>
            </table>
            {editing && (
              <ExitsEditor key={editing} market={editing} onDone={() => setEditing(null)} />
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
                    Take-profit / Stop-loss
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
