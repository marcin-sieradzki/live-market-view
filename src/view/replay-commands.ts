import type { ReplayCommand } from '../session/protocol.ts'
import { useUi } from './ui-store.ts'

let post: ((command: ReplayCommand) => void) | null = null
let pendingSeek: number | null = null

/** The frame loop hands over how to reach the worker. */
export function connectReplay(poster: (command: ReplayCommand) => void): void {
  post = poster
}

/** Sends the latest seek of a drag, once per Frame; called by the frame loop before each pull. */
export function flushSeek(): void {
  if (pendingSeek === null) return
  post?.({ do: 'seek', playhead: pendingSeek })
  pendingSeek = null
}

/** A transport bar control: tells the Session, and shows the choice at once. */
export function sendReplay(command: ReplayCommand): void {
  const { setReplay } = useUi.getState()
  if (command.do === 'seek') {
    pendingSeek = command.playhead
    setReplay({ replaying: true })
    return
  }
  flushSeek()
  post?.(command)
  if (command.do === 'enter') setReplay({ replaying: true, playing: true })
  else if (command.do === 'live') setReplay({ replaying: false, playing: true })
  else if (command.do === 'play') setReplay({ replaying: true, playing: true })
  else if (command.do === 'pause') setReplay({ replaying: true, playing: false })
  else if (command.do === 'speed') setReplay({ speed: command.speed })
}
