import { BOOK_ROWS } from '../session/protocol.ts'
import { attachBookTable } from './book-table.ts'
import { cn } from './cn.ts'

// Row 0 is nearest the Spread: asks are listed from row 15 down to 0, bids from 0 to 15.
const ASK_ROWS = Array.from({ length: BOOK_ROWS }, (_, i) => BOOK_ROWS - 1 - i)
const BID_ROWS = Array.from({ length: BOOK_ROWS }, (_, i) => i)

const ROW = 'book-row h-[21px]'
const CELL = 'p-0 text-right'

function SideLabel({ children }: { children: string }) {
  return (
    <tr className="sr-only">
      <th scope="rowgroup" colSpan={3}>
        {children}
      </th>
    </tr>
  )
}

/**
 * The Book as a real table of 16 asks over 16 bids (ADR 0002). React renders it once; the frame
 * loop writes every live value into it through `attachBookTable`.
 */
export function BookTable() {
  return (
    <table
      ref={attachBookTable}
      className="font-number w-full table-fixed border-collapse text-[12px] tabular-nums"
    >
      <caption className="sr-only">Order book, asks above bids</caption>
      <thead>
        <tr className="text-[10.5px] tracking-[0.07em] text-mut uppercase">
          <th scope="col" className="ps-3.5 pt-1.5 pb-1 text-left font-normal">
            Price
          </th>
          <th scope="col" className="pt-1.5 pb-1 text-right font-normal">
            Size
          </th>
          <th scope="col" className="pe-3.5 pt-1.5 pb-1 text-right font-normal">
            Total
          </th>
        </tr>
      </thead>
      <tbody className="book-asks">
        <SideLabel>Asks</SideLabel>
        {ASK_ROWS.map((row) => (
          <tr key={row} data-side="asks" data-row={row} className={ROW}>
            <td className="p-0 ps-3.5 text-left text-down" />
            <td className={cn(CELL, 'text-fg')}>
              <span data-part="bar" aria-hidden="true" className="book-bar" />
              <span data-part="size" className="book-size" />
            </td>
            <td className={cn(CELL, 'pe-3.5 text-mut')} />
          </tr>
        ))}
      </tbody>
      <tbody>
        <tr>
          <td colSpan={3} className="px-1.5 py-1">
            <div className="flex items-baseline justify-between rounded-[10px] bg-raise px-2.5 py-1.5">
              <span className="sr-only">Last price</span>
              <span
                data-book="last"
                data-direction="up"
                className="font-figure text-[18px] leading-6 font-semibold text-fg data-[direction=down]:text-down data-[direction=up]:text-up"
              >
                —
              </span>
              <span className="text-mut">
                Spread <span data-book="spread">—</span>
              </span>
            </div>
          </td>
        </tr>
      </tbody>
      <tbody className="book-bids">
        <SideLabel>Bids</SideLabel>
        {BID_ROWS.map((row) => (
          <tr key={row} data-side="bids" data-row={row} className={ROW}>
            <td className="p-0 ps-3.5 text-left text-up" />
            <td className={cn(CELL, 'text-fg')}>
              <span data-part="bar" aria-hidden="true" className="book-bar" />
              <span data-part="size" className="book-size" />
            </td>
            <td className={cn(CELL, 'pe-3.5 text-mut')} />
          </tr>
        ))}
      </tbody>
    </table>
  )
}
