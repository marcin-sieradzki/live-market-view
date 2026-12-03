/** One price on one side of the Book, in ticks, with the size resting there in size units. */
export interface Level {
  price: number
  size: number
}

/**
 * One side of the Book (ADR 0011): a map from price to size, and the prices kept sorted with the
 * best one last, so the busy end near the touch is the cheap end to insert into and remove from.
 */
export interface BookSide {
  /** 1 for bids (best is highest), -1 for asks (best is lowest). */
  readonly sign: 1 | -1
  sizes: Map<number, number>
  /** Sorted so that `sign * price` rises: worst first, best last. */
  prices: number[]
}

export interface Book {
  bids: BookSide
  asks: BookSide
  /** Sequence number of the last Book event applied, for the Gap check (ADR 0007). */
  seq: number
  /** May be wrong after a Gap or a lost connection, until the next snapshot (ADR 0007). */
  stale: boolean
}

function createSide(sign: 1 | -1): BookSide {
  return { sign, sizes: new Map(), prices: [] }
}

export function createBook(): Book {
  return { bids: createSide(1), asks: createSide(-1), seq: -1, stale: false }
}

/** Replaces a side with a snapshot's flat `[price, size, …]`, sorting once. */
export function replaceSide(side: BookSide, pairs: number[]): void {
  const sizes = new Map<number, number>()
  const prices: number[] = []
  for (let i = 0; i < pairs.length; i += 2) {
    const price = pairs[i]!
    const size = pairs[i + 1]!
    if (size <= 0) continue
    if (!sizes.has(price)) prices.push(price)
    sizes.set(price, size)
  }
  const { sign } = side
  prices.sort((a, b) => sign * (a - b))
  side.sizes = sizes
  side.prices = prices
}

/** The index of the first price ranked at or above `price` (ranked by `sign * price`). */
function rank(side: BookSide, price: number): number {
  const { prices, sign } = side
  const key = sign * price
  let low = 0
  let high = prices.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (sign * prices[mid]! < key) low = mid + 1
    else high = mid
  }
  return low
}

/** Applies an update's flat `[price, size, …]`; size 0 removes the Level. */
export function updateSide(side: BookSide, pairs: number[]): void {
  const { sizes, prices } = side
  for (let i = 0; i < pairs.length; i += 2) {
    const price = pairs[i]!
    const size = pairs[i + 1]!
    if (size <= 0) {
      if (!sizes.delete(price)) continue
      prices.splice(rank(side, price), 1)
    } else {
      if (!sizes.has(price)) prices.splice(rank(side, price), 0, price)
      sizes.set(price, size)
    }
  }
}

/** The best `n` Levels of a side, best first. */
export function topLevels(side: BookSide, n: number): Level[] {
  const { prices, sizes } = side
  const out: Level[] = []
  for (let i = prices.length - 1; i >= 0 && out.length < n; i -= 1) {
    const price = prices[i]!
    out.push({ price, size: sizes.get(price)! })
  }
  return out
}

function best(side: BookSide): Level | null {
  const price = side.prices.at(-1)
  return price === undefined ? null : { price, size: side.sizes.get(price)! }
}

export function bestBid(book: Book): Level | null {
  return best(book.bids)
}

export function bestAsk(book: Book): Level | null {
  return best(book.asks)
}

/**
 * The nearest `n` Levels of a side as flat `[price, cumulative size, …]`, nearest the Spread
 * first: what the depth chart draws.
 */
export function cumulativeLevels(side: BookSide, n: number): number[] {
  const { prices, sizes } = side
  const out: number[] = []
  let total = 0
  for (let i = prices.length - 1; i >= 0 && out.length < n * 2; i -= 1) {
    const price = prices[i]!
    total += sizes.get(price)!
    out.push(price, total)
  }
  return out
}
