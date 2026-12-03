import { parseMessage } from './coinbase.ts'
import { MARKETS, type Increments, type MarketEvent, type MarketId } from './events.ts'

export interface ConnectionHandlers {
  open(): void
  message(text: string): void
  close(): void
}

export interface Connection {
  send(text: string): void
  close(): void
}

/** Opens one connection to the Feed: the real socket, or a fixture played back in time. */
export type Connect = (handlers: ConnectionHandlers) => Connection

export interface FeedOptions {
  connect: Connect
  increments: Record<MarketId, Increments>
  now: () => number
}

/** The Feed's sequence numbers count every channel together (docs/coinbase-feed.md). */
const CHANNELS = ['heartbeats', 'market_trades', 'level2'] as const

export function startFeed(options: FeedOptions, onEvent: (event: MarketEvent) => void): Connection {
  const { increments, now } = options
  for (const market of MARKETS) {
    onEvent({ kind: 'increments', receivedAt: now(), market, increments: increments[market] })
  }
  let connection: Connection | undefined = undefined
  connection = options.connect({
    open() {
      for (const channel of CHANNELS) {
        connection?.send(JSON.stringify({ type: 'subscribe', product_ids: MARKETS, channel }))
      }
      onEvent({ kind: 'connection', receivedAt: now(), state: 'live' })
    },
    message(text) {
      for (const event of parseMessage(text, now(), increments)) onEvent(event)
    },
    close() {
      onEvent({ kind: 'connection', receivedAt: now(), state: 'offline' })
    },
  })
  return connection
}
