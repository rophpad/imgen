import { describe, expect, it } from 'vitest'
import {
  isTransparent,
  parseBoxShadow,
  parseFontFamily,
  parseFontWeight,
  parseLength,
  parseLinearGradient,
  splitTopLevel,
} from '../css'

describe('splitTopLevel', () => {
  it('ignores commas nested in parentheses', () => {
    expect(splitTopLevel('rgb(1, 2, 3) 0%, #fff 100%')).toEqual(['rgb(1, 2, 3) 0%', '#fff 100%'])
  })

  it('ignores commas inside quotes', () => {
    expect(splitTopLevel('"A, B", C')).toEqual(['"A, B"', 'C'])
  })
})

describe('parseFontFamily', () => {
  it('unquotes and splits the stack', () => {
    expect(parseFontFamily('"Satoshi", system-ui, sans-serif')).toEqual({
      family: 'Satoshi',
      fallback: ['system-ui', 'sans-serif'],
    })
  })

  it('falls back when the value is empty', () => {
    expect(parseFontFamily('')).toEqual({ family: 'sans-serif', fallback: [] })
  })
})

describe('parseFontWeight', () => {
  it('maps keywords and numerics', () => {
    expect(parseFontWeight('normal')).toBe(400)
    expect(parseFontWeight('bold')).toBe(700)
    expect(parseFontWeight('350')).toBe(350)
    expect(parseFontWeight('nonsense')).toBe(400)
  })
})

describe('parseLength', () => {
  it('reads px values and tolerates junk', () => {
    expect(parseLength('12.5px')).toBe(12.5)
    expect(parseLength('normal')).toBe(0)
    expect(parseLength(null)).toBe(0)
  })
})

describe('isTransparent', () => {
  it('treats the computed-style spelling of "unset" as transparent', () => {
    expect(isTransparent('rgba(0, 0, 0, 0)')).toBe(true)
    expect(isTransparent('transparent')).toBe(true)
    expect(isTransparent(undefined)).toBe(true)
  })

  it('keeps visible colours', () => {
    expect(isTransparent('rgb(9, 36, 191)')).toBe(false)
    expect(isTransparent('rgba(0, 0, 0, 0.5)')).toBe(false)
  })
})

describe('parseBoxShadow', () => {
  it('reads the Chromium order, colour first', () => {
    expect(parseBoxShadow('rgba(0, 0, 0, 0.1) 0px 4px 6px 0px')).toEqual({
      color: 'rgba(0, 0, 0, 0.1)',
      offsetX: 0,
      offsetY: 4,
      blur: 6,
    })
  })

  it('reads the colour-last order too', () => {
    expect(parseBoxShadow('0px 2px 4px #000000')).toMatchObject({
      offsetX: 0,
      offsetY: 2,
      blur: 4,
    })
  })

  it('skips inset and none', () => {
    expect(parseBoxShadow('none')).toBeNull()
    expect(parseBoxShadow('inset 0 1px 2px #000')).toBeNull()
  })
})

describe('parseLinearGradient', () => {
  it('converts CSS angles to the IR convention', () => {
    // CSS 90deg is "to right"; the IR measures 0 as left-to-right.
    expect(parseLinearGradient('linear-gradient(90deg, #fff, #000)')?.angle).toBe(0)
    // CSS defaults to "to bottom" = 180deg.
    expect(parseLinearGradient('linear-gradient(#fff, #000)')?.angle).toBe(90)
  })

  it('handles direction keywords', () => {
    const gradient = parseLinearGradient('linear-gradient(to bottom right, #ffffff, #0924bf)')
    expect(gradient?.angle).toBe(45)
    expect(gradient?.stops).toEqual([
      { offset: 0, color: '#ffffff' },
      { offset: 1, color: '#0924bf' },
    ])
  })

  it('reads explicit stop positions', () => {
    const gradient = parseLinearGradient(
      'linear-gradient(to right, rgb(255, 255, 255) 0%, rgb(255, 255, 255) 50%, rgb(9, 36, 191) 100%)',
    )

    expect(gradient?.stops.map((stop) => stop.offset)).toEqual([0, 0.5, 1])
    expect(gradient?.stops[1]?.color).toBe('rgb(255, 255, 255)')
  })

  it('distributes evenly when positions are omitted', () => {
    const gradient = parseLinearGradient('linear-gradient(to right, red, green, blue)')
    expect(gradient?.stops.map((stop) => stop.offset)).toEqual([0, 0.5, 1])
  })

  it('returns null for gradients it cannot represent', () => {
    expect(parseLinearGradient('radial-gradient(circle, #fff, #000)')).toBeNull()
    expect(parseLinearGradient('none')).toBeNull()
    // A single stop cannot form a gradient.
    expect(parseLinearGradient('linear-gradient(to right, red)')).toBeNull()
  })
})
