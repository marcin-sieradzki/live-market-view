import { Button } from '@ui-sdk/react/button'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@ui-sdk/react/slider'
import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  baseOf,
  MAX_LEVERAGE,
  MIN_ORDER,
  type OrderResult,
  type OrderSide,
  type OrderValue,
  type Ticket as TicketInputs,
} from '../session/protocol.ts'
import { attachAccount, incrementsFor } from './account-panel.ts'
import { cn } from './cn.ts'
import { formatUnits, formatUnitsTo } from './format.ts'
import type { Exits } from './exit-drag.ts'
import { basisOfEstimate, exitText, type ExitUnit } from './exit-units.ts'
import { exitsFrom, PRICE_INPUT } from './exits.ts'
import { ExitUnitControl } from './ExitsForm.tsx'
import { formatMoney, parsePrice } from './money.ts'
import { attachTicker } from './tickers.ts'
import { resetPaper, sendPaper, sendTicket } from './paper-commands.ts'
import {
  attachEstimate,
  sizeForShare,
  sizeFrom,
  sizeSwitched,
  setTicketExits,
  type SizeUnit,
} from './ticket-estimate.ts'
import {
  attachSizeInput,
  attachTicket,
  leaveTicket,
  openTicket,
  setTicketSide,
  useTicketSide,
} from './ticket-keys.ts'
import { trading } from './trading-bridge.ts'
import { TICKET_PLACE } from './trading-frames.ts'
import { movedCount, useAccountMoved } from './trading-toasts.tsx'
import { useUi } from './ui-store.ts'

const LABEL = 'font-number text-[10px] tracking-[0.12em] text-mut uppercase'
const SIGNED = 'data-[sign=up]:text-up data-[sign=down]:text-down'
const LEVERAGE_TICKS = ['1x', '2', '3', '4', '5', '6', '7', '8', '9', '10x']
const SHARES = [25, 50, 75, 100]
const SEGMENT = 'h-[26px] px-2.5 text-[12px] font-medium text-mut data-checked:text-fg'

function isUnit(value: string | null): value is SizeUnit {
  return value === 'usd' || value === 'base'
}

/** One line of the estimate: a label and the value the frame loop writes. */
function EstimateRow({ label, field, warn }: { label: string; field: string; warn?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-mut">{label}</dt>
      <dd
        data-estimate={field}
        className={cn('font-number m-0 text-end tabular-nums', warn ? 'text-warn' : 'text-fg')}
      >
        —
      </dd>
    </div>
  )
}

type OrderType = 'market' | 'limit'

/**
 * Why the ticket is off, or null when it trades: it trades on the live Feed only, while live
 * Positions keep being checked in the worker (ADR 0017).
 */
function useTicketOff(): string | null {
  return useUi((s) => {
    if (s.stress !== null)
      return 'Trading is off in Stress mode: it plays a Recording, not the live Market.'
    if (s.replaying)
      return 'Trading is off during Replay: go Back to live to trade. Your live Positions are still checked.'
    return null
  })
}

function isSide(value: string | null): value is OrderSide {
  return value === 'buy' || value === 'sell'
}

function isType(value: string | null): value is OrderType {
  return value === 'market' || value === 'limit'
}

const SEG_ITEM = 'h-7 text-[12.5px] font-medium text-mut data-checked:text-fg'
const INPUT =
  'font-number h-[34px] w-full min-w-0 rounded-[9px] border-0 bg-raise ps-2.5 pe-12 text-[13px] text-fg shadow-[inset_0_0_0_1px_var(--hair)] placeholder:text-mut'
const SUFFIX =
  'font-number pointer-events-none absolute end-2.5 top-0 flex h-[34px] items-center text-[11.5px] text-mut'

