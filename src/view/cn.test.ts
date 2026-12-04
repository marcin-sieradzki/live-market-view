import { twMerge } from 'tailwind-merge'
import { describe, expect, it } from 'vitest'
import { cn } from './cn.ts'

// Every view source, to find the classes this app writes.
const sources = import.meta.glob(['./*.ts', './*.tsx', '!./*.test.ts', '!./cn.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

/** Every class-shaped word in a string literal of the view's sources. */
function classesInSources(): string[] {
  const found = new Set<string>()
  const literal = /(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/g
  const shaped = /^[a-z!\-[][\w\-[\]/:.%()#,=*&>_'"+]*$/
  for (const source of Object.values(sources)) {
    for (const match of source.matchAll(literal)) {
      for (const word of match[2]!.split(/\s+/)) if (shaped.test(word)) found.add(word)
    }
  }
  return [...found]
}

describe('cn, tailwind-merge sized to this app (ADR 0015)', () => {
  it('finds the classes the view writes', () => {
    const classes = classesInSources()
    expect(classes).toContain('text-mut')
    expect(classes).toContain('data-checked:text-panel')
    expect(classes.length).toBeGreaterThan(500)
  })

  it('joins every pair of the classes this app writes as tailwind-merge’s full config does', () => {
    const classes = classesInSources()
    const differ: string[] = []
    for (const a of classes) {
      for (const b of classes) {
        if (a === b) continue
        const pair = `${a} ${b}`
        if (cn(pair) !== twMerge(pair)) differ.push(`${pair} → ${cn(pair)}, not ${twMerge(pair)}`)
      }
    }
    expect(differ.slice(0, 60)).toEqual([])
  })

  it('lets a caller’s class win over a component’s default', () => {
    expect(cn('px-3 text-mut', 'px-0 text-fg')).toBe('px-0 text-fg')
    expect(cn('p-3', 'pe-12')).toBe('p-3 pe-12')
    expect(cn('text-[12px] text-fg', 'text-mut')).toBe('text-[12px] text-mut')
  })
})
