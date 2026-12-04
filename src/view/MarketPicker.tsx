import { Dialog, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { MARKET_NAMES, MARKETS } from '../session/protocol.ts'
import { useUi } from './ui-store.ts'

/**
 * The Market picker (ADR 0018): every Market on offer, one button each; picking one opens its tab
 * and puts it on screen. It loads in its own chunk, with its own cap in `npm run budget`.
 */
export default function MarketPicker() {
  const { openMarket, setPicking } = useUi.getState()
  return (
    <Dialog open onOpenChange={(open) => setPicking(open)}>
      <DialogContent className="fixed inset-0 m-auto flex h-fit max-h-[80vh] w-[min(420px,calc(100vw-24px))] flex-col gap-2 rounded-[14px] border border-hair bg-panel p-3 text-fg shadow-[0_8px_24px_rgb(0_0_0/0.25)]">
        <div className="flex items-center justify-between">
          <DialogTitle className="m-0 text-[15px] font-semibold">Markets</DialogTitle>
          <DialogClose className="h-8 rounded-[8px] border-hair bg-raise px-2.5 text-[13px] text-fg">
            Close
          </DialogClose>
        </div>
        <ul className="m-0 flex list-none flex-col overflow-y-auto p-0">
          {MARKETS.map((market) => (
            <li key={market}>
              <button
                type="button"
                onClick={() => {
                  openMarket(market)
                  setPicking(false)
                }}
                className="flex h-10 w-full items-center gap-3 rounded-[8px] border-0 bg-transparent px-2 text-left text-[13px] text-fg hover:bg-raise"
              >
                <span className="font-number font-semibold">{market}</span>
                <span className="text-mut">{MARKET_NAMES[market]}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
