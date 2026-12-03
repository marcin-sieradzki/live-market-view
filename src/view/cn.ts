import { twMerge, type ClassNameValue } from 'tailwind-merge'

/** Joins class lists so a caller's classes win over a component's defaults (ADR 0015). */
export function cn(...classes: ClassNameValue[]): string {
  return twMerge(classes)
}
