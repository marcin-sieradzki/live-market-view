function places(increment: string): number {
  const dot = increment.indexOf('.')
  return dot === -1 ? 0 : increment.length - dot - 1
}

const grouped = new Intl.NumberFormat('en-US')

/** A count of `increment` (ADR 0011) as a decimal with thousands separators, for display only. */
export function formatUnits(units: number, increment: string): string {
  const decimals = places(increment)
  const step = Number(increment.replace('.', ''))
  const digits = String(Math.abs(units * step)).padStart(decimals + 1, '0')
  const whole = grouped.format(Number(digits.slice(0, digits.length - decimals)))
  const fraction = decimals > 0 ? '.' + digits.slice(digits.length - decimals) : ''
  return (units < 0 ? '-' : '') + whole + fraction
}

/** Like `formatUnits`, rounded to at most `shown` decimal places (the Book shows sizes to 4). */
export function formatUnitsTo(units: number, increment: string, shown: number): string {
  const decimals = places(increment)
  if (shown >= decimals) return formatUnits(units, increment)
  const step = Number(increment.replace('.', ''))
  const rounded = Math.round((units * step) / 10 ** (decimals - shown))
  return formatUnits(rounded, shown === 0 ? '1' : '0.' + '1'.padStart(shown, '0'))
}

/** A size to 4 places, never showing a Level or Trade that is there as 0. */
export function formatSize(units: number, increment: string): string {
  const text = formatUnitsTo(units, increment, 4)
  return units > 0 && /^[0.,]+$/.test(text) ? '<0.0001' : text
}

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
