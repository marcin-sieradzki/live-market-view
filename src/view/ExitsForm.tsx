import { Button } from '@ui-sdk/react/button'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { useId, useState, type FormEvent } from 'react'
import type { MarketId } from '../session/protocol.ts'
import { attachAccount, incrementsFor } from './account-panel.ts'
import { attachExitCard, editCard, saveCard } from './chart-exits.ts'
import { cn } from './cn.ts'
import type { ExitKind, Exits } from './exit-drag.ts'
import { basisOfPosition, EXIT_UNITS, exitHint, exitText, type ExitUnit } from './exit-units.ts'
import { exitsFrom, PRICE_INPUT } from './exits.ts'
import { sendPaper } from './paper-commands.ts'
import { trading } from './trading-bridge.ts'
import { useUi } from './ui-store.ts'

const LABEL = 'font-number text-[10px] tracking-[0.12em] text-mut uppercase'
const MINI =
  'h-[34px] rounded-[8px] border-0 bg-raise px-2.5 text-[12px] font-medium text-fg shadow-[inset_0_0_0_1px_var(--hair)]'
const SEGMENT = 'h-[26px] px-2.5 text-[12px] font-medium text-mut data-checked:text-fg'
const UNIT_NAME: Record<ExitUnit, string> = { price: 'Price', percent: '%', pnl: 'P&L $' }
const EXAMPLE: Record<ExitUnit, string> = {
  price: 'None',
  percent: 'None, or 1.5',
  pnl: 'None, or 25',
}

const positionOf = (market: MarketId) =>
  trading.account?.positions.find((p) => p.market === market) ?? null

function isExitUnit(value: string | null): value is ExitUnit {
  return EXIT_UNITS.includes(value as ExitUnit)
}

