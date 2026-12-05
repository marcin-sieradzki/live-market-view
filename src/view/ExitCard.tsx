import { createPortal } from 'react-dom'
import { closeCard, useExitCard } from './chart-exits.ts'
import { ExitsForm } from './ExitsForm.tsx'

/** How tall the card is at most, to keep it inside the chart. */
const CARD_H = 250

/**
 * The edit card on the chart (ADR 0019): opened by releasing a dragged Take-profit or Stop-loss
 * line, by a click on one, or from a "+ TP" or "+ SL" chip, with the price filled in. Beside its
 * line over the chart; on a phone a sheet from the bottom, a native <dialog> like the ticket's.
 */
export function ExitCard({ phone }: { phone: boolean }) {
  const card = useExitCard((s) => s.card)
  if (!card) return null
  const form = (
    <ExitsForm
      key={card.seq}
      market={card.market}
      card={{ kind: card.kind, exits: card.exits }}
      onDone={closeCard}
    />
  )
  if (phone)
    return (
      <dialog
        ref={(dialog) => {
          if (dialog && !dialog.open) dialog.showModal()
        }}
        data-exit-card=""
        aria-label={`${card.market} Take-profit and Stop-loss`}
        onCancel={closeCard}
        onClick={(event) => {
          // A press on the backdrop lands on the dialog itself.
          if (event.target === event.currentTarget) closeCard()
        }}
        className="mx-0 mt-auto mb-0 w-full max-w-full rounded-t-[14px] border-0 bg-panel p-0 text-fg shadow-[inset_0_1px_0_var(--hair)] backdrop:bg-black/50"
      >
        {form}
      </dialog>
    )
  const plot = document.querySelector<HTMLElement>('[data-chart-plot]')
  if (!plot) return null
  const top = Math.max(8, Math.min(card.y - 40, plot.clientHeight - CARD_H))
  return createPortal(
    <div
      role="dialog"
      data-exit-card=""
      aria-label={`${card.market} Take-profit and Stop-loss`}
      style={{ top }}
      className="absolute right-[92px] w-[236px] rounded-[10px] border border-hair bg-panel shadow-[0_8px_24px_rgb(0_0_0/0.25)]"
    >
      {form}
    </div>,
    plot,
  )
}
