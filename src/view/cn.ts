import { createTailwindMerge, type ClassNameValue } from 'tailwind-merge'

// tailwind-merge with only the class groups this app writes (ADR 0015): its full default config is
// about 7 KB gzipped of the first load. `cn.test.ts` checks that every pair of classes in the
// view's sources joins exactly as the full config joins it, so a class group missing here fails
// there, not on screen.
const any = () => true
const number = (value: string) => /^\d/.test(value)
const SIDES = ['', 'x', 'y', 's', 'e', 't', 'r', 'b', 'l'] as const
/** `p`, `px` … `pl` (or `m`…) each as their own group, the way Tailwind's spacing conflicts. */
const spacing = (prefix: string) =>
  Object.fromEntries(SIDES.map((side) => [prefix + side, [{ [prefix + side]: [any] }]]))
const sided = (prefix: string) => SIDES.slice(1).map((side) => prefix + side)

const twMerge = createTailwindMerge(() => ({
  cacheSize: 500,
  theme: {},
  classGroups: {
    display: ['block', 'inline-block', 'inline-flex', 'flex', 'grid', 'hidden', 'contents'],
    position: ['static', 'fixed', 'absolute', 'relative', 'sticky'],
    sr: ['sr-only'],
    inset: [{ inset: [any] }],
    start: [{ start: [any] }],
    end: [{ end: [any] }],
    top: [{ top: [any] }],
    right: [{ right: [any] }],
    bottom: [{ bottom: [any] }],
    left: [{ left: [any] }],
    z: [{ z: [any] }],
    basis: [{ basis: [any] }],
    'flex-direction': [{ flex: ['row', 'row-reverse', 'col', 'col-reverse'] }],
    flex: [{ flex: [number, 'auto', 'initial', 'none'] }],
    shrink: [{ shrink: ['', number] }],
    'grid-cols': [{ 'grid-cols': [any] }],
    'col-start': [{ 'col-start': [any] }],
    'row-start': [{ 'row-start': [any] }],
    order: [{ order: [any] }],
    gap: [{ gap: [any] }],
    'gap-x': [{ 'gap-x': [any] }],
    'gap-y': [{ 'gap-y': [any] }],
    'justify-content': [{ justify: ['start', 'end', 'center', 'between', 'around', 'evenly'] }],
    'align-items': [{ items: ['start', 'end', 'center', 'baseline', 'stretch'] }],
    'place-items': [{ 'place-items': [any] }],
    ...spacing('p'),
    ...spacing('m'),
    size: [{ size: [any] }],
    w: [{ w: [any] }],
    'min-w': [{ 'min-w': [any] }],
    'max-w': [{ 'max-w': [any] }],
    h: [{ h: [any] }],
    'max-h': [{ 'max-h': [any] }],
    'min-h': [{ 'min-h': [any] }],
    'font-size': [{ text: ['xs', 'sm', 'base', 'lg', 'xl', (v: string) => /^\[\d/.test(v)] }],
    'font-weight': [{ font: ['normal', 'medium', 'semibold', 'bold'] }],
    'font-family': [{ font: [any] }],
    tracking: [{ tracking: [any] }],
    leading: [{ leading: [any] }],
    'text-alignment': [{ text: ['left', 'center', 'right', 'start', 'end', 'justify'] }],
    'text-color': [{ text: [any] }],
    truncate: ['truncate'],
    whitespace: [{ whitespace: [any] }],
    overflow: [{ overflow: ['auto', 'hidden', 'clip', 'visible', 'scroll'] }],
    'overflow-x': [{ 'overflow-x': [any] }],
    'overflow-y': [{ 'overflow-y': [any] }],
    'bg-image': [{ bg: ['none', (v: string) => v.startsWith('linear-')] }],
    'bg-color': [{ bg: [any] }],
    rounded: [{ rounded: [any] }],
    'rounded-t': [{ 'rounded-t': [any] }],
    'rounded-b': [{ 'rounded-b': [any] }],
    'border-collapse': [{ border: ['collapse', 'separate'] }],
    'border-w': [{ border: ['', number] }],
    'border-w-b': [{ 'border-b': ['', number] }],
    'border-color': [{ border: [any] }],
    'outline-offset': [{ 'outline-offset': [any] }],
    shadow: [{ shadow: [any] }],
    fill: [{ fill: [any] }],
    stroke: [{ stroke: ['current', 'none'] }],
    'stroke-w': [{ stroke: [any] }],
  },
  conflictingClassGroups: {
    sr: [
      'position',
      'size',
      'w',
      'h',
      ...SIDES.map((s) => 'p' + s),
      ...SIDES.map((s) => 'm' + s),
      'overflow',
      'overflow-x',
      'overflow-y',
      'whitespace',
    ],
    inset: ['start', 'end', 'top', 'right', 'bottom', 'left'],
    flex: ['basis', 'shrink'],
    gap: ['gap-x', 'gap-y'],
    'place-items': ['align-items'],
    p: sided('p'),
    px: ['ps', 'pe', 'pr', 'pl'],
    py: ['pt', 'pb'],
    m: sided('m'),
    mx: ['ms', 'me', 'mr', 'ml'],
    my: ['mt', 'mb'],
    size: ['w', 'h'],
    'font-size': ['leading'],
    truncate: ['overflow', 'overflow-x', 'overflow-y', 'whitespace'],
    overflow: ['overflow-x', 'overflow-y'],
    rounded: ['rounded-t', 'rounded-b'],
    'border-w': ['border-w-b'],
  },
  conflictingClassGroupModifiers: { 'font-size': ['leading'] },
  orderSensitiveModifiers: [],
}))

/** Joins class lists so a caller's classes win over a component's defaults (ADR 0015). */
export function cn(...classes: ClassNameValue[]): string {
  return twMerge(classes)
}
