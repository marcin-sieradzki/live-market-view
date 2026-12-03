import { describe, expect, it } from 'vitest'
import type { MarketEvent } from '../market/market-state.ts'
import { createSession } from './session.ts'

const heartbeat: MarketEvent = { kind: 'heartbeat', seq: 1, receivedAt: 0, counter: 1 }

describe('the Session’s stats in the Frame update', () => {
  it('counts the Feed messages and market events received since the last pull', () => {
    const session = createSession()
    session.countMessage()
    session.receive(heartbeat)
    session.countMessage()
    session.receive(heartbeat)
    session.receive(heartbeat)
    expect(session.takeFrameUpdate()?.stats).toEqual({ messages: 2, events: 3 })
  })

  it('starts counting again from zero after each pull', () => {
    const session = createSession()
    session.countMessage()
    session.takeFrameUpdate()
    expect(session.takeFrameUpdate()).toBeNull()
    session.countMessage()
    expect(session.takeFrameUpdate()?.stats).toEqual({ messages: 1, events: 0 })
  })
})
