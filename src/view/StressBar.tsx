import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control'
import { useEffect } from 'react'
import { STRESS_LOADS, type StressSettings } from '../session/protocol.ts'
import { showStressLoad } from './status-bar.ts'
import { useUi } from './ui-store.ts'

type Switch = Exclude<keyof StressSettings, 'load'>

/** Each switch: its "before" and "after" (ADR 0008), the after being how the app always runs. */
const SWITCHES: {
  key: Switch
  label: string
  options: readonly [{ value: string; label: string }, { value: string; label: string }]
}[] = [
  {
    key: 'paint',
    label: 'Paint',
    options: [
      { value: 'message', label: 'Per message' },
      { value: 'frame', label: 'Per Frame' },
    ],
  },
  {
    key: 'chart',
    label: 'Chart',
    options: [
      { value: 'whole', label: 'Whole' },
      { value: 'layers', label: 'Two layers' },
    ],
  },
  {
    key: 'book',
    label: 'Book',
    options: [
      { value: 'every', label: 'Every cell' },
      { value: 'changed', label: 'Changed cells' },
    ],
  },
  {
    key: 'parse',
    label: 'Parse',
    options: [
      { value: 'main', label: 'Main thread' },
      { value: 'worker', label: 'Worker' },
    ],
  },
]

const CONTROL = 'rounded-[9px] border-hair bg-raise'
const INDICATOR = 'rounded-[7px] border-0 bg-fg'
const ITEM =
  'h-7 px-2.5 text-[12.5px] font-medium whitespace-nowrap text-mut data-checked:text-panel'

function Label({ children, id }: { children: string; id: string }) {
  return (
    <span id={id} className="text-[10.5px] tracking-[0.07em] text-mut uppercase">
      {children}
    </span>
  )
}

/**
 * Stress mode's controls (`?stress=1`, ADR 0008): the load, x1, x10 or x50 the Recording's message
 * rate, and four switches, each between the "before" and the "after" of one change the README
 * measures. Each changes only its own thing; the frame loop and the worker read them.
 */
export default function StressBar() {
  const stress = useUi((s) => s.stress)
  const setStress = useUi((s) => s.setStress)
  const load = stress?.load ?? null
  useEffect(() => {
    showStressLoad(load)
    return () => showStressLoad(null)
  }, [load])
  if (!stress) return null
  return (
    <section
      aria-label="Stress mode"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[12px] bg-panel px-2.5 py-1.5 text-fg shadow-[0_0_0_1px_var(--hair)]"
    >
      <span className="font-figure text-[13px] font-semibold">Stress</span>
      <span className="inline-flex items-center gap-2">
        <Label id="stress-load">Load</Label>
        <SegmentedControl
          aria-labelledby="stress-load"
          value={String(stress.load)}
          onValueChange={(value) => {
            const load = STRESS_LOADS.find((l) => String(l) === value)
            if (load) setStress({ load })
          }}
          className={CONTROL}
        >
          <SegmentedControlIndicator className={INDICATOR} />
          {STRESS_LOADS.map((load) => (
            <SegmentedControlItem key={load} value={String(load)} className={`font-number ${ITEM}`}>
              x{load}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </span>
      {SWITCHES.map(({ key, label, options }) => (
        <span key={key} className="inline-flex items-center gap-2">
          <Label id={`stress-${key}`}>{label}</Label>
          <SegmentedControl
            aria-labelledby={`stress-${key}`}
            value={stress[key]}
            onValueChange={(value) => {
              const option = options.find((o) => o.value === value)
              if (option) setStress({ [key]: option.value } as Partial<StressSettings>)
            }}
            className={CONTROL}
          >
            <SegmentedControlIndicator className={INDICATOR} />
            {options.map((option) => (
              <SegmentedControlItem key={option.value} value={option.value} className={ITEM}>
                {option.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </span>
      ))}
    </section>
  )
}