/** What the person reads after placing: the Fill, the resting Order, or why nothing happened. */
function describe(result: OrderResult): { text: string; kind: 'done' | 'block' } {
  if (result.filled === false) {
    if (result.reason !== undefined) return { text: result.reason, kind: 'block' }
    const order = 'resting' in result ? result.resting : result.cancelled
    const verb = order.side === 'buy' ? 'Buy' : 'Sell'
    const where = 'resting' in result ? 'rests in Orders' : 'cancelled'
    return { text: `${verb} ${restingText(order)} ${where}.`, kind: 'done' }
  }
  const steps = incrementsFor(result.market)
  const verb = result.side === 'buy' ? 'Bought' : 'Sold'
  if (!steps) return { text: `${verb} for ${formatMoney(result.notional)}.`, kind: 'done' }
  const size = formatUnitsTo(result.size, steps.size, 5)
  const price = formatUnits(result.price, steps.price)
  const levels = result.levels === 1 ? '1 Level' : `${result.levels} Levels`
  const pnl = result.pnl === undefined ? '' : `, P&L ${formatMoney(result.pnl, true)}`
  let text = `${verb} ${size} ${baseOf(result.market)} at ${price} across ${levels}${pnl}, fee ${formatMoney(result.fee)}.`
  if (result.resting) text += ` The other ${restingText(result.resting)} rests in Orders.`
  if (result.unrested) text += ` ${result.unrested}`
  return { text, kind: 'done' }
}

/** "0.01 BTC at 99.00" for a resting Order. */
function restingText(order: OrderValue): string {
  const steps = incrementsFor(order.market)
  if (!steps) return 'Order'
  const size = formatUnitsTo(order.size, steps.size, 5)
  return `${size} ${baseOf(order.market)} at ${formatUnits(order.price, steps.price)}`
}

const MINI =
  'h-[26px] rounded-[8px] border-0 px-2.5 text-[12px] font-medium whitespace-nowrap shadow-[inset_0_0_0_1px_var(--hair)]'

/** Reset to $10,000, asked twice since it closes everything (ADR 0017). */
function ResetAccount() {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <Button
        type="button"
        onClick={() => setAsking(true)}
        className={cn(MINI, 'bg-raise text-fg')}
      >
        Reset to $10,000
      </Button>
    )
  }
  return (
    <span role="group" aria-label="Close everything and start again?" className="flex gap-1.5">
      <Button
        type="button"
        autoFocus
        onClick={() => {
          resetPaper()
          setAsking(false)
        }}
        className={cn(MINI, 'bg-down text-panel shadow-none')}
      >
        Reset
      </Button>
      <Button
        type="button"
        onClick={() => setAsking(false)}
        className={cn(MINI, 'bg-raise text-fg')}
      >
        Keep
      </Button>
    </span>
  )
}

/** The Paper account at the top of the ticket column (layout T2); the frame loop writes it. */
function AccountHeader() {
  return (
    <div
      ref={attachAccount}
      className="flex flex-col gap-2 p-3 shadow-[inset_0_-1px_0_var(--hair)]"
    >
      <div className="flex min-h-[26px] items-center justify-between gap-2">
        <h2 className={cn(LABEL, 'm-0 font-normal whitespace-nowrap')}>Paper account · equity</h2>
        <ResetAccount />
      </div>
      <p
        data-account="equity"
        className="font-figure m-0 text-[26px] leading-8 font-semibold tabular-nums"
      >
        —
      </p>
      <dl className="m-0 grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-0.5">
          <dt className={LABEL}>Balance</dt>
          <dd data-account="balance" className="font-number m-0 text-[12px] tabular-nums">
            —
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className={LABEL}>Unrealised P&amp;L</dt>
          <dd
            data-account="unrealised"
            className={cn('font-number m-0 text-[12px] tabular-nums', SIGNED)}
          >
            —
          </dd>
        </div>
      </dl>
      <p data-account="memory" hidden className="m-0 text-[12px] leading-[1.35] text-mut">
        This browser keeps no storage here, so the account lasts only until the tab closes.
      </p>
    </div>
  )
}

/**
 * The Order ticket, market or limit: inputs are UI state (ADR 0016); a market Order's estimate for
 * them is worked out in the worker from the live Book and written by the frame loop (ADR 0002).
 */
