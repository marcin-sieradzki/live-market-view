function decimals(value: string): number {
  const dot = value.indexOf('.')
  return dot === -1 ? 0 : value.length - dot - 1
}

function scaled(value: string, places: number): number {
  const [whole = '0', fraction = ''] = value.split('.')
  return Number(whole + fraction.padEnd(places, '0').slice(0, places))
}

/** A decimal string as a whole count of `increment`, without going through a float (ADR 0011). */
export function toUnits(value: string, increment: string): number {
  const places = Math.max(decimals(value), decimals(increment))
  return Math.round(scaled(value, places) / scaled(increment, places))
}

/** Whole units of `increment` as the decimal string the exchange would send (ADR 0011). */
export function fromUnits(units: number, increment: string): string {
  const places = decimals(increment)
  const digits = String(units * scaled(increment, places)).padStart(places + 1, '0')
  if (places === 0) return digits
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`
}
