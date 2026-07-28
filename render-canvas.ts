/**
 * Canvas 2D painter.
 *
 * Every primitive used here — `fillRect`, `arcTo`, `drawImage`, `fillText` —
 * behaves identically across engines. That is the entire reason this library
 * paints a scene graph instead of rasterising DOM through `<foreignObject>`.
 *
 * The painter takes a context rather than creating one, so the same code runs
 * against a `<canvas>`, an `OffscreenCanvas`, or a worker-side canvas.
 */

import { cssFont } from './measure'
import type { LayoutNode } from './layout'
import type { Border, Paint, Rect, ResolvedAssets, Scene, Shadow } from './types'
import { naturalSize } from './assets'

export type AnyCanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/**
 * Rounded-rect path built by hand.
 *
 * `ctx.roundRect` only landed in Safari 16.4, and this is a handful of lines,
 * so there is no feature detection to get wrong.
 */
function pathRoundRect(ctx: AnyCanvasContext, rect: Rect, radius: number): void {
  const r = Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2))
  const { x, y, width: w, height: h } = rect

  ctx.beginPath()
  if (r === 0) {
    ctx.rect(x, y, w, h)
    return
  }

  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function resolvePaint(ctx: AnyCanvasContext, paint: Paint, rect: Rect): string | CanvasGradient {
  if (typeof paint === 'string') return paint

  const radians = (paint.angle * Math.PI) / 180
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2

  // Project the box onto the gradient direction so the stops span it fully.
  const length =
    Math.abs(rect.width * Math.cos(radians)) + Math.abs(rect.height * Math.sin(radians))
  const dx = (Math.cos(radians) * length) / 2
  const dy = (Math.sin(radians) * length) / 2

  const gradient = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy)
  for (const stop of paint.stops) gradient.addColorStop(stop.offset, stop.color)
  return gradient
}

function applyShadow(ctx: AnyCanvasContext, shadow?: Shadow): void {
  if (!shadow) return
  ctx.shadowColor = shadow.color
  ctx.shadowBlur = shadow.blur ?? 0
  ctx.shadowOffsetX = shadow.offsetX ?? 0
  ctx.shadowOffsetY = shadow.offsetY ?? 0
}

function clearShadow(ctx: AnyCanvasContext): void {
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 0
}

function strokeBorder(ctx: AnyCanvasContext, rect: Rect, radius: number, border: Border): void {
  // Inset by half the stroke width so the border sits inside the box, matching
  // how CSS `border` behaves rather than straddling the edge.
  const half = border.width / 2
  const inner: Rect = {
    x: rect.x + half,
    y: rect.y + half,
    width: Math.max(0, rect.width - border.width),
    height: Math.max(0, rect.height - border.width),
  }
  pathRoundRect(ctx, inner, Math.max(0, radius - half))
  ctx.lineWidth = border.width
  ctx.strokeStyle = border.color
  ctx.stroke()
}

/** Source→destination mapping for `cover` / `contain` / `fill`. */
function fitRect(natural: { width: number; height: number }, box: Rect, fit: string): Rect {
  if (fit === 'fill' || natural.width === 0 || natural.height === 0) return box

  const scale =
    fit === 'contain'
      ? Math.min(box.width / natural.width, box.height / natural.height)
      : Math.max(box.width / natural.width, box.height / natural.height)

  const width = natural.width * scale
  const height = natural.height * scale

  return {
    x: box.x + (box.width - width) / 2,
    y: box.y + (box.height - height) / 2,
    width,
    height,
  }
}

