// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { layoutScene } from '../layout'
import { cssFont, lineHeightOf, wrapText } from '../measure'
import { paintScene, type AnyCanvasContext } from '../render-canvas'
import type { Measurer } from '../measure'
import type { ResolvedAssets, Scene } from '../types'

/**
 * Proves the core is genuinely environment-free.
 *
 * This file runs under the `node` environment — no document, no window, no
 * jsdom. If layout or paint ever reach for a DOM global, this fails. That is
 * what makes the server-rendering path in the README a real claim rather than
 * an aspiration.
 */

const measurer: Measurer = {
  measure: (text, font) => ({
    width: text.length * font.size * 0.5,
    ascent: font.size * 0.8,
    descent: font.size * 0.2,
  }),
}

const scene: Scene = {
  width: 200,
  height: 100,
  background: '#ffffff',
  root: {
    type: 'box',
    style: { padding: 10, gap: 4, background: '#eeeeee' },
    children: [
      { type: 'text', text: 'Hello world', style: { font: { family: 'X', size: 12 } } },
      { type: 'box', style: { width: 'fill', height: 20, background: '#0924bf', radius: 4 } },
    ],
  },
}

function stubContext() {
  const calls: string[] = []
  const state: Record<string, unknown> = { globalAlpha: 1 }

  return {
    calls,
    ctx: new Proxy(state, {
      get: (target, property: string) =>
        property in target
          ? target[property]
          : () => {
              calls.push(property)
              if (property === 'createLinearGradient') return { addColorStop: () => {} }
              if (property === 'measureText') return { width: 10 }
              return undefined
            },
      set: (target, property: string, value) => {
        target[property] = value
        return true
      },
    }) as unknown as AnyCanvasContext,
  }
}

describe('DOM-free core', () => {
  it('runs in an environment with no DOM globals at all', () => {
    expect(typeof document).toBe('undefined')
    expect(typeof window).toBe('undefined')
    expect(typeof HTMLElement).toBe('undefined')
  })

  it('lays out a scene without a browser', () => {
    const root = layoutScene(scene, { measurer })

    expect(root.rect).toEqual({ x: 0, y: 0, width: 200, height: 100 })
    // width: 'fill' resolves against the padded content box.
    expect(root.children[1]!.rect.width).toBe(180)
  })

  it('paints a laid-out scene against any 2D context', () => {
    const root = layoutScene(scene, { measurer })
    const assets: ResolvedAssets = { images: new Map(), fonts: [], warnings: [] }
    const { ctx, calls } = stubContext()

    paintScene(ctx, scene, root, assets, 2)

    expect(calls).toContain('fillText')
    expect(calls).toContain('fill')
    expect(calls).toContain('scale')
  })

  it('exposes text helpers that need no canvas', () => {
    expect(cssFont({ family: 'Satoshi', size: 24, weight: 700 })).toBe('normal 700 24px "Satoshi"')
    expect(lineHeightOf({ family: 'X', size: 16, lineHeight: 1.5 })).toBe(24)
    expect(
      wrapText('aaaaa aaaaa', { family: 'X', size: 10 }, measurer, { maxWidth: 30 }),
    ).toHaveLength(2)
  })
})
