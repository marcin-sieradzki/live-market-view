import {
  applyEvent,
  createMarketState,
  type MarketEvent,
  type MarketId,
  type MarketState,
} from '../market/market-state.ts'
import type {
  AccountEvent,
  Exits,
  ExitsResult,
  LimitOrder,
  MarketOrder,
  OrderResult,
  Ticket,
  TicketEstimate,
} from '../market/paper-account.ts'
import {
  createFrameUpdater,
  type AccountView,
  type FrameUpdate,
  type News,
  type SessionClock,
  type Wanted,
} from './frame-update.ts'
import {
  createRecording,
  marketsAt,
  playTo,
  record,
  recordingSpan,
  replayFrom,
  replayInWindow,
  type Recording,
  type Replay,
} from './recording.ts'
import { encodeRecording, type SavedRecording } from './recording-file.ts'

/** Trades kept for the account while it loads: minutes of a busy Market, then the rest are left out. */
const MAX_WAITING = 50_000

export const REPLAY_SPEEDS = [1, 5, 20] as const
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number]

/** Why the ticket is off during Replay (ADR 0017). */
export const REPLAY_REFUSAL = 'Trading is off during Replay: go Back to live to trade.'

/** What the transport bar asks of the Session. */
export type ReplayCommand =
  | { do: 'enter' }
  | { do: 'play' }
  | { do: 'pause' }
  | { do: 'speed'; speed: ReplaySpeed }
  | { do: 'seek'; playhead: number }
  | { do: 'step'; by: number }
  | { do: 'live' }

/** What the ticket and the Positions tab ask of the Paper account (ADR 0017). */
export type PaperCommand =
  | ({ do: 'order' } & MarketOrder)
  | ({ do: 'limit' } & LimitOrder)
  | { do: 'cancel'; id: number }
  | { do: 'close'; market: MarketId }
  /** Sets or clears a Position's Take-profit and Stop-loss. */
  | ({ do: 'exits' } & Exits)

/** What the Paper account answers a command with: an Order's Fill, or exits set. */
export type PaperResult = OrderResult | ExitsResult

/**
 * The Paper account and what it answers, loaded in the worker's own trading chunk (ADR 0017) and
 * handed to the Session when it arrives; until then the Frame update carries no account.
 */
export interface PaperDesk {
  trade(command: Exclude<PaperCommand, { do: 'exits' }>, live: MarketState): OrderResult
  /** Sets or clears a Position's Take-profit and Stop-loss. */
  exits(exits: Exits, live: MarketState): ExitsResult
  /** Back to $10,000 with nothing open, and nothing of the old account kept. */
  reset(): void
  value(live: MarketState): AccountView
  /** What the ticket's typed Order would get on the live Book now. */
  estimate(ticket: Ticket, live: MarketState): TicketEstimate
  /**
   * A live market event, after market state took it: Trades fill resting limit Orders and Book
   * changes liquidate here (ADR 0017).
   */
  apply(event: MarketEvent, live: MarketState): AccountEvent[]
  /** What catch-up and `apply` did since the last call, oldest first; each event given once. */
  news(): News[]
}

export interface SessionOptions {
  /** The clock receive times are stamped with; Replay is paced by it (ADR 0013). */
  now?: () => number
}

/**
 * Live events are recorded and applied to the live market state; Replay feeds the Recording
 * through a second market state with the same code (ADR 0005). The Frame update comes from
 * whichever is shown, and says which in its clock; live keeps running underneath.
 */