function paintNode(ctx: AnyCanvasContext, layout: LayoutNode, assets: ResolvedAssets): void {
  const { node, rect } = layout
  const style = node.style ?? {}
  const radius = style.radius ?? 0

  ctx.save()

  if (style.opacity !== undefined) ctx.globalAlpha *= style.opacity

  if (style.rotate) {
    const cx = rect.x + rect.width / 2
    const cy = rect.y + rect.height / 2
    ctx.translate(cx, cy)
    ctx.rotate((style.rotate * Math.PI) / 180)
    ctx.translate(-cx, -cy)
  }

  switch (node.type) {
    case 'box': {
      const boxStyle = node.style ?? {}

      if (boxStyle.background) {
        applyShadow(ctx, boxStyle.shadow)
        pathRoundRect(ctx, rect, radius)
        ctx.fillStyle = resolvePaint(ctx, boxStyle.background, rect)
        ctx.fill()
        clearShadow(ctx)
      }

      if (boxStyle.border) strokeBorder(ctx, rect, radius, boxStyle.border)

      if (boxStyle.clip) {
        pathRoundRect(ctx, rect, radius)
        ctx.clip()
      }

      for (const child of layout.children) paintNode(ctx, child, assets)
      break
    }

    case 'image': {
      const drawable = assets.images.get(node)
      if (!drawable) break

      const imageStyle = node.style ?? {}
      applyShadow(ctx, imageStyle.shadow)

      if (radius > 0) {
        pathRoundRect(ctx, rect, radius)
        ctx.clip()
      } else {
        // Clip regardless so `cover` overflow cannot bleed past the box.
        ctx.beginPath()
        ctx.rect(rect.x, rect.y, rect.width, rect.height)
        ctx.clip()
      }

      const target = fitRect(naturalSize(drawable), rect, imageStyle.fit ?? 'cover')
      ctx.drawImage(drawable, target.x, target.y, target.width, target.height)
      clearShadow(ctx)

      if (imageStyle.border) strokeBorder(ctx, rect, radius, imageStyle.border)
      break
    }

    case 'text': {
      const lines = layout.lines ?? []
      const lineHeight = layout.lineHeight ?? node.style.font.size
      const ascent = layout.ascent ?? node.style.font.size * 0.8
      const descent = layout.descent ?? node.style.font.size * 0.2
      const align = node.style.align ?? 'left'
      const spacing = node.style.letterSpacing ?? 0

      applyShadow(ctx, node.style.shadow)
      ctx.font = cssFont(node.style.font)
      ctx.textBaseline = 'alphabetic'
      ctx.textAlign = 'left'
      ctx.fillStyle = resolvePaint(ctx, node.style.color ?? '#000000', rect)

      lines.forEach((line, index) => {
        // Centre each line within its line box using real face metrics, so
        // changing lineHeight never shifts text off its intended baseline.
        const baseline =
          rect.y + index * lineHeight + (lineHeight - (ascent + descent)) / 2 + ascent

        let x = rect.x
        if (align === 'center') x = rect.x + (rect.width - line.width) / 2
        else if (align === 'right') x = rect.x + rect.width - line.width

        if (spacing === 0) {
          ctx.fillText(line.text, x, baseline)
          return
        }

        // `ctx.letterSpacing` is Chromium-only, so advance glyph by glyph.
        let cursor = x
        for (const char of line.text) {
          ctx.fillText(char, cursor, baseline)
          cursor += ctx.measureText(char).width + spacing
        }
      })

      clearShadow(ctx)
      break
    }
  }

  ctx.restore()
}

/** Paints a laid-out scene at `scale`× the scene's logical size. */
export function paintScene(
  ctx: AnyCanvasContext,
  scene: Scene,
  layout: LayoutNode,
  assets: ResolvedAssets,
  scale: number,
): void {
  ctx.save()
  ctx.scale(scale, scale)

  const full: Rect = { x: 0, y: 0, width: scene.width, height: scene.height }
  ctx.clearRect(0, 0, scene.width, scene.height)

  if (scene.background) {
    ctx.fillStyle = resolvePaint(ctx, scene.background, full)
    ctx.fillRect(0, 0, scene.width, scene.height)
  }

  paintNode(ctx, layout, assets)
  ctx.restore()
}
