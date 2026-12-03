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
