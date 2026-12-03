/** Runs `run` after `ms` and returns a cancel; `setTimeout` in the app, a fake in tests. */
export type Schedule = (run: () => void, ms: number) => () => void

export const realSchedule: Schedule = (run, ms) => {
  const id = setTimeout(run, ms)
  return () => clearTimeout(id)
}
