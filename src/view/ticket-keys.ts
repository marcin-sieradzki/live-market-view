import { useSyncExternalStore } from 'react'
import { create } from 'zustand'
import type { OrderSide } from '../session/protocol.ts'
import { typing } from './frame-loop.ts'

/**
 * Reaching the ticket (ADR 0017): B and S focus it on Buy or Sell, Esc leaves it, and on a phone
 * (below md) it is a sheet that Buy and Sell above the status bar open. Nothing here places an
 * Order: only Enter in the size field or the ticket's own button does.
 */

/** The ticket's side is UI state (ADR 0016), here so B, S and the phone's buttons can set it. */
export const useTicketSide = create<{ side: OrderSide }>()(() => ({ side: 'buy' }))

export function setTicketSide(side: OrderSide): void {
  useTicketSide.setState({ side })
}

// Tailwind's `max-md`: the ticket is a sheet below 48rem.
const phoneQuery = window.matchMedia('(width < 48rem)')

export function usePhone(): boolean {
  return useSyncExternalStore(
    (changed) => {
      phoneQuery.addEventListener('change', changed)
      return () => phoneQuery.removeEventListener('change', changed)
    },
    () => phoneQuery.matches,
  )
}

let sizeInput: HTMLInputElement | null = null
let sheet: HTMLDialogElement | null = null
let ticket: HTMLElement | null = null
/** Where focus was before B or S, to go back to on Esc. */
let before: HTMLElement | null = null

export function attachSizeInput(element: HTMLInputElement | null): void {
  sizeInput = element
}

/** The ticket's outermost element: the column, or the sheet on a phone. */
export function attachTicket(element: HTMLElement | null): void {
  ticket = element
  sheet = element instanceof HTMLDialogElement ? element : null
}

/** Shows the ticket on one side; with `focusSize`, focus lands in the size field. */
export function openTicket(side: OrderSide, focusSize: boolean): void {
  setTicketSide(side)
  const active = document.activeElement
  if (active instanceof HTMLElement && !ticket?.contains(active)) before = active
  if (sheet && !sheet.open) sheet.showModal()
  if (focusSize) sizeInput?.focus()
}

/** Esc: the sheet closes, or focus goes back to where it was before the ticket. */
export function leaveTicket(): void {
  if (sheet?.open) sheet.close()
  const back = before
  before = null
  if (back?.isConnected && !ticket?.contains(back) && back !== document.body) {
    back.focus()
  } else if (
    document.activeElement instanceof HTMLElement &&
    ticket?.contains(document.activeElement)
  ) {
    document.activeElement.blur()
  }
}

/** B and S anywhere but a text field; Esc inside the ticket. Returns the cleanup. */
export function listenTicketKeys(): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'Escape') {
      if (event.target instanceof Node && ticket?.contains(event.target)) {
        event.preventDefault()
        leaveTicket()
      }
      return
    }
    if (event.repeat || typing(event.target)) return
    const key = event.key.toLowerCase()
    if (key !== 'b' && key !== 's') return
    event.preventDefault()
    openTicket(key === 'b' ? 'buy' : 'sell', true)
  }
  document.addEventListener('keydown', onKey)
  return () => document.removeEventListener('keydown', onKey)
}