/** Price, % or P&L $ for the exits (ADR 0019); the choice is kept for the next visit. */
export function ExitUnitControl({
  className,
  onSwitch,
}: {
  className?: string
  /** Called with the new unit before it is chosen, to show what is typed in it. */
  onSwitch?(to: ExitUnit): void
}) {
  const unit = useUi((s) => s.exitUnit)
  const setUnit = useUi((s) => s.setExitUnit)
  return (
    <SegmentedControl
      aria-label="Take-profit and Stop-loss typed as"
      value={unit}
      onValueChange={(value) => {
        if (!isExitUnit(value) || value === unit) return
        onSwitch?.(value)
        setUnit(value)
      }}
      className={cn('rounded-[9px] border-hair bg-raise p-0.5', className)}
    >
      <SegmentedControlIndicator className="rounded-[7px] border-0 bg-panel shadow-[inset_0_0_0_1px_var(--hair)]" />
      {EXIT_UNITS.map((id) => (
        <SegmentedControlItem key={id} value={id} className={SEGMENT}>
          {UNIT_NAME[id]}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  )
}

/**
 * Sets, changes or clears an open Position's Take-profit and Stop-loss: the Positions tab's Edit
 * form, in price, % or P&L $, and the chart's edit card (`card`), in prices, opened on what was
 * dragged (ADR 0019). The typed text is UI state (ADR 0016); the worker judges the prices.
 */
export function ExitsForm({
  market,
  card,
  onDone,
}: {
  market: MarketId
  card?: { kind: ExitKind; exits: Exits }
  onDone(): void
}) {
  const chosen = useUi((s) => s.exitUnit)
  const unit = card ? 'price' : chosen
  // % and P&L $ are worked out from the Position as it was when the form opened.
  const [basis] = useState(() => {
    const position = positionOf(market)
    return position ? basisOfPosition(position) : null
  })
  const steps = incrementsFor(market)
  const [typed, setTyped] = useState(() => {
    const from = card?.exits ?? positionOf(market)
    return {
      unit,
      takeProfit: exitText(from?.takeProfit ?? null, unit, basis, steps),
      stopLoss: exitText(from?.stopLoss ?? null, unit, basis, steps),
    }
  })
  const [note, setNote] = useState<string | null>(null)
  const id = useId()
  const read = (text: { takeProfit: string; stopLoss: string }, from: ExitUnit = unit) =>
    exitsFrom(market, text.takeProfit, text.stopLoss, from, basis)
  // The unit changed: what was typed is shown in the new one.
  if (typed.unit !== unit) {
    const exits = read(typed, typed.unit)
    const text = (ticks: number | null) => exitText(ticks, unit, basis, steps)
    setTyped(
      'reason' in exits
        ? { unit, takeProfit: '', stopLoss: '' }
        : { unit, takeProfit: text(exits.takeProfit), stopLoss: text(exits.stopLoss) },
    )
  }
  const change = (next: typeof typed) => {
    setTyped(next)
    if (!card) return
    const exits = read(next)
    if (!('reason' in exits)) editCard(exits)
  }
  const save = async (exits: Exits | { reason: string }) => {
    if ('reason' in exits) return setNote(exits.reason)
    const result = card ? await saveCard(exits) : await sendPaper({ do: 'exits', market, ...exits })
    if (result.set) onDone()
    else setNote(result.reason)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void save(read(typed))
  }
  const toBreakeven = () => {
    const breakeven = positionOf(market)?.breakeven ?? null
    const exits = read({ ...typed, stopLoss: '' })
    if (breakeven !== null) void save('reason' in exits ? exits : { ...exits, stopLoss: breakeven })
  }
  const field = (kind: ExitKind, name: string, key: 'takeProfit' | 'stopLoss') => (
    <div className={cn('flex flex-col gap-1', !card && 'w-[150px]')}>
      <label htmlFor={`${id}-${key}`} className={LABEL}>
        {kind === 'take-profit' && !card ? `${market} ${name}` : name}
      </label>
      <input
        id={`${id}-${key}`}
        value={typed[key]}
        onChange={(event) => change({ ...typed, [key]: event.target.value })}
        inputMode="decimal"
        autoComplete="off"
        placeholder={EXAMPLE[unit]}
        autoFocus={card ? card.kind === kind : kind === 'take-profit'}
        aria-describedby={`${id}-${key}-hint`}
        className={PRICE_INPUT}
      />
      <span id={`${id}-${key}-hint`} className="font-number min-h-[15px] text-[11px] text-mut">
        {exitHint(typed[key], unit, basis, steps)}
      </span>
    </div>
  )
  return (
    <form
      ref={(element) => {
        const detach = attachAccount(element)
        if (card) attachExitCard(element)
        return () => {
          detach?.()
          if (card) attachExitCard(null)
        }
      }}
      onSubmit={submit}
      aria-label={`${market} Take-profit and Stop-loss`}
      className={
        card
          ? 'flex flex-col gap-2 p-3'
          : 'flex flex-wrap items-start gap-2 px-3 py-2.5 shadow-[inset_0_1px_0_var(--hair)]'
      }
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onDone()
        }
      }}
    >
      {!card && <ExitUnitControl className="mt-[19px] self-start" />}
      {field('take-profit', 'Take-profit', 'takeProfit')}
      {field('stop-loss', 'Stop-loss', 'stopLoss')}
      <div className={cn('flex flex-wrap gap-2', !card && 'mt-[19px]')}>
        <Button type="submit" data-exit-save="" className={cn(MINI, 'bg-fg text-panel')}>
          Save
        </Button>
        <Button type="button" data-breakeven={market} hidden onClick={toBreakeven} className={MINI}>
          Stop-loss to breakeven
        </Button>
        <Button
          type="button"
          onClick={() => void save({ takeProfit: null, stopLoss: null })}
          className={MINI}
        >
          Remove both
        </Button>
        <Button type="button" onClick={onDone} className={MINI}>
          Cancel
        </Button>
      </div>
      <p data-exit-problem="" hidden className="m-0 basis-full text-[12px] text-warn" />
      {note && <p className="m-0 basis-full text-[12px] text-down">{note}</p>}
    </form>
  )
}
