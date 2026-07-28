/**
 * imagegen — deterministic image generation from a declarative scene.
 *
 * Pipeline: load assets → layout → paint → encode → deliver.
 * No DOM rasterisation, no `<foreignObject>`, no timing hacks.
 *
 * ```ts
 * const { blob } = await renderScene(scene, { scale: 3 })
 * await deliverImage({ blob, fileName: 'flashback.png' })
 * ```
 */

import { loadAssets, naturalSize } from './assets'
import { captureElement, type CaptureOptions } from './capture'
import { createMeasurer } from './measure'
import { layoutScene, type LayoutNode } from './layout'
import { paintScene } from './render-canvas'
import { createRenderTarget, encodeCanvas, safeScale, type OutputFormat } from './encode'
import { deliverImage, type DeliverOptions, type DeliveryResult } from './deliver'
import type { ResolvedAssets, Scene } from './types'

export interface RenderOptions {
  /** Device-pixel multiplier. Clamped to what the platform can allocate. */
  scale?: number
  format?: OutputFormat
  quality?: number
}

export interface PreparedScene {
  layout: LayoutNode
  assets: ResolvedAssets
}

export interface RenderResult {
  blob: Blob
  /** Output pixel size, after scale clamping. */
  width: number
  height: number
  /** The scale actually used, which may be below the one requested. */
  scale: number
  warnings: string[]
  layout: LayoutNode
}

const DEFAULT_SCALE = 3

/**
 * Resolves assets and computes layout without painting.
 *
 * Split out because assets must be ready before layout — text metrics and
 * intrinsic image sizes both feed the box calculation — and because callers
 * doing a live preview want to reuse this across redraws.
 */
export async function prepareScene(scene: Scene): Promise<PreparedScene> {
  const assets = await loadAssets(scene)
  const measurer = createMeasurer()

  const layout = layoutScene(scene, {
    measurer,
    intrinsicImageSize: (node) => {
      const drawable = assets.images.get(node)
      return drawable ? naturalSize(drawable) : null
    },
  })

  return { layout, assets }
}

/** Renders a scene to an encoded image blob. */
export async function renderScene(
  scene: Scene,
  options: RenderOptions = {},
): Promise<RenderResult> {
  const { layout, assets } = await prepareScene(scene)

  const requested = options.scale ?? DEFAULT_SCALE
  const scale = safeScale(scene.width, scene.height, requested)
  const warnings = [...assets.warnings]

  if (scale < requested) {
    warnings.push(
      `[imagegen] scale reduced from ${requested} to ${scale.toFixed(2)} to stay within this ` +
        "platform's canvas budget. Above it the canvas silently renders blank.",
    )
  }

  const width = Math.round(scene.width * scale)
  const height = Math.round(scene.height * scale)

  const { canvas, ctx } = createRenderTarget(width, height)
  paintScene(ctx, scene, layout, assets, scale)

  const blob = await encodeCanvas(canvas, options.format ?? 'png', options.quality)

  return { blob, width, height, scale, warnings, layout }
}

/**
 * Paints a scene onto an existing canvas. Use for on-screen previews, where the
 * displayed image is produced by the same painter as the exported file — so
 * what the user sees is what they get.
 */
export async function drawSceneOnCanvas(
  scene: Scene,
  canvas: HTMLCanvasElement,
  options: RenderOptions = {},
): Promise<PreparedScene> {
  const prepared = await prepareScene(scene)
  const scale = safeScale(scene.width, scene.height, options.scale ?? DEFAULT_SCALE)

  canvas.width = Math.round(scene.width * scale)
  canvas.height = Math.round(scene.height * scale)

  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('[imagegen] could not acquire a 2D rendering context')

  paintScene(ctx, scene, prepared.layout, prepared.assets, scale)
  return prepared
}

/**
 * Renders a live DOM element — the lowest-friction entry point.
 *
 * The scene is derived from the element's computed layout rather than written
 * by hand, so there is nothing to keep in sync. Prefer a hand-authored scene
 * when you need byte-identical output across devices or server-side rendering;
 * see `capture.ts` for what is and is not captured.
 */
export async function renderElement(
  element: HTMLElement,
  options: RenderOptions & CaptureOptions = {},
): Promise<RenderResult> {
  const { scene, warnings } = captureElement(element, options)
  const result = await renderScene(scene, options)
  return { ...result, warnings: [...warnings, ...result.warnings] }
}

/**
 * Render then run the delivery ladder.
 *
 * Note on iOS: `navigator.share` needs an intact user activation, and a slow
 * render between the tap and the call can lose it. When that matters, render
 * ahead of time and call {@link deliverImage} directly in the click handler.
 */
export async function renderAndDeliver(
  scene: Scene,
  delivery: Omit<DeliverOptions, 'blob'>,
  options: RenderOptions = {},
): Promise<DeliveryResult & { warnings: string[] }> {
  const { blob, warnings } = await renderScene(scene, options)
  const result = await deliverImage({ ...delivery, blob })
  return { ...result, warnings }
}

export {
  box,
  col,
  defineTheme,
  font,
  img,
  row,
  txt,
  FILL_PARENT,
  type Theme,
  type ThemeSpec,
} from './dsl'
export { captureElement, type CaptureOptions, type CaptureResult } from './capture'
export {
  isTransparent,
  parseBoxShadow,
  parseFontFamily,
  parseFontWeight,
  parseLength,
  parseLinearGradient,
  splitTopLevel,
} from './css'
export { layoutScene, type LayoutNode } from './layout'
export { createMeasurer, cssFont, lineHeightOf, wrapText } from './measure'
export type { Measurer, TextLine, GlyphMetrics } from './measure'
export { paintScene, type AnyCanvasContext } from './render-canvas'
export { createRenderTarget, encodeCanvas, safeScale, type OutputFormat } from './encode'
export {
  clearImageCache,
  collectFonts,
  collectImages,
  loadAssets,
  naturalSize,
  walkScene,
} from './assets'
export {
  copyImageToClipboard,
  deliverImage,
  downloadImage,
  presentImageForSaving,
  shareImage,
  type DeliverOptions,
  type DeliveryMethod,
  type DeliveryResult,
} from './deliver'
export {
  isInAppBrowser,
  isIOSLike,
  isStandalonePWA,
  maxCanvasArea,
  supportsClipboardImage,
  supportsFileShare,
  supportsWebP,
} from './platform'
export type * from './types'
