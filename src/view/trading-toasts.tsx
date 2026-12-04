import { Button } from '@ui-sdk/react/button'
import { useSyncExternalStore } from 'react'
import type { Told } from './trading-news.ts'
import { useUi } from './ui-store.ts'

/** How long a toast stays; what it said is also announced and kept in the account's panels. */
const TOAST_MS = 8000
const MAX_TOASTS = 4

interface Toast extends Told {
  id: number
}

// What the Paper account did, as toasts (ADR 0017): UI state outside React, read by the stack
// below through useSyncExternalStore. Nothing here changes every Frame.
let toasts: readonly Toast[] = []
/** Counts changes to the account the ticket did not make itself: a close, a cancel, a Fill. */
let moved = 0
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function dismissToast(id: number): void {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

/** Shows a toast, newest on top. It is not a live region: `said` goes through ADR 0014's one. */
export function showToast(told: Told): void {
  const id = nextId++
  toasts = [{ ...told, id }, ...toasts].slice(0, MAX_TOASTS)
  emit()
  setTimeout(() => dismissToast(id), TOAST_MS)
}

/**
 * The account changed in a way the ticket's last result line may no longer describe (its Order
 * was cancelled or filled, its Position closed, the account reset).
 */
export function accountMoved(): void {
  moved += 1
  emit()
}

/** How many times the account moved so far. */
export const movedCount = () => moved

/** Changes whenever `accountMoved` is called, for a result line to drop itself. */
export function useAccountMoved(): number {
  return useSyncExternalStore(subscribe, movedCount)
}

const DOT = { up: 'bg-up', down: 'bg-down', warn: 'bg-warn' } as const

/** The toasts, above the status bar at the right; not a live region (ADR 0014). */
export function Toasts() {
  const shown = useSyncExternalStore(subscribe, () => toasts)
  const onScreen = useUi((s) => s.market)
  if (shown.length === 0) return null
  return (
    <ol
      aria-label="Paper account notifications"
      className="fixed right-3 bottom-[88px] z-40 m-0 flex w-[min(360px,calc(100vw-24px))] list-none flex-col items-stretch gap-1.5 p-0 lg:bottom-10"
    >
      {shown.map((toast) => (
        <li
          key={toast.id}
          className="flex items-start gap-2.5 rounded-[12px] border border-hair bg-raise py-2 ps-3 pe-2 text-[13px] text-fg shadow-[0_8px_24px_rgb(0_0_0/0.25)]"
        >
          <span
            aria-hidden="true"
            className={`mt-[5px] size-2 shrink-0 rounded-full ${DOT[toast.tone]}`}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-semibold">{toast.title}</span>
            <span className="font-number text-[12px] text-mut">{toast.body}</span>
          </div>
          {toast.market && toast.market !== onScreen && (
            <Button
              type="button"
              aria-label={`Show ${toast.market}`}
              onClick={() => {
                useUi.getState().openMarket(toast.market!)
                dismissToast(toast.id)
              }}
              className="h-6 shrink-0 rounded-[7px] border-0 bg-transparent px-1.5 text-[12px] font-medium text-fg hover:bg-panel"
            >
              Show
            </Button>
          )}
          <Button
            type="button"
            aria-label={`Dismiss: ${toast.title}`}
            onClick={() => dismissToast(toast.id)}
            className="size-6 shrink-0 rounded-[7px] border-0 bg-transparent p-0 text-mut hover:text-fg"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 12 12"
              className="mx-auto size-3 stroke-current stroke-[1.6]"
            >
              <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
            </svg>
          </Button>
        </li>
      ))}
    </ol>
  )
}
