import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { DEPTH_LEVELS, PANELS, TRADE_ROWS, type Panel } from '../session/protocol.ts'
import { BookTable } from './BookTable.tsx'
import { cn } from './cn.ts'
import { attachDepthCanvas, attachDepthSummary } from './depth-chart.ts'
import { attachTradesTable } from './trades-table.ts'
import { SIDE_PLACE } from './trading-frames.ts'
import { useUi } from './ui-store.ts'

const LABELS: Record<Panel, string> = { book: 'Order book', trades: 'Trades', depth: 'Depth' }
const ROWS = Array.from({ length: TRADE_ROWS }, (_, i) => i)

function isPanel(value: string | null): value is Panel {
  return PANELS.includes(value as Panel)
}

/** The newest Trades in `TRADE_ROWS` fixed rows, written by the frame loop (ADR 0002). */
function TradesTable() {
  return (
    <table
      ref={attachTradesTable}
      className="font-number w-full table-fixed border-collapse text-[12px] tabular-nums"
    >
      <caption className="sr-only">Recent Trades, newest first</caption>
      <thead>
        <tr className="text-[10.5px] tracking-[0.07em] text-mut uppercase">
          <th scope="col" className="ps-3.5 pt-1.5 pb-1 text-left font-normal">
            Price
          </th>
          <th scope="col" className="pt-1.5 pb-1 text-right font-normal">
            Size
          </th>
          <th scope="col" className="pe-3.5 pt-1.5 pb-1 text-right font-normal">
            Time
          </th>
        </tr>
      </thead>
      <tbody>
        {ROWS.map((row) => (
          <tr key={row} data-trade={row} className="group h-[22px]">
            <td className="p-0 ps-3.5 text-left whitespace-nowrap text-up group-data-[direction=down]:text-down">
              <span data-part="arrow" aria-hidden="true" className="me-1.5 text-[10px]" />
              <span data-part="direction" className="sr-only" />
              <span data-part="price" />
            </td>
            <td className="p-0 text-right text-fg" />
            <td className="p-0 pe-3.5 text-right text-mut" />
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** The cumulative depth chart and its summary line, painted by the frame loop. */
function DepthView() {
  return (
    <div className="flex h-full flex-col gap-2 pt-3">
      <p ref={attachDepthSummary} className="m-0 px-3.5 text-[15px] tracking-[-0.02em] text-fg">
        <span data-depth="lead">—</span>
        <span data-depth="rest" className="text-mut" />.
      </p>
      <div className="relative min-h-[200px] flex-1">
        <canvas
          ref={attachDepthCanvas}
          role="img"
          aria-label={`Cumulative depth of the nearest ${DEPTH_LEVELS} Levels each side, bids left and asks right of the mid price`}
          className="absolute inset-0 size-full"
        />
      </div>
    </div>
  )
}

const PANEL =
  'min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px]'

/**
 * The side panel of design D: Order book, Trades and Depth as a tablist. Every panel stays mounted
 * so the frame loop keeps its elements; it paints only the open one.
 */
export function SidePanel() {
  const panel = useUi((s) => s.panel)
  const setPanel = useUi((s) => s.setPanel)
  return (
    <section
      data-book-panel=""
      data-stale="false"
      className={cn(
        'group/side flex min-h-[480px] shrink-0 flex-col overflow-hidden rounded-[10px] border border-hair bg-panel lg:min-h-0',
        SIDE_PLACE,
      )}
    >
      <Tabs
        value={panel}
        onValueChange={(value) => {
          if (isPanel(value)) setPanel(value)
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList aria-label="Market panels" className="flex shrink-0">
          {PANELS.map((id) => (
            <TabsTab
              key={id}
              value={id}
              className="side-tab h-9 flex-1 border-0 bg-transparent text-[14px] font-medium text-mut shadow-[inset_0_-1px_0_var(--hair)] hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 data-[selected]:text-fg"
            >
              {LABELS[id]}
              {id === 'book' && (
                // Shown by the frame loop's `data-stale` (ADR 0007); part of the tab's name.
                <span className="font-number ms-2 hidden rounded-[5px] border border-down px-1.5 align-[1px] text-[10.5px] tracking-[0.07em] text-down uppercase group-data-[stale=true]/side:inline">
                  Stale
                </span>
              )}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value="book" keepMounted className={PANEL}>
          <BookTable />
        </TabsPanel>
        <TabsPanel value="trades" keepMounted className={PANEL}>
          <TradesTable />
        </TabsPanel>
        <TabsPanel value="depth" keepMounted className={cn(PANEL, 'overflow-hidden')}>
          <DepthView />
        </TabsPanel>
      </Tabs>
    </section>
  )
}