function Ticket() {
  const market = useUi((s) => s.market)
  const side = useTicketSide((s) => s.side)
  const [type, setType] = useState<OrderType>('market')
  const [size, setSize] = useState('')
  const [limit, setLimit] = useState('')
  const [unit, setUnit] = useState<SizeUnit>('usd')
  const [takeProfit, setTakeProfit] = useState('')
  const [stopLoss, setStopLoss] = useState('')
  const moved = useAccountMoved()
  // The result line drops itself once the account moved on: the Order it names was cancelled or
  // filled, or the Position closed (it would no longer be true).
  const [said, setSaid] = useState<{ text: string; kind: 'done' | 'block'; at: number } | null>(
    null,
  )
  const note = said?.at === moved ? said : null
  const setNote = (next: { text: string; kind: 'done' | 'block' }) =>
    setSaid({ ...next, at: movedCount() })
  const [placing, setPlacing] = useState(false)
  const [leverage, setLeverage] = useState(1)
  const base = baseOf(market)
  const sizeId = useId()
  const priceId = useId()
  const exitsId = useId()
  const sizeUnit = unit === 'usd' ? 'USD' : base
  const off = useTicketOff()
  const offId = useId()

  const typed = sizeFrom(size, unit, market)
  const exitUnit = useUi((s) => s.exitUnit)
  // A price goes to the worker with the estimate; a % or a P&L is worked out from the estimate
  // itself, when the Order is placed (ADR 0019).
  const exits: Partial<Exits> | { reason: string } =
    exitUnit === 'price' ? exitsFrom(market, takeProfit, stopLoss) : {}
  useEffect(
    () => setTicketExits({ takeProfit, stopLoss, unit: exitUnit }),
    [takeProfit, stopLoss, exitUnit],
  )
  const switchExitUnit = (to: ExitUnit) => {
    const basis = basisOfEstimate(trading.estimate)
    const read = exitsFrom(market, takeProfit, stopLoss, exitUnit, basis)
    const steps = incrementsFor(market)
    const text = (ticks: number | null) => exitText(ticks, to, basis, steps)
    setTakeProfit('reason' in read ? '' : text(read.takeProfit))
    setStopLoss('reason' in read ? '' : text(read.stopLoss))
  }
  const limitPrice = (() => {
    const steps = incrementsFor(market)
    return steps ? parsePrice(limit, steps.price) : null
  })()
  // The worker estimates what is typed so far; exits it cannot read yet are left out. A limit
  // Order is estimated at its price once one is typed.
  const inputs: TicketInputs = {
    market,
    side,
    leverage,
    size: typed,
    ...(type === 'limit' ? { price: limitPrice } : {}),
    ...('reason' in exits ? {} : exits),
  }
  const inputsKey = JSON.stringify(inputs)
  useEffect(() => sendTicket(JSON.parse(inputsKey) as TicketInputs), [inputsKey])
  useEffect(() => () => sendTicket(null), [])

  const switchUnit = (next: SizeUnit) => {
    if (next === unit) return
    setSize(sizeSwitched(next, market))
    setUnit(next)
  }

  const share = (percent: number) => {
    const text = sizeForShare(percent, unit, market)
    if (text === null) setNote({ text: 'The Book has not arrived yet.', kind: 'block' })
    else setSize(text)
  }

  const place = async (event: FormEvent) => {
    event.preventDefault()
    if (placing || off) return
    if (!typed) {
      const example = unit === 'usd' ? 'USD, such as 250' : `${base}, such as 0.01`
      setNote({ text: `Type a size in ${example}.`, kind: 'block' })
      return
    }
    if ('usd' in typed && typed.usd < MIN_ORDER) {
      setNote({ text: 'An Order must be at least $10.', kind: 'block' })
      return
    }
    let price = 0
    if (type === 'limit') {
      if (limitPrice === null) {
        const steps = incrementsFor(market)
        const step = steps ? ` in steps of ${steps.price}` : ''
        setNote({ text: `Type a limit price in USD${step}.`, kind: 'block' })
        return
      }
      price = limitPrice
    }
    const read =
      exitUnit === 'price'
        ? exits
        : exitsFrom(market, takeProfit, stopLoss, exitUnit, basisOfEstimate(trading.estimate))
    if ('reason' in read) {
      setNote({ text: read.reason, kind: 'block' })
      return
    }
    setPlacing(true)
    const order = { market, side, size: typed, leverage, ...read }
    const result = await sendPaper(
      type === 'limit' ? { do: 'limit', price, ...order } : { do: 'order', ...order },
    )
    setPlacing(false)
    setNote(describe(result))
    if (result.filled || 'resting' in result) {
      setTakeProfit('')
      setStopLoss('')
    }
  }

  return (
    <form
      onSubmit={place}
      className="flex flex-col gap-2.5 p-3"
      aria-label={`${base} ${type} Order`}
      aria-describedby={off ? offId : undefined}
    >
      {off && (
        <p
          id={offId}
          className="m-0 rounded-[10px] bg-raise p-2.5 text-[12px] leading-[1.35] text-fg shadow-[inset_0_0_0_1px_var(--hair)]"
        >
          {off}
        </p>
      )}
      <p
        ref={attachTicker}
        data-ticker={market}
        className="m-0 flex items-baseline justify-between gap-2 text-[12px] text-mut"
      >
        <span className="font-number text-[13px] font-semibold text-fg">{market}</span>
        <span>
          Mid <span data-ticker-part="mid" className="font-number text-fg tabular-nums" />
        </span>
      </p>
      <fieldset
        disabled={off !== null}
        className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0 disabled:opacity-50"
      >
        <SegmentedControl
          aria-label="Side"
          value={side}
          onValueChange={(value) => {
            if (isSide(value)) setTicketSide(value)
          }}
          className="grid grid-cols-2 rounded-[11px] border-hair bg-raise p-[3px]"
        >
          <SegmentedControlIndicator
            className={cn('rounded-[8px] border-0', side === 'buy' ? 'bg-up' : 'bg-down')}
          />
          <SegmentedControlItem
            value="buy"
            className="h-8 text-[14px] font-semibold text-mut data-checked:text-panel"
          >
            Buy / Long
          </SegmentedControlItem>
          <SegmentedControlItem
            value="sell"
            className="h-8 text-[14px] font-semibold text-mut data-checked:text-panel"
          >
            Sell / Short
          </SegmentedControlItem>
        </SegmentedControl>
        <div className="flex items-center justify-between gap-2">
          <SegmentedControl
            aria-label="Order type"
            value={type}
            onValueChange={(value) => {
              if (isType(value)) setType(value)
            }}
            className="grid w-[150px] grid-cols-2 rounded-[9px] border-hair bg-raise p-[2px]"
          >
            <SegmentedControlIndicator className="rounded-[7px] border-0 bg-panel shadow-[0_0_0_1px_var(--hair)]" />
            <SegmentedControlItem value="market" className={SEG_ITEM}>
              Market
            </SegmentedControlItem>
            <SegmentedControlItem value="limit" className={SEG_ITEM}>
              Limit
            </SegmentedControlItem>
          </SegmentedControl>
          <SegmentedControl
            aria-label="Size in"
            value={unit}
            onValueChange={(value) => {
              if (isUnit(value)) switchUnit(value)
            }}
            className="rounded-[9px] border-hair bg-raise p-0.5"
          >
            <SegmentedControlIndicator className="rounded-[7px] border-0 bg-panel shadow-[inset_0_0_0_1px_var(--hair)]" />
            <SegmentedControlItem value="usd" className={SEGMENT}>
              USD
            </SegmentedControlItem>
            <SegmentedControlItem value="base" className={SEGMENT}>
              {base}
            </SegmentedControlItem>
          </SegmentedControl>
        </div>
        <div ref={attachEstimate} className="flex flex-col gap-1">
          <label htmlFor={sizeId} className={LABEL}>
            Size
          </label>
          <div className="relative flex">
            <input
              ref={attachSizeInput}
              id={sizeId}
              value={size}
              onChange={(event) => setSize(event.target.value)}
              inputMode="decimal"
              autoComplete="off"
              placeholder={unit === 'usd' ? '1,000' : '0.01'}
              aria-describedby={`${sizeId}-hint`}
              className="font-number h-[34px] w-full min-w-0 rounded-[9px] border-0 bg-raise ps-2.5 pe-12 text-[13px] text-fg shadow-[inset_0_0_0_1px_var(--hair)] placeholder:text-mut"
            />
            <span className="font-number pointer-events-none absolute end-2.5 top-0 flex h-[34px] items-center text-[11.5px] text-mut">
              {sizeUnit}
            </span>
          </div>
          <p
            id={`${sizeId}-hint`}
            data-estimate="hint"
            className="font-number m-0 min-h-[16px] text-[11.5px] text-mut tabular-nums"
          />
          <div className="grid grid-cols-4 gap-1.5">
            {SHARES.map((percent) => (
              <Button
                key={percent}
                type="button"
                onClick={() => share(percent)}
                aria-label={`${percent}% of what is available`}
                className={cn(MINI, 'font-number bg-raise text-fg')}
              >
                {percent}%
              </Button>
            ))}
          </div>
        </div>
        {type === 'limit' && (
          <div className="flex flex-col gap-1">
            <label htmlFor={priceId} className={LABEL}>
              Limit price
            </label>
            <div className="relative flex">
              <input
                id={priceId}
                value={limit}
                onChange={(event) => setLimit(event.target.value)}
                inputMode="decimal"
                autoComplete="off"
                placeholder="Price"
                className={INPUT}
              />
              <span className={SUFFIX}>USD</span>
            </div>
          </div>
        )}
        <Slider
          min={1}
          max={MAX_LEVERAGE}
          step={1}
          value={leverage}
          format={(value: number) => `${value}x`}
          onValueChange={(value) => {
            if (typeof value === 'number') setLeverage(value)
          }}
          className="min-w-0 gap-1"
        >
          <div className="flex items-baseline justify-between">
            <span className={LABEL} aria-hidden="true">
              Leverage
            </span>
            <span className="font-number text-[12px] font-semibold">{leverage}x</span>
          </div>
          <SliderControl className="h-5">
            <SliderTrack className="h-1.5 rounded-full bg-grid">
              <SliderIndicator className="rounded-full bg-acc" />
              <SliderThumb
                aria-label="Leverage"
                className="size-4 border-2 border-panel bg-acc shadow-[0_0_0_1px_var(--acc)]"
              />
            </SliderTrack>
          </SliderControl>
          <div
            aria-hidden="true"
            className="font-number flex justify-between px-[5px] text-[10.5px] text-mut"
          >
            {LEVERAGE_TICKS.map((tick) => (
              <span key={tick}>{tick}</span>
            ))}
          </div>
        </Slider>
        <div className="flex items-center justify-between gap-2">
          <span className={LABEL}>Exits in</span>
          <ExitUnitControl onSwitch={switchExitUnit} />
        </div>
        <div ref={attachEstimate} className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${exitsId}-tp`} className={LABEL}>
              Take-profit
            </label>
            <input
              id={`${exitsId}-tp`}
              aria-describedby={`${exitsId}-tp-hint`}
              value={takeProfit}
              onChange={(event) => setTakeProfit(event.target.value)}
              inputMode="decimal"
              autoComplete="off"
              placeholder="Optional"
              className={PRICE_INPUT}
            />
            <span
              id={`${exitsId}-tp-hint`}
              data-estimate="tp-hint"
              className="font-number min-h-[15px] text-[11px] text-mut"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${exitsId}-sl`} className={LABEL}>
              Stop-loss
            </label>
            <input
              id={`${exitsId}-sl`}
              aria-describedby={`${exitsId}-sl-hint`}
              value={stopLoss}
              onChange={(event) => setStopLoss(event.target.value)}
              inputMode="decimal"
              autoComplete="off"
              placeholder="Optional"
              className={PRICE_INPUT}
            />
            <span
              id={`${exitsId}-sl-hint`}
              data-estimate="sl-hint"
              className="font-number min-h-[15px] text-[11px] text-mut"
            />
          </div>
        </div>
        <div
          ref={attachEstimate}
          className="flex flex-col gap-1 rounded-[10px] bg-raise p-2.5 text-[12px] leading-[1.35]"
        >
          {type === 'market' ? (
            <dl aria-label="Estimate against the live Book" className="m-0 flex flex-col gap-1">
              <EstimateRow label="Estimated fill price" field="price" />
              <EstimateRow label="Slippage, walking the Book" field="slippage" />
              <EstimateRow label="Fee 0.05% taker" field="fee" />
              <EstimateRow label="Margin required" field="margin" />
              <EstimateRow label="Liquidation price" field="liquidation" warn />
            </dl>
          ) : (
            <dl aria-label="Estimate for this limit Order" className="m-0 flex flex-col gap-1">
              <EstimateRow label="Average fill price" field="price" />
              <EstimateRow label="Crossing the Book now" field="crossing" />
              <EstimateRow label="Fee" field="fee" />
              <EstimateRow label="Margin required" field="margin" />
              <EstimateRow label="Liquidation price" field="liquidation" warn />
            </dl>
          )}
          <p data-estimate="reason" hidden className="m-0 pt-0.5 text-down" />
        </div>
        {type === 'limit' && (
          <p className="m-0 text-[12px] leading-[1.35] text-mut">
            Rests until a real Trade prints through its price, then fills at it. Fee 0.02%; a price
            that crosses the Book fills at once at 0.05%.
          </p>
        )}
        <Button
          type="submit"
          disabled={placing}
          className={cn(
            'h-10 rounded-[11px] border-0 text-[14px] font-semibold',
            side === 'buy' ? 'bg-up text-panel' : 'bg-down text-panel',
          )}
        >
          {side === 'buy' ? 'Buy / Long' : 'Sell / Short'} {base}
        </Button>
        <p
          data-kind={note?.kind}
          className="m-0 min-h-[17px] text-[12px] leading-[1.35] text-mut data-[kind=block]:text-down data-[kind=done]:text-fg"
        >
          {off ? null : note?.text}
        </p>
        <div
          ref={attachAccount}
          className="font-number flex justify-between text-[12px] text-mut tabular-nums"
        >
          <span>Available</span>
          <span data-account="balance" className="text-fg">
            —
          </span>
        </div>
      </fieldset>
    </form>
  )
}

