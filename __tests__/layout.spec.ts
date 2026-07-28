import { describe, expect, it } from 'vitest'
import { layoutScene, resolveSpacing } from '../layout'
import type { Measurer } from '../measure'
import type { LayoutNode } from '../layout'
import type { Scene } from '../types'

/**
 * The point of a pure layout engine: no canvas, no DOM, no browser. Glyphs are
 * a predictable half of the font size so box maths can be asserted exactly.
 */
const measurer: Measurer = {
  measure(text, font, letterSpacing = 0) {
    const advance = font.size * 0.5
    return {
      width: text.length * advance + Math.max(0, text.length - 1) * letterSpacing,
      ascent: font.size * 0.8,
      descent: font.size * 0.2,
    }
  },
}

const font = { family: 'Test', size: 10 }

const run = (scene: Scene) => layoutScene(scene, { measurer })

const rectOf = (node: LayoutNode) => ({
  x: node.rect.x,
  y: node.rect.y,
  width: node.rect.width,
  height: node.rect.height,
})

describe('resolveSpacing', () => {
  it('expands a scalar to all four sides', () => {
    expect(resolveSpacing(8)).toEqual({ top: 8, right: 8, bottom: 8, left: 8 })
  })

  it('defaults omitted sides to zero', () => {
    expect(resolveSpacing({ left: 4 })).toEqual({ top: 0, right: 0, bottom: 0, left: 4 })
  })
})

describe('column layout', () => {
  it('stacks children with gap and honours padding', () => {
    const root = run({
      width: 200,
      height: 200,
      root: {
        type: 'box',
        style: { padding: 10, gap: 6 },
        children: [
          { type: 'box', style: { width: 40, height: 20 } },
          { type: 'box', style: { width: 40, height: 30 } },
        ],
      },
    })

    expect(rectOf(root.children[0]!)).toEqual({ x: 10, y: 10, width: 40, height: 20 })
    expect(rectOf(root.children[1]!)).toEqual({ x: 10, y: 36, width: 40, height: 30 })
  })

  it('centres children on the cross axis', () => {
    const root = run({
      width: 100,
      height: 100,
      root: {
        type: 'box',
        style: { align: 'center' },
        children: [{ type: 'box', style: { width: 20, height: 20 } }],
      },
    })

    expect(root.children[0]!.rect.x).toBe(40)
  })
})

describe('row layout', () => {
  it('distributes free space with space-between', () => {
    const root = run({
      width: 100,
      height: 50,
      root: {
        type: 'box',
        style: { direction: 'row', justify: 'space-between' },
        children: [
          { type: 'box', style: { width: 20, height: 10 } },
          { type: 'box', style: { width: 20, height: 10 } },
        ],
      },
    })

    expect(root.children[0]!.rect.x).toBe(0)
    expect(root.children[1]!.rect.x).toBe(80)
  })

  it('splits leftover space between fill children', () => {
    const root = run({
      width: 100,
      height: 50,
      root: {
        type: 'box',
        style: { direction: 'row', gap: 10 },
        children: [
          { type: 'box', style: { width: 20, height: 10 } },
          { type: 'box', style: { width: 'fill', height: 10 } },
          { type: 'box', style: { width: 'fill', height: 10 } },
        ],
      },
    })

    // 100 - 20 fixed - 20 gaps = 60, split two ways.
    expect(root.children[1]!.rect.width).toBe(30)
    expect(root.children[2]!.rect.width).toBe(30)
    expect(root.children[2]!.rect.x).toBe(70)
  })

  it('respects margins when positioning', () => {
    const root = run({
      width: 100,
      height: 50,
      root: {
        type: 'box',
        style: { direction: 'row' },
        children: [{ type: 'box', style: { width: 10, height: 10, margin: { left: 5 } } }],
      },
    })

    expect(root.children[0]!.rect.x).toBe(5)
  })
})

describe('absolute positioning', () => {
  it('anchors to the parent content box', () => {
    const root = run({
      width: 100,
      height: 100,
      root: {
        type: 'box',
        style: { padding: 10 },
        children: [
          {
            type: 'box',
            style: { position: 'absolute', inset: { right: 0, top: 0 }, width: 20, height: 20 },
          },
        ],
      },
    })

    // Content box is 80 wide starting at x=10, so a right-anchored 20px box sits at 70.
    expect(rectOf(root.children[0]!)).toEqual({ x: 70, y: 10, width: 20, height: 20 })
  })

  it('derives size when both opposite insets are given', () => {
    const root = run({
      width: 100,
      height: 100,
      root: {
        type: 'box',
        children: [
          { type: 'box', style: { position: 'absolute', inset: { left: 10, right: 10 } } },
        ],
      },
    })

    expect(root.children[0]!.rect.width).toBe(80)
  })

  it('keeps absolute children out of the flow', () => {
    const root = run({
      width: 100,
      height: 100,
      root: {
        type: 'box',
        children: [
          { type: 'box', style: { position: 'absolute', width: 50, height: 50 } },
          { type: 'box', style: { width: 10, height: 10 } },
        ],
      },
    })

    expect(root.children[1]!.rect.y).toBe(0)
  })
})

describe('text', () => {
  it('wraps to the available width and sizes by line height', () => {
    const root = run({
      width: 50,
      height: 100,
      root: {
        type: 'text',
        // Each glyph is 5px wide, so 10 characters fit per 50px line.
        text: 'aaaaa aaaaa aaaaa',
        style: { font },
      },
    })

    expect(root.lines?.map((line) => line.text)).toEqual(['aaaaa ', 'aaaaa ', 'aaaaa'])
    expect(root.rect.height).toBeCloseTo(3 * 10 * 1.25)
  })

  it('truncates at maxLines with an ellipsis', () => {
    const root = run({
      width: 50,
      height: 100,
      root: { type: 'text', text: 'aaaaa aaaaa aaaaa', style: { font, maxLines: 2 } },
    })

    expect(root.lines).toHaveLength(2)
    expect(root.lines?.[1]?.text.endsWith('…')).toBe(true)
  })

  it('breaks a word that is wider than the line box', () => {
    const root = run({
      width: 20,
      height: 100,
      root: { type: 'text', text: 'aaaaaaaa', style: { font } },
    })

    expect(root.lines?.map((line) => line.text)).toEqual(['aaaa', 'aaaa'])
  })

  it('honours explicit newlines', () => {
    const root = run({
      width: 100,
      height: 100,
      root: { type: 'text', text: 'a\nb', style: { font } },
    })

    expect(root.lines?.map((line) => line.text)).toEqual(['a', 'b'])
  })
})

describe('images', () => {
  it('derives the missing axis from the natural aspect ratio', () => {
    const node = { type: 'image' as const, src: 'x.png', style: { width: 100 } }
    const root = layoutScene(
      { width: 200, height: 200, root: node },
      { measurer, intrinsicImageSize: () => ({ width: 400, height: 200 }) },
    )

    expect(root.rect.height).toBe(50)
  })
})
