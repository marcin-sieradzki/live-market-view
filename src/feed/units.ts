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
