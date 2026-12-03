function decimals(value: string): number {
  const dot = value.indexOf('.')
  return dot === -1 ? 0 : value.length - dot - 1
}

function scaled(value: string, places: number): number {
  const [whole = '0', fraction = ''] = value.split('.')
  return Number(whole + fraction.padEnd(places, '0').slice(0, places))
}

/**
 * A converter from decimal strings to whole counts of `increment`, without going through a float
 * (ADR 0011). Make it once per Market and message: the increment's scale is worked out here, not
 * per value (a BTC-USD snapshot holds about 72,000 values).
 */
export function unitsOf(increment: string): (value: string) => number {
  const incrementPlaces = decimals(increment)
  const incrementScaled = scaled(increment, incrementPlaces)
  return (value) => {
    const places = decimals(value)
    if (places <= incrementPlaces)
      return Math.round(scaled(value, incrementPlaces) / incrementScaled)
    return Math.round(scaled(value, places) / (incrementScaled * 10 ** (places - incrementPlaces)))
  }
}

/** A decimal string as a whole count of `increment`; for one value, else use `unitsOf`. */
export function toUnits(value: string, increment: string): number {
  return unitsOf(increment)(value)
}

/** Whole units of `increment` as the decimal string the exchange would send (ADR 0011). */
export function fromUnits(units: number, increment: string): string {
  const places = decimals(increment)
  const digits = String(units * scaled(increment, places)).padStart(places + 1, '0')
  if (places === 0) return digits
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`
}
