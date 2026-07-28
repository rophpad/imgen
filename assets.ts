/**
 * Asset resolution: fonts and images must be fully ready *before* layout runs,
 * because both text metrics and intrinsic image sizes feed into it.
 *
 * This is the module that replaces the timing hacks a DOM rasteriser needs.
 * Nothing here waits on an arbitrary timeout.
 */

import { cssFont, createMeasurer } from './measure'
import { supportsImageBitmap, supportsWebP } from './platform'
import type {
  Drawable,
  FontLoadReport,
  FontSpec,
  ImageNode,
  ImageSource,
  ResolvedAssets,
  Scene,
  SceneNode,
  Size,
} from './types'

/** Static assets rarely change within a session, so decoded bitmaps are reused. */
const imageCache = new Map<string, Promise<Drawable>>()

export function clearImageCache(): void {
  imageCache.clear()
}

export function walkScene(node: SceneNode, visit: (node: SceneNode) => void): void {
  visit(node)
  if (node.type === 'box') {
    for (const child of node.children ?? []) walkScene(child, visit)
  }
}

export function collectFonts(scene: Scene): FontSpec[] {
  const seen = new Map<string, FontSpec>()
  walkScene(scene.root, (node) => {
    if (node.type === 'text') seen.set(cssFont(node.style.font), node.style.font)
  })
  return [...seen.values()]
}

export function collectImages(scene: Scene): ImageNode[] {
  const nodes: ImageNode[] = []
  walkScene(scene.root, (node) => {
    if (node.type === 'image') nodes.push(node)
  })
  return nodes
}

export function naturalSize(drawable: Drawable): Size {
  if ('naturalWidth' in drawable) {
    return { width: drawable.naturalWidth, height: drawable.naturalHeight }
  }
  return { width: drawable.width, height: drawable.height }
}

/**
 * Loads every font variant the scene uses.
 *
 * `document.fonts.ready` is deliberately not the primary gate: it resolves once
 * pending loads settle, but a weight the document has never requested is not
 * pending, so it resolves immediately and the first paint silently falls back.
 * Each variant has to be requested explicitly by its exact CSS descriptor.
 */
export async function loadFonts(fonts: FontSpec[]): Promise<FontLoadReport[]> {
  if (typeof document === 'undefined' || !document.fonts) {
    return fonts.map((font) => ({
      family: font.family,
      weight: font.weight ?? 400,
      style: font.style ?? 'normal',
      size: font.size,
      loaded: false,
      substituted: true,
    }))
  }

  const reports = await Promise.all(
    fonts.map(async (font) => {
      const descriptor = cssFont(font)
      let loaded = false

      try {
        const faces = await document.fonts.load(descriptor)
        loaded = faces.length > 0 || document.fonts.check(descriptor)
      } catch {
        loaded = false
      }

      return {
        family: font.family,
        weight: font.weight ?? 400,
        style: font.style ?? 'normal',
        size: font.size,
        loaded,
        substituted: !loaded || isSubstituted(font),
      }
    }),
  )

  // Belt and braces: lets any face requested elsewhere on the page settle too.
  await document.fonts.ready.catch(() => undefined)

  return reports
}

/**
 * Detects silent font substitution by measuring the same string against the
 * requested family (falling back to monospace) and against monospace alone.
 * Identical widths mean the requested family never applied.
 */
function isSubstituted(font: FontSpec): boolean {
  try {
    const measurer = createMeasurer()
    const probe = 'MMMWWWiiilll0123'
    const withFamily = measurer.measure(probe, { ...font, fallback: ['monospace'] }).width
    const monospaceOnly = measurer.measure(probe, {
      ...font,
      family: 'monospace',
      fallback: [],
    }).width
    return Math.abs(withFamily - monospaceOnly) < 0.01
  } catch {
    return false
  }
}

/**
 * Picks the best encoding a source offers. Support is probed by decoding a real
 * pixel, so an old Android that cannot decode WebP is handled the same way iOS
 * is — no user-agent branch in calling code.
 */
export async function resolveImageUrl(source: ImageSource): Promise<string | null> {
  if (typeof source === 'string') return source
  if (source instanceof Blob) return null
  if (typeof source === 'object' && 'webp' in source) {
    if (source.webp && (await supportsWebP())) return source.webp
    return source.png ?? source.jpeg ?? source.src ?? source.webp ?? null
  }
  return null
}

async function decodeFromBlob(blob: Blob): Promise<Drawable> {
  if (supportsImageBitmap()) return createImageBitmap(blob)

  const url = URL.createObjectURL(blob)
  try {
    return await loadImageElement(url)
  } finally {
    // Safe: the element holds its own reference once decoded.
    URL.revokeObjectURL(url)
  }
}

function loadImageElement(url: string, crossOrigin?: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    if (crossOrigin) img.crossOrigin = crossOrigin

    img.onload = async () => {
      // decode() guarantees the pixels are ready, which is what kills the
      // "first rasterise comes back blank" race on WebKit for good.
      try {
        await img.decode()
      } catch {
        // Older Safari rejects decode() on some sources; onload already fired.
      }
      resolve(img)
    }
    img.onerror = () => reject(new Error(`[imagegen] failed to load image: ${url}`))
    img.src = url
  })
}

async function loadDrawable(url: string, warnings: string[]): Promise<Drawable> {
  // Fetch first: it gives a Blob we can decode to an ImageBitmap, which never
  // taints the canvas and needs no crossorigin attribute dance.
  try {
    const response = await fetch(url, { mode: 'cors', credentials: 'omit' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await decodeFromBlob(await response.blob())
  } catch {
    // CORS-less host: fall back to an <img>. This still renders, but the canvas
    // may be tainted and encoding will then fail with a SecurityError.
    warnings.push(
      `[imagegen] "${url}" could not be fetched with CORS; falling back to <img>. ` +
        'If export fails with a SecurityError, serve this asset with Access-Control-Allow-Origin.',
    )
    return loadImageElement(url, 'anonymous')
  }
}

export async function loadImages(
  nodes: ImageNode[],
  warnings: string[],
): Promise<Map<ImageNode, Drawable>> {
  const resolved = new Map<ImageNode, Drawable>()

  await Promise.all(
    nodes.map(async (node) => {
      const source = node.src

      if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
        resolved.set(node, source)
        return
      }
      if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
        if (!source.complete) await source.decode().catch(() => undefined)
        resolved.set(node, source)
        return
      }
      if (source instanceof Blob) {
        resolved.set(node, await decodeFromBlob(source))
        return
      }

      const url = await resolveImageUrl(source)
      if (!url) {
        warnings.push('[imagegen] image node has no usable source; skipping')
        return
      }

      let pending = imageCache.get(url)
      if (!pending) {
        pending = loadDrawable(url, warnings)
        imageCache.set(url, pending)
      }

      try {
        resolved.set(node, await pending)
      } catch (error) {
        imageCache.delete(url)
        warnings.push(`[imagegen] ${(error as Error).message}`)
      }
    }),
  )

  return resolved
}

/** Resolves every asset a scene references. Run this before layout. */
export async function loadAssets(scene: Scene): Promise<ResolvedAssets> {
  const warnings: string[] = []

  const [fonts, images] = await Promise.all([
    loadFonts(collectFonts(scene)),
    loadImages(collectImages(scene), warnings),
  ])

  for (const font of fonts) {
    if (font.substituted) {
      warnings.push(
        `[imagegen] font "${font.family}" ${font.weight} did not apply; the browser substituted another face.`,
      )
    }
  }

  return { fonts, images, warnings }
}
