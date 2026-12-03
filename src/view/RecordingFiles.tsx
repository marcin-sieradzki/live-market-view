import { Button } from '@ui-sdk/react/button'
import { FileInput, FileInputTrigger } from '@ui-sdk/react/file-input'
import { useSyncExternalStore } from 'react'
import { RECORDING_FILE_EXTENSION } from '../session/protocol.ts'
import { replayClock } from './replay-clock.ts'
import { exportRecording, loadRecordingFile } from './recording-files.ts'
import { useUi } from './ui-store.ts'

const BUTTON =
  'h-8 rounded-[9px] border border-hair bg-raise px-3 text-[13px] font-medium text-fg hover:bg-fg/10'

const NO_FILES: File[] = []

/**
 * Export saves the Recording as a file; Load replays one (ADR 0005), with the same transport bar.
 * What happened is said through the app's one live region, by the frame loop (ADR 0014).
 */
export function RecordingFiles() {
  const fileError = useUi((s) => s.fileError)
  const file = useSyncExternalStore(replayClock.subscribe, () => replayClock.get()?.file)
  return (
    <>
      <Button aria-label="Export Recording" onClick={exportRecording} className={BUTTON}>
        Export
      </Button>
      <FileInput
        accept={RECORDING_FILE_EXTENSION}
        value={NO_FILES}
        onValueChange={([file]) => {
          if (file) void loadRecordingFile(file)
        }}
        announcement={() => null}
        className="contents"
      >
        <FileInputTrigger aria-label="Load Recording" className={BUTTON}>
          Load
        </FileInputTrigger>
      </FileInput>
      {file && (
        <span className="min-w-0 max-w-[28ch] truncate text-[12px] text-mut" title={file}>
          {file}
        </span>
      )}
      {fileError && <p className="m-0 text-[12px] text-down">{fileError}</p>}
    </>
  )
}
