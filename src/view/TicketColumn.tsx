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
import { useId, useState, type FormEvent } from 'react'
import {
  MAX_LEVERAGE,
  MIN_ORDER,
  type MarketId,
  type OrderResult,
  type OrderSide,
  type OrderValue,
} from '../session/protocol.ts'
import { attachAccount, incrementsFor } from './account-panel.ts'
import { cn } from './cn.ts'
import { formatUnits, formatUnitsTo } from './format.ts'
import { exitsFrom, PRICE_INPUT } from './exits.ts'
import { formatMoney, parseMoney, parsePrice } from './money.ts'
import { resetPaper, sendPaper } from './paper-commands.ts'
import { TICKET_PLACE } from './trading-frames.ts'
import { useUi } from './ui-store.ts'

const BASE: Record<MarketId, string> = { 'BTC-USD': 'BTC', 'ETH-USD': 'ETH' }
const LABEL = 'font-number text-[10px] tracking-[0.12em] text-mut uppercase'
const SIGNED = 'data-[sign=up]:text-up data-[sign=down]:text-down'
const LEVERAGE_TICKS = ['1x', '2', '3', '4', '5', '6', '7', '8', '9', '10x']

type OrderType = 'market' | 'limit'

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
  let text = `${verb} ${size} ${BASE[result.market]} at ${price} across ${levels}, fee ${formatMoney(result.fee)}.`
  if (result.resting) text += ` The other ${restingText(result.resting)} rests in Orders.`
  if (result.unrested) text += ` ${result.unrested}`
  return { text, kind: 'done' }
}

/** "0.01 BTC at 99.00" for a resting Order. */
function restingText(order: OrderValue): string {
  const steps = incrementsFor(order.market)
  if (!steps) return 'Order'
  const size = formatUnitsTo(order.size, steps.size, 5)
  return `${size} ${BASE[order.market]} at ${formatUnits(order.price, steps.price)}`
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

/** The Order ticket: side, market or limit, size in USD; inputs are UI state (ADR 0016). */
function Ticket() {
  const market = useUi((s) => s.market)
  const [side, setSide] = useState<OrderSide>('buy')
  const [type, setType] = useState<OrderType>('market')
  const [size, setSize] = useState('')
  const [limit, setLimit] = useState('')
  const [takeProfit, setTakeProfit] = useState('')
  const [stopLoss, setStopLoss] = useState('')
  const [note, setNote] = useState<{ text: string; kind: 'done' | 'block' } | null>(null)
  const [placing, setPlacing] = useState(false)
  const [leverage, setLeverage] = useState(1)
  const base = BASE[market]
  const sizeId = useId()
  const priceId = useId()
  const exitsId = useId()

  const place = async (event: FormEvent) => {
    event.preventDefault()
    if (placing) return
    const usd = parseMoney(size)
    if (usd === null) {
      setNote({ text: 'Type a size in USD, such as 250.', kind: 'block' })
      return
    }
    if (usd < MIN_ORDER) {
      setNote({ text: 'An Order must be at least $10.', kind: 'block' })
      return
    }
    let price = 0
    if (type === 'limit') {
      const steps = incrementsFor(market)
      const parsed = steps ? parsePrice(limit, steps.price) : null
      if (parsed === null) {
        const step = steps ? ` in steps of ${steps.price}` : ''
        setNote({ text: `Type a limit price in USD${step}.`, kind: 'block' })
        return
      }
      price = parsed
    }
    const exits = exitsFrom(market, takeProfit, stopLoss)
    if ('reason' in exits) {
      setNote({ text: exits.reason, kind: 'block' })
      return
    }
    setPlacing(true)
    const order = { market, side, size: { usd }, leverage, ...exits }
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
    >
      <SegmentedControl
        aria-label="Side"
        value={side}
        onValueChange={(value) => {
          if (isSide(value)) setSide(value)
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
      <div className="flex flex-col gap-1">
        <label htmlFor={sizeId} className={LABEL}>
          Size
        </label>
        <div className="relative flex">
          <input
            id={sizeId}
            value={size}
            onChange={(event) => setSize(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
            placeholder="1,000"
            className={INPUT}
          />
          <span className={SUFFIX}>USD</span>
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
          <SliderTrack className="h-1 bg-raise">
            <SliderIndicator className="bg-acc" />
            <SliderThumb aria-label="Leverage" className="size-4 border-acc bg-panel" />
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
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${exitsId}-tp`} className={LABEL}>
            Take-profit
          </label>
          <input
            id={`${exitsId}-tp`}
            value={takeProfit}
            onChange={(event) => setTakeProfit(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
            placeholder="Optional"
            className={PRICE_INPUT}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${exitsId}-sl`} className={LABEL}>
            Stop-loss
          </label>
          <input
            id={`${exitsId}-sl`}
            value={stopLoss}
            onChange={(event) => setStopLoss(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
            placeholder="Optional"
            className={PRICE_INPUT}
          />
        </div>
      </div>
      <p className="m-0 text-[12px] leading-[1.35] text-mut">
        {type === 'market'
          ? 'Fills at once against the live Book, Level by Level. Fee 0.05%.'
          : 'Rests until a real Trade prints through its price, then fills at it. Fee 0.02%; a price that crosses the Book fills at once at 0.05%.'}{' '}
        Margin is size ÷ leverage; the Position is liquidated when its margin left falls below 0.5%
        of its size.
      </p>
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
        {note?.text}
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
    </form>
  )
}

/** Layout T2's ticket column (ADR 0017): the Paper account above a market Order ticket. */
export function TicketColumn() {
  return (
    <section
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