export function createSession({ now = Date.now }: SessionOptions = {}) {
  const live = createMarketState()
  // Trades on the live Feed only: Replay never feeds it (ADR 0017).
  let paper: PaperDesk | null = null
  /**
   * Trades that arrived while the account's chunk loaded and caught up, for it to apply in order
   * once it attaches: one through a Take-profit, Stop-loss or resting price is not lost. Null
   * when nothing is loading.
   */
  let waiting: MarketEvent[] | null = null
  /** What the ticket has typed, estimated on every pull; null when the ticket wants none. */
  let ticket: Ticket | null = null
  /** The estimate last sent, as JSON: small, flat, and compared once a Frame. */
  let sentEstimate: string | null = null
  const recording = createRecording()
  const received = { messages: 0, events: 0 }
  let updater = createFrameUpdater()
  let replay: Replay | null = null
  let playing = true
  let speed: ReplaySpeed = 5
  /** Wall time the Playhead was last moved to, so a pause or a hidden tab adds nothing. */
  let movedAt = 0
  let reset = false
  let sentClock: SessionClock | null = null
  /** The Paper account as last valued, for the Held Markets. */
  let valued: AccountView | undefined
  /** A Recording loaded from a file, replayed instead of this Session's own until Back to live. */
  let file: (SavedRecording & { name: string }) | null = null

  /** The Recording Replay plays, and the state whose Candles it starts from. */
  const source = (): { recording: Recording; history: typeof live } =>
    file ?? { recording, history: live }

  const show = (next: Replay | null) => {
    replay = next
    updater = createFrameUpdater()
    reset = true
  }

  const seek = (playhead: number) => {
    const { recording, history } = source()
    const span = recordingSpan(recording)
    if (!span) return
    show(replayFrom(recording, history, Math.min(Math.max(playhead, span.start), span.end)))
    movedAt = now()
  }

  const advance = () => {
    if (!replay) return
    const { recording } = source()
    const span = recordingSpan(recording)
    if (!span) return
    const t = now()
    // The Frame that reaches now shows the Recording's end; the next one is live. A loaded file
    // has no now to reach: it stops at its end.
    if (playing && replay.playhead >= span.end && !file) return show(null)
    const moved = playing ? replay.playhead + (t - movedAt) * speed : replay.playhead
    const playhead = Math.min(moved, span.end)
    movedAt = t
    if (file && playing && playhead >= span.end) playing = false
    // Paused at the start long enough, the window rolls past the Playhead.
    if (playhead < span.start || !replayInWindow(replay, recording)) return seek(playhead)
    playTo(replay, recording, playhead)
  }

  const clock = (): SessionClock | null => {
    const span = recordingSpan(source().recording)
    if (!span) return null
    if (!replay) return { source: 'live', playing: true, speed, ...span, playhead: span.end }
    return {
      source: 'replay',
      ...(file ? { file: file.name, recorded: file.markets } : {}),
      playing,
      speed,
      ...span,
      playhead: replay.playhead,
      markets: marketsAt(replay.state),
    }
  }

  return {
    receive(event: MarketEvent): void {
      received.events += 1
      record(recording, event, live)
      applyEvent(live, event)
      if (paper) paper.apply(event, live)
      else if (waiting && event.kind === 'trade' && waiting.length < MAX_WAITING)
        waiting.push(event)
    },
    /** Called once per Feed message, before its events arrive through `receive`. */
    countMessage(): void {
      received.messages += 1
    },
    command(command: ReplayCommand): void {
      switch (command.do) {
        case 'enter':
          playing = true
          seek(-Infinity)
          break
        case 'play':
          playing = true
          movedAt = now()
          if (!replay) seek(-Infinity)
          break
        case 'pause':
          advance()
          playing = false
          if (!replay) seek(Infinity)
          break
        case 'speed':
          advance()
          speed = command.speed
          break
        case 'seek':
          seek(command.playhead)
          break
        case 'step':
          if (replay) seek(replay.playhead + command.by)
          break
        case 'live':
          file = null
          if (replay) show(null)
          break
      }
    },
    /**
     * The account's chunk started loading: Trades from now on wait for it. Called before the
     * desk reads the time it catches up to, so no Trade falls between the Candles and live.
     */
    paperLoading(): void {
      if (!paper) waiting ??= []
    },
    /**
     * The Paper account, once its chunk has loaded and caught up: the Trades that came while it
     * did are applied first, in order, against the live Book as it is now.
     */
    attachPaper(desk: PaperDesk): void {
      paper = desk
      for (const event of waiting ?? []) desk.apply(event, live)
      waiting = null
    },
    /** An Order or a close, filled against the live Book whatever the view shows. */
    trade(command: PaperCommand): PaperResult {
      if (!paper) return { filled: false, reason: 'The Paper account is still loading.' }
      // Replay shows the past, so a new Order would be placed blind; Positions stay live.
      if (replay && (command.do === 'order' || command.do === 'limit'))
        return { filled: false, reason: REPLAY_REFUSAL }
      return command.do === 'exits' ? paper.exits(command, live) : paper.trade(command, live)
    },
    /**
     * The Held Markets (ADR 0018): those where the Paper account, as last valued, has a Position
     * or a resting Order. They stream with their tab closed.
     */
    held(): MarketId[] {
      const markets = [...(valued?.positions ?? []), ...(valued?.orders ?? [])].map((p) => p.market)
      return [...new Set(markets)]
    },
    /** The ticket's inputs, estimated against the live Book in each Frame update (ADR 0017). */
    setTicket(next: Ticket | null): void {
      ticket = next
    },
    /** Reset to $10,000 (ADR 0017). */
    resetPaper(): void {
      paper?.reset()
    },
    /** The Recording's window as a file (ADR 0005), with the Candles from before it. */
    exportRecording(): Promise<Uint8Array> {
      return encodeRecording(recording, live)
    },
    /** Replays a Recording loaded from a file, from its start, until Back to live (ADR 0008). */
    load(saved: SavedRecording, name: string): void {
      file = { ...saved, name }
      playing = true
      seek(-Infinity)
    },
    /** What changed since the last pull, for the tab and Market the view shows. */
    takeFrameUpdate(wanted?: Wanted): FrameUpdate | null {
      advance()
      valued = paper?.value(live)
      let update = updater.take(replay ? replay.state : live, received, wanted, valued)
      received.messages = 0
      received.events = 0
      // The tabs and the picker show live figures whatever the view shows (ADR 0018).
      const { tickers, streamed } = updater.live(live, now())
      if (tickers || streamed) {
        update ??= { markets: {} }
        if (tickers) update.tickers = tickers
        if (streamed) update.streamed = streamed
      }
      const estimate = paper && ticket ? paper.estimate(ticket, live) : null
      const estimateJson = estimate && JSON.stringify(estimate)
      if (estimateJson !== sentEstimate) {
        update ??= { markets: {} }
        update.estimate = estimate
        sentEstimate = estimateJson
      }
      const news = paper?.news()
      if (news?.length) {
        update ??= { markets: {} }
        update.news = news
      }
      const next = clock()
      if (next && !sameClock(next, sentClock)) {
        update ??= { markets: {} }
        update.clock = next
        sentClock = next
      }
      if (reset) {
        update ??= { markets: {} }
        update.reset = true
        reset = false
      }
      return update
    },
  }
}

function sameClock(a: SessionClock, b: SessionClock | null): boolean {
  return (
    b !== null &&
    a.source === b.source &&
    a.file === b.file &&
    a.playing === b.playing &&
    a.speed === b.speed &&
    a.start === b.start &&
    a.end === b.end &&
    a.playhead === b.playhead &&
    String(a.markets) === String(b.markets) &&
    a.recorded === b.recorded
  )
}

export type Session = ReturnType<typeof createSession>
