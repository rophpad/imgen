import { describe, expect, it } from 'vitest'
import { box, col, defineTheme, font, img, row, txt, FILL_PARENT } from '../dsl'

describe('builders', () => {
  it('sets the direction implied by the helper', () => {
    expect(col([]).style?.direction).toBe('column')
    expect(row([]).style?.direction).toBe('row')
    // `box` leaves it unset so the IR default applies.
    expect(box([]).style?.direction).toBeUndefined()
  })

  it('accepts children with or without an options object', () => {
    const child = txt('hi', { font: font({ family: 'X', size: 10 }) })

    expect(col([child]).children).toHaveLength(1)
    expect(col({ gap: 4 }, [child]).children).toHaveLength(1)
    expect(col({ gap: 4 }, [child]).style?.gap).toBe(4)
  })

  it('expands `abs` into IR positioning', () => {
    const node = row({ abs: { top: 10, left: 20 } }, [])

    expect(node.style?.position).toBe('absolute')
    expect(node.style?.inset).toEqual({ top: 10, left: 20 })
    // The shorthand key itself must not leak into the IR.
    expect(node.style).not.toHaveProperty('abs')
  })

  it('expands justify shorthands', () => {
    expect(row({ justify: 'between' }, []).style?.justify).toBe('space-between')
    expect(row({ justify: 'around' }, []).style?.justify).toBe('space-around')
    // The full spellings still pass through.
    expect(row({ justify: 'space-between' }, []).style?.justify).toBe('space-between')
    expect(row({ justify: 'center' }, []).style?.justify).toBe('center')
  })

  it('leaves position unset when `abs` is absent', () => {
    expect(col({ gap: 8 }, []).style?.position).toBeUndefined()
  })

  it('builds image nodes with the fill-parent inset', () => {
    const node = img('a.png', { abs: FILL_PARENT, fit: 'cover' })

    expect(node.style?.inset).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
    expect(node.style?.fit).toBe('cover')
  })
})

describe('font', () => {
  it('converts a px line box into the IR ratio', () => {
    expect(font({ family: 'X', size: 12, leading: 16 }).lineHeight).toBeCloseTo(16 / 12)
    expect(font({ family: 'X', size: 36, leading: 40 }).lineHeight).toBeCloseTo(40 / 36)
  })

  it('omits lineHeight when no leading is given, so the IR default applies', () => {
    expect(font({ family: 'X', size: 12 }).lineHeight).toBeUndefined()
  })
})

describe('defineTheme', () => {
  const theme = defineTheme({
    fonts: {
      caption: font({ family: 'X', size: 12, leading: 16 }),
      display: font({ family: 'X', size: 36, leading: 40, weight: 700 }),
    },
    colors: { primary: '#0924bf', muted: 'rgba(0, 0, 0, 0.5)' },
  })

  it('resolves font and colour tokens to values', () => {
    const node = theme.text('128', { font: 'display', color: 'primary', align: 'center' })

    expect(node.style.font.size).toBe(36)
    expect(node.style.font.weight).toBe(700)
    expect(node.style.color).toBe('#0924bf')
    expect(node.style.align).toBe('center')
  })

  it('omits colour when no token is given', () => {
    expect(theme.text('x', { font: 'caption' }).style.color).toBeUndefined()
  })

  it('exposes the raw tokens for use outside text nodes', () => {
    expect(theme.colors.primary).toBe('#0924bf')
    expect(theme.fonts.caption.size).toBe(12)
  })
})
