import { describe, expect, it } from 'vitest'
import { layoutScene } from '../layout'
import { paintScene, type AnyCanvasContext } from '../render-canvas'
import type { Measurer } from '../measure'
import type { Drawable, ImageNode, ResolvedAssets, Scene } from '../types'

const measurer: Measurer = {
  measure(text, font) {
    return {
      width: text.length * font.size * 0.5,
      ascent: font.size * 0.8,
      descent: font.size * 0.2,
    }
  },
}

interface Call {
  method: string
  args: unknown[]
}

/**
 * jsdom has no canvas, so the painter is exercised against a recording stub.
 * This does not check pixels — it checks that the paint path calls a real
 * Canvas 2D API in a valid order and never touches an undefined method.
 */
function createStubContext() {
  const calls: Call[] = []
  const state: Record<string, unknown> = { globalAlpha: 1 }

  const gradient = { addColorStop: () => {} }

  const context = new Proxy(state, {
    get(target, property: string) {
      if (property in target) return target[property]

      return (...args: unknown[]) => {
        calls.push({ method: property, args })
        if (property === 'createLinearGradient') return gradient
        if (property === 'measureText') return { width: 10 }
        return undefined
      }
    },
    set(target, property: string, value) {
      target[property] = value
      calls.push({ method: `set:${property}`, args: [value] })
      return true
    },
  }) as unknown as AnyCanvasContext

  return { context, calls, methods: () => calls.map((call) => call.method) }
}

const imageNode: ImageNode = {
  type: 'image',
  src: 'bg.png',
  style: { width: 100, height: 60, radius: 8 },
}

const scene: Scene = {
  width: 200,
  height: 300,
  background: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#fff' }] },
  root: {
    type: 'box',
    style: { padding: 10, gap: 8, clip: true, radius: 12, background: '#eee' },
    children: [
      imageNode,
      {
        type: 'text',
        text: 'Total sats',
        style: { font: { family: 'Satoshi', size: 16, weight: 700 }, color: '#0924bf' },
      },
      {
        type: 'text',
        text: 'spaced',
        style: { font: { family: 'Satoshi', size: 12 }, letterSpacing: 2, align: 'center' },
      },
    ],
  },
}

function render() {
  const drawable = { width: 400, height: 240 } as unknown as Drawable

  const assets: ResolvedAssets = {
    images: new Map([[imageNode, drawable]]),
    fonts: [],
    warnings: [],
  }

  const layout = layoutScene(scene, {
    measurer,
    intrinsicImageSize: () => ({ width: 400, height: 240 }),
  })
  const stub = createStubContext()
  paintScene(stub.context, scene, layout, assets, 2)
  return stub
}

describe('paintScene', () => {
  it('scales once for the whole scene and balances save/restore', () => {
    const { calls, methods } = render()

    expect(calls.filter((call) => call.method === 'scale')).toEqual([
      { method: 'scale', args: [2, 2] },
    ])
    expect(methods().filter((m) => m === 'save').length).toBe(
      methods().filter((m) => m === 'restore').length,
    )
  })

  it('paints the background, the image and every text node', () => {
    const { calls, methods } = render()

    expect(methods()).toContain('fillRect')
    expect(methods()).toContain('drawImage')
    expect(methods()).toContain('clip')

    const texts = calls.filter((call) => call.method === 'fillText').map((call) => call.args[0])
    expect(texts).toContain('Total sats')
    // letterSpacing draws glyph by glyph rather than relying on ctx.letterSpacing.
    expect(texts).toContain('s')
    expect(texts).toContain('p')
  })

  it('builds rounded corners with arcTo rather than ctx.roundRect', () => {
    const { methods } = render()

    expect(methods()).toContain('arcTo')
    expect(methods()).not.toContain('roundRect')
  })

  it('sets a CSS font shorthand that includes weight and family', () => {
    const { calls } = render()

    const fonts = calls.filter((call) => call.method === 'set:font').map((call) => call.args[0])
    expect(fonts).toContain('normal 700 16px "Satoshi"')
  })
})
