/**
 * Pure parsers for computed CSS values.
 *
 * Split out from `capture.ts` so they can be unit-tested without a browser —
 * jsdom has no layout engine, so anything touching `getBoundingClientRect` is
 * untestable, but string parsing is where the bugs actually hide.
 */

import type { LinearGradient, Shadow } from './types'

/** Splits on commas that are not nested inside parentheses or quotes. */
export function splitTopLevel(value: string, separator = ','): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let current = ''

  for (const char of value) {
    if (quote) {
      if (char === quote) quote = null
      current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    if (char === '(') depth++
    if (char === ')') depth--
    if (char === separator && depth === 0) {
      parts.push(current.trim())
      current = ''
      continue
    }
    current += char
  }

  if (current.trim() !== '') parts.push(current.trim())
  return parts
}

/** `'"Satoshi", system-ui, sans-serif'` → family + fallback list. */
export function parseFontFamily(value: string): { family: string; fallback: string[] } {
  const families = splitTopLevel(value)
    .map((part) => part.replace(/^["']|["']$/g, '').trim())
    .filter((part) => part !== '')

  if (families.length === 0) return { family: 'sans-serif', fallback: [] }
  return { family: families[0]!, fallback: families.slice(1) }
}

export function parseFontWeight(value: string): number {
  if (value === 'normal') return 400
  if (value === 'bold') return 700
  const parsed = parseInt(value, 10)
  return Number.isNaN(parsed) ? 400 : parsed
}

export function parseLength(value: string | null | undefined): number {
  const parsed = parseFloat(value ?? '')
  return Number.isNaN(parsed) ? 0 : parsed
}

/**
 * True for values that paint nothing. Computed style reports an unset
 * background as `rgba(0, 0, 0, 0)` rather than `transparent`.
 */
export function isTransparent(color: string | null | undefined): boolean {
  if (!color) return true
  const trimmed = color.trim().toLowerCase()
  if (trimmed === 'transparent' || trimmed === 'none') return true

  const match = /^rgba?\(([^)]+)\)$/.exec(trimmed)
  if (match) {
    const parts = splitTopLevel(match[1]!.replace(/\//g, ','))
    if (parts.length >= 4) return parseFloat(parts[3]!) === 0
  }
  return false
}

const COLOR_PATTERN =
  /(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)|color\([^)]*\)|[a-z]+)/i

/**
 * Parses one computed `box-shadow`. Engines differ on token order — Chromium
 * puts the colour first, others trail it — so the colour is extracted wherever
 * it sits and the remaining lengths are read in order.
 */
export function parseBoxShadow(value: string | null | undefined): Shadow | null {
  if (!value || value === 'none') return null

  // Only the first shadow is represented; the IR carries a single shadow.
  const first = splitTopLevel(value)[0]
  if (!first || first.includes('inset')) return null

  const colorMatch = COLOR_PATTERN.exec(first)
  const color = colorMatch?.[0]
  if (!color) return null

  const lengths = first
    .replace(color, ' ')
    .trim()
    .split(/\s+/)
    .map((token) => parseFloat(token))
    .filter((n) => !Number.isNaN(n))

  if (lengths.length < 2) return null

  return {
    color,
    offsetX: lengths[0] ?? 0,
    offsetY: lengths[1] ?? 0,
    blur: lengths[2] ?? 0,
  }
}

const DIRECTION_DEGREES: Record<string, number> = {
  'to top': 0,
  'to right': 90,
  'to bottom': 180,
  'to left': 270,
  'to top right': 45,
  'to right top': 45,
  'to bottom right': 135,
  'to right bottom': 135,
  'to bottom left': 225,
  'to left bottom': 225,
  'to top left': 315,
  'to left top': 315,
}

/**
 * Parses `linear-gradient(...)` into the scene IR's gradient.
 *
 * CSS measures 0deg as "to top" and runs clockwise; the IR measures 0 as
 * left-to-right, hence the 90° shift.
 */
export function parseLinearGradient(value: string | null | undefined): LinearGradient | null {
  if (!value || value === 'none') return null

  const match = /linear-gradient\((.*)\)/s.exec(value)
  if (!match) return null

  const parts = splitTopLevel(match[1]!)
  if (parts.length === 0) return null

  let cssAngle = 180 // CSS default is `to bottom`
  let stopParts = parts

  const head = parts[0]!.toLowerCase()
  if (head.startsWith('to ')) {
    const known = DIRECTION_DEGREES[head.replace(/\s+/g, ' ').trim()]
    if (known === undefined) return null
    cssAngle = known
    stopParts = parts.slice(1)
  } else if (/^-?[\d.]+deg$/.test(head)) {
    cssAngle = parseFloat(head)
    stopParts = parts.slice(1)
  } else if (/^-?[\d.]+(turn|rad|grad)$/.test(head)) {
    const amount = parseFloat(head)
    if (head.endsWith('turn')) cssAngle = amount * 360
    else if (head.endsWith('rad')) cssAngle = (amount * 180) / Math.PI
    else cssAngle = amount * 0.9
    stopParts = parts.slice(1)
  }

  const stops = stopParts
    .map((part, index) => {
      const colorMatch = COLOR_PATTERN.exec(part)
      if (!colorMatch) return null

      const color = colorMatch[0]
      const percent = /(-?[\d.]+)%/.exec(part.replace(color, ' '))
      const offset =
        percent !== null
          ? parseFloat(percent[1]!) / 100
          : stopParts.length > 1
            ? index / (stopParts.length - 1)
            : 0

      return { offset: Math.min(1, Math.max(0, offset)), color }
    })
    .filter((stop): stop is { offset: number; color: string } => stop !== null)

  if (stops.length < 2) return null

  return { type: 'linear', angle: cssAngle - 90, stops }
}
