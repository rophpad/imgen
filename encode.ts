/**
 * Canvas allocation and encoding.
 *
 * The important part is `safeScale`: exceeding a platform's canvas memory
 * budget does not throw, it silently yields a blank image. Clamping up front is
 * the only way to avoid shipping empty PNGs to a subset of devices.
 */

import { maxCanvasArea, supportsOffscreenCanvas } from './platform'
import type { AnyCanvasContext } from './render-canvas'

export type OutputFormat = 'png' | 'jpeg' | 'webp'

export interface RenderTarget {
  canvas: HTMLCanvasElement | OffscreenCanvas
  ctx: AnyCanvasContext
}

const MIME: Record<OutputFormat, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

/**
 * Largest scale that keeps `width × height × scale²` inside the platform's
 * canvas budget. Returns `requested` when it already fits.
 */
export function safeScale(width: number, height: number, requested: number): number {
  const area = width * height
  if (area <= 0) return requested

  const maxScale = Math.sqrt(maxCanvasArea() / area)
  return Math.max(1, Math.min(requested, maxScale))
}

export function createRenderTarget(width: number, height: number): RenderTarget {
  if (supportsOffscreenCanvas()) {
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (ctx) return { canvas, ctx }
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('[imagegen] could not acquire a 2D rendering context')

  return { canvas, ctx }
}

function isOffscreen(canvas: HTMLCanvasElement | OffscreenCanvas): canvas is OffscreenCanvas {
  return typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas
}

export async function encodeCanvas(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  format: OutputFormat = 'png',
  quality = 0.92,
): Promise<Blob> {
  const type = MIME[format]

  try {
    if (isOffscreen(canvas) && typeof canvas.convertToBlob === 'function') {
      return await canvas.convertToBlob({ type, quality })
    }

    const htmlCanvas = canvas as HTMLCanvasElement
    const blob = await new Promise<Blob | null>((resolve) =>
      htmlCanvas.toBlob(resolve, type, quality),
    )

    if (!blob) throw new Error(`[imagegen] encoding to ${type} produced no data`)
    return blob
  } catch (error) {
    // A tainted canvas fails here rather than at draw time, which makes the
    // default message ("Tainted canvases may not be exported") hard to act on.
    if (error instanceof DOMException && error.name === 'SecurityError') {
      throw new Error(
        '[imagegen] the canvas is tainted by a cross-origin image. Serve every image ' +
          'with an Access-Control-Allow-Origin header, or inline it as a data/blob URL.',
      )
    }
    throw error
  }
}
