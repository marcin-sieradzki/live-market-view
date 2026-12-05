import { HISTORY_LENGTH } from '../session/protocol.ts'
import { attachAccount } from './account-panel.ts'
import { cn } from './cn.ts'

export const HEAD =
  'px-3 pt-1.5 pb-1 text-right text-[10.5px] font-normal tracking-[0.07em] whitespace-nowrap text-mut uppercase'
export const CELL = 'px-3 text-right whitespace-nowrap'
export const SIGNED = 'data-[sign=up]:text-up data-[sign=down]:text-down'

const ROWS = Array.from({ length: HISTORY_LENGTH }, (_, i) => i)

/**
 * A Paper account table's head: Market, then `columns`, then an unnamed column for the row's
 * buttons when `actions` names it for screen readers.
 */
export function TableHead({ columns, actions }: { columns: readonly string[]; actions?: string }) {
  return (
    <thead>
      <tr>
        <th scope="col" className={cn(HEAD, 'text-left')}>
          Market
        </th>
        {columns.map((column) => (
          <th key={column} scope="col" className={HEAD}>
            {column}
          </th>
        ))}
        {actions && (
          <th scope="col" className={HEAD}>
            <span className="sr-only">{actions}</span>
          </th>
        )}
      </tr>
    </thead>
  )
}

const COLUMNS = [
  'Side',
  'Size',
  'Entry',
  'Exit',
  'Fees',
  'P&L after fees',
  'Closed by',
  'Time',
] as const

/**
 * The History tab (ADR 0017): the latest closed trades, newest first. React renders the fixed rows
 * once; the frame loop fills and shows them when a trade closes (ADR 0002).
 */
export function HistoryTable() {
  return (
    <div ref={attachAccount} className="fit-rows">
      <table className="font-number w-full border-collapse text-[12px] tabular-nums">
        <caption className="caption-bottom px-3 py-2 text-left text-[11.5px] text-mut">
          The last {HISTORY_LENGTH} closed trades, newest first; the Stats count every one.
        </caption>
        <TableHead columns={COLUMNS} />
        <tbody>
          {ROWS.map((i) => (
            <tr key={i} data-history-row hidden className="h-8 shadow-[inset_0_1px_0_var(--hair)]">
              <th scope="row" data-part="market" className={cn(CELL, 'text-left font-semibold')} />
              <td data-part="side" data-cell="lead" className={cn(CELL, SIGNED)} />
              <td data-part="size" data-label="Size" className={CELL} />
              <td data-part="entry" data-label="Entry" className={CELL} />
              <td data-part="exit" data-label="Exit" className={CELL} />
              <td data-part="fees" data-label="Fees" className={CELL} />
              <td data-part="pnl" data-label="P&L after fees" className={cn(CELL, SIGNED)} />
              <td data-part="reason" data-label="Closed by" className={CELL} />
              <td data-part="time" data-label="Time" className={cn(CELL, 'text-mut')} />
            </tr>
          ))}
        </tbody>
      </table>
      <p data-account="no-history" className="m-0 max-w-[60ch] px-3 py-4 text-[13px] text-mut">
        No closed trades yet. Closing a Position, or part of one, adds it here; the last{' '}
        {HISTORY_LENGTH} are kept.
      </p>
    </div>
  )
}

const VALUE = 'font-number m-0 text-[20px] font-semibold tabular-nums text-fg'
const NOTE = 'font-number m-0 text-[11.5px] text-mut tabular-nums'

function Stat({
  label,
  value,
  note,
  signed = false,
}: {
  label: string
  value: string
  note?: string
  signed?: boolean
}) {
  return (
    <div className="flex flex-col gap-[5px]">
      <dt className="text-[10.5px] tracking-[0.07em] text-mut uppercase">{label}</dt>
      <dd data-account={value} className={cn(VALUE, signed && SIGNED)}>
        —
      </dd>
      <dd data-account={note} className={NOTE}>
        {note ? '' : ' '}
      </dd>
    </div>
  )
}

/** The Stats tab (ADR 0017): how the account has traded since the last Reset. */
export function StatsList() {
  return (
    <dl
      ref={attachAccount}
      className="m-0 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-[18px] gap-y-3.5 px-3 py-3.5"
    >
      <Stat label="Total return" value="return" note="return-money" signed />
      <Stat label="Realised P&L" value="realised" note="trades-note" signed />
      <Stat label="Win rate" value="win-rate" note="win-note" />
      <Stat label="Best trade" value="best" signed />
      <Stat label="Worst trade" value="worst" signed />
      <Stat label="Max drawdown" value="drawdown" note="peak" />
    </dl>
  )
}
