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
