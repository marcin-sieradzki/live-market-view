import { MARKETS } from '../market/market-state.ts'
import {
  createPaperAccount,
  createStats,
  type ClosedTrade,
  type PaperAccount,
  type TradeStats,
} from '../market/paper-account.ts'

/**
 * How the Paper account is kept in the browser (ADR 0017). The version changes only when a field
 * changes meaning; a field added later needs no new version: an older save lacks it and gets it
 * from a fresh account, and fields this release doesn't know are kept as they were saved.
 */
export const SAVED_VERSION = 1

export interface SavedAccount {
  version: typeof SAVED_VERSION
  /** Wall time of the save, for catching up the time the tab was closed. */
  savedAt: number
  account: PaperAccount
}

export function saveAccount(account: PaperAccount, savedAt: number): SavedAccount {
  return { version: SAVED_VERSION, savedAt, account: structuredClone(account) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Fields of the same kind: both arrays, both plain objects, or the same primitive type. */
function sameKind(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b)
  if (isRecord(a) || isRecord(b)) return isRecord(a) && isRecord(b)
  return typeof a === typeof b
}

/** Money, sizes, ticks, ids and times are all whole numbers a double holds exactly. */
const isSafeInteger = (value: unknown): value is number => Number.isSafeInteger(value)

/** A Take-profit or Stop-loss: unset (none, or saved before they existed) or a price in ticks. */
const isPrice = (value: unknown) => value == null || (isSafeInteger(value) && value > 0)

function isPosition(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.side === 'long' || value.side === 'short') &&
    isSafeInteger(value.size) &&
    (value.size as number) > 0 &&
    isSafeInteger(value.cost) &&
    isSafeInteger(value.margin) &&
    isSafeInteger(value.leverage) &&
    (value.leverage as number) >= 1 &&
    isPrice(value.takeProfit) &&
    isPrice(value.stopLoss) &&
    (value.fees === undefined || isSafeInteger(value.fees)) &&
    (value.openedAt === undefined || isSafeInteger(value.openedAt))
  )
}

const REASONS: readonly unknown[] = ['manual', 'take-profit', 'stop-loss', 'liquidation']

function isClosedTrade(value: unknown): value is ClosedTrade {
  return (
    isRecord(value) &&
    REASONS.includes(value.reason) &&
    (MARKETS as readonly unknown[]).includes(value.market) &&
    (value.side === 'long' || value.side === 'short') &&
    ['size', 'entry', 'exit', 'fees', 'pnl', 'at'].every((key) => isSafeInteger(value[key]))
  )
}

/** The Stats as saved, each field it can't read taken from fresh Stats. */
function readStats(saved: Record<string, unknown>): TradeStats {
  const stats = createStats()
  for (const key of Object.keys(stats) as (keyof TradeStats)[]) {
    const value = saved[key]
    if (isSafeInteger(value) || (value === null && stats[key] === null))
      Object.assign(stats, { [key]: value })
  }
  return stats
}

function isOrder(value: unknown, nextId: number): boolean {
  return (
    isRecord(value) &&
    isSafeInteger(value.id) &&
    (value.id as number) > 0 &&
    (value.id as number) < nextId &&
    (MARKETS as readonly string[]).includes(value.market as string) &&
    (value.side === 'buy' || value.side === 'sell') &&
    isSafeInteger(value.size) &&
    (value.size as number) > 0 &&
    isSafeInteger(value.price) &&
    (value.price as number) > 0 &&
    isSafeInteger(value.placedAt) &&
    isSafeInteger(value.reserved) &&
    (value.reserved as number) >= 0
  )
}

/**
 * The account a save holds, or null when it can't be trusted (another version, or a field this
 * release relies on that is missing its kind), and the account starts again at $10,000.
 */
export function restoreAccount(saved: unknown): { account: PaperAccount; savedAt: number } | null {
  if (!isRecord(saved) || saved.version !== SAVED_VERSION || !isRecord(saved.account)) return null
  const stored = saved.account
  const fresh = createPaperAccount() as unknown as Record<string, unknown>
  const account: Record<string, unknown> = { ...stored }
  for (const [key, value] of Object.entries(fresh)) {
    if (!(key in stored)) account[key] = value
    else if (!sameKind(stored[key], value)) return null
  }
  if (!isSafeInteger(account.balance)) return null
  const positions = account.positions as Record<string, unknown>
  for (const [market, position] of Object.entries(positions)) {
    if (!(MARKETS as readonly string[]).includes(market) || !isPosition(position)) return null
  }
  // A closed trade this release can't read is left out of the History rather than losing it all.
  account.history = (account.history as unknown[]).filter(isClosedTrade)
  account.stats = readStats(account.stats as Record<string, unknown>)
  if (!isSafeInteger(account.nextOrderId)) return null
  const nextId = account.nextOrderId as number
  if (!(account.orders as unknown[]).every((order) => isOrder(order, nextId))) return null
  const savedAt = isSafeInteger(saved.savedAt) ? saved.savedAt : 0
  return { account: account as unknown as PaperAccount, savedAt }
}
