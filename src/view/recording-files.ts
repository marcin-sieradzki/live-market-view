import { RECORDING_FILE_EXTENSION, type ToWorker } from '../session/protocol.ts'

type Post = (message: ToWorker, transfer?: Transferable[]) => void

let post: Post | null = null

/** The frame loop hands over how to reach the worker. */
export function connectRecordingFiles(poster: Post): void {
  post = poster
}

/** Asks the worker for the Recording (ADR 0005); the frame loop saves what comes back. */
export function exportRecording(): void {
  post?.({ type: 'export' })
}

/** Sends a chosen Recording file to the worker, which switches the view to Replay of it. */
export async function loadRecordingFile(file: File): Promise<void> {
  const bytes = await file.arrayBuffer()
  post?.({ type: 'load', name: file.name, bytes }, [bytes])
}

/** A name for an exported file: when it was saved, to the second, in UTC. */
export function recordingFileName(at: Date): string {
  const stamp = at.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  return `recording-${stamp}${RECORDING_FILE_EXTENSION}`
}

/** Hands the worker's exported bytes to the browser as a download. */
export function saveRecording(bytes: ArrayBuffer): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
  const link = document.createElement('a')
  link.href = url
  link.download = recordingFileName(new Date())
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
