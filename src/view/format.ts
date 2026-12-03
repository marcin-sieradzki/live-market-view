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
