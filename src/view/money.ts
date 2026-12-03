import { formatUnits } from './format.ts'

const MONEY_PER_CENT = 10_000

/** Money in millionths of a dollar as dollars and cents; `signed` puts + before a gain. */
export function formatMoney(money: number, signed = false): string {
  const cents = Math.round(Math.abs(money) / MONEY_PER_CENT)
  const text = '$' + formatUnits(cents, '0.01')
  if (cents === 0) return text
  if (money < 0) return '-' + text
  return signed ? '+' + text : text
}

const TYPED_USD = /^\d{1,9}(\.\d{0,6})?$/

/** A typed amount of dollars ("1,000.50") as millionths of a dollar, never through a float. */
export function parseMoney(text: string): number | null {
  const plain = text.trim().replace(/[$,\s]/g, '')
  if (!TYPED_USD.test(plain)) return null
  const [whole = '0', fraction = ''] = plain.split('.')
  return Number(whole + fraction.padEnd(6, '0'))
}

const TYPED_PRICE = /^\d{1,12}(\.\d{0,12})?$/

/**
 * A typed price ("101,250.50") as ticks of `increment` (ADR 0011), never through a float; null
 * when it is not a positive price on a tick.
 */
export function parsePrice(text: string, increment: string): number | null {
  const plain = text.trim().replace(/[$,\s]/g, '')
  if (!TYPED_PRICE.test(plain)) return null
  const [whole = '0', fraction = ''] = plain.split('.')
  const dot = increment.indexOf('.')
  const places = dot === -1 ? 0 : increment.length - dot - 1
  const extra = fraction.replace(/0+$/, '')
  if (extra.length > places) return null
  const scaled = BigInt(whole + extra.padEnd(places, '0'))
  const step = BigInt(increment.replace('.', ''))
  if (step <= 0n || scaled % step !== 0n) return null
  const ticks = scaled / step
  if (ticks === 0n) return null
  return ticks > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(ticks)
}