/** Layout T2's ticket column (ADR 0017): the Paper account above a market Order ticket. */
export function TicketColumn() {
  return (
    <section
      ref={attachTicket}
      data-ticket=""
      aria-label="Order ticket"
      className={cn(
        'flex flex-col overflow-auto rounded-[10px] border border-hair bg-panel',
        TICKET_PLACE,
      )}
    >
      <AccountHeader />
      <Ticket />
    </section>
  )
}

/**
 * The ticket on a phone (ADR 0017): a full-width sheet over the page, opened by Buy and Sell above
 * the status bar or by B and S. A modal <dialog>: ui-sdk's Drawer and Dialog would add 18-32 KB
 * gzipped, past the trading chunks' 25 KB cap.
 */
export function TicketSheet() {
  return (
    <dialog
      ref={attachTicket}
      data-ticket=""
      aria-label="Order ticket"
      onClick={(event) => {
        // A press on the backdrop lands on the dialog itself.
        if (event.target === event.currentTarget) leaveTicket()
      }}
      className="mx-0 mt-auto mb-0 max-h-[92dvh] w-full max-w-full overflow-y-auto rounded-t-[14px] border-0 bg-panel p-0 text-fg shadow-[inset_0_1px_0_var(--hair)] backdrop:bg-black/50"
    >
      <div className="flex items-center justify-between px-3 pt-2.5">
        <h2 className="m-0 text-[14px] font-semibold">Order ticket</h2>
        <Button type="button" onClick={leaveTicket} className={cn(MINI, 'bg-raise text-fg')}>
          Close
        </Button>
      </div>
      <AccountHeader />
      <Ticket />
    </dialog>
  )
}

/** Buy and Sell fixed above the status bar on a phone; each opens the ticket sheet on its side. */
export function PhoneTradeBar() {
  return (
    <div data-trade-bar="" className="grid grid-cols-2 gap-1.5 md:hidden">
      <Button
        type="button"
        aria-haspopup="dialog"
        onClick={() => openTicket('buy', false)}
        className="h-10 rounded-[11px] border-0 bg-up text-[14px] font-semibold text-panel"
      >
        Buy / Long
      </Button>
      <Button
        type="button"
        aria-haspopup="dialog"
        onClick={() => openTicket('sell', false)}
        className="h-10 rounded-[11px] border-0 bg-down text-[14px] font-semibold text-panel"
      >
        Sell / Short
      </Button>
    </div>
  )
}
