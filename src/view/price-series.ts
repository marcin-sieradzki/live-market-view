/** The points of one Market's last-price line the view has been sent, in a fixed-size ring. */
export interface PriceSeries {
  times: Float64Array
  prices: Float64Array
  count: number
  total: number
}

const KEPT = 8192

export function createPriceSeries(): PriceSeries {
  return { times: new Float64Array(KEPT), prices: new Float64Array(KEPT), count: 0, total: 0 }
}

export function pushPoint(series: PriceSeries, time: number, price: number): void {
  const at = series.total % KEPT
  series.times[at] = time
  series.prices[at] = price
  series.total += 1
  series.count = Math.min(series.count + 1, KEPT)
}

/** The i-th kept point, oldest first. */
export function pointAt(series: PriceSeries, i: number): number {
  return (series.total - series.count + i) % KEPT
}
