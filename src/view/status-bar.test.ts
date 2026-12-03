import { describe, expect, it } from 'vitest'
import { modeText } from './status-bar.ts'

describe('the status bar mode label', () => {
  it('names live, Replay and paused', () => {
    expect(modeText('live', 1, null)).toBe('LIVE')
    expect(modeText('replay', 5, null)).toBe('REPLAY 5x')
    expect(modeText('paused', 5, null)).toBe('PAUSED')
  })

  it('never calls a Stress mode run LIVE, since it plays a Recording', () => {
    expect(modeText('live', 1, 50)).toBe('STRESS x50')
  })
})
