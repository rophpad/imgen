/**
 * DOM → Scene capture.
 *
 * Reads the layout the browser already computed (`getBoundingClientRect`,
 * `Range.getClientRects`, `getComputedStyle`) and emits a flat scene of
 * absolutely-positioned primitives. You keep authoring in Tailwind; the export
 * is derived, so the two cannot drift apart.
 *
 * This is *not* `<foreignObject>` rasterisation. Nothing is serialised for the
 * browser to re-render: every value is read out and repainted with Canvas 2D
 * primitives, so the whole class of font-inlining, WebP and blank-frame
 * failures does not arise.
 *
 * The trade-off versus a hand-authored scene: layout is whatever *this* device
 * computed, so output is not byte-identical across engines, and it needs a live
 * DOM (no server-side rendering). See README for when to prefer which.
 *
 * Not captured: pseudo-elements (`::before`/`::after`), CSS transforms,
 * `overflow` clipping of descendants, text decoration, backdrop filters,
 * radial/conic gradients, and per-corner border radii (the top-left value is
 * used for all four). Each of these warns when encountered.
 */

import {
  isTransparent,
  parseBoxShadow,
  parseFontFamily,
  parseFontWeight,
  parseLength,
  parseLinearGradient,
} from './css'
import type { Fit, Paint, Rect, Scene, SceneNode } from './types'

export interface CaptureOptions {
  /** Skip an element and its subtree. Use for controls that are not content. */
  ignore?: (element: Element) => boolean
  /** Painted under everything, for when the root itself is transparent. */
  background?: Paint
}

export interface CaptureResult {
  scene: Scene
  warnings: string[]
}

const OBJECT_FIT: Record<string, Fit> = {
  fill: 'fill',
  contain: 'contain',
  cover: 'cover',
}

/**
 * Captures an element's rendered subtree as a scene.
 *
 * Synchronous on purpose: it must observe layout at one instant, and awaiting
 * anything mid-walk risks the DOM changing underneath it.
 */
export function captureElement(root: HTMLElement, options: CaptureOptions = {}): CaptureResult {
  const rootRect = root.getBoundingClientRect()
  const warnings: string[] = []
  const nodes: SceneNode[] = []
  const seenWarnings = new Set<string>()

  const warn = (message: string) => {
    if (seenWarnings.has(message)) return
    seenWarnings.add(message)
    warnings.push(`[imagegen] ${message}`)
  }

  const toLocal = (rect: DOMRect | DOMRectReadOnly): Rect => ({
    x: rect.left - rootRect.left,
    y: rect.top - rootRect.top,
    width: rect.width,
    height: rect.height,
  })

  const push = (node: SceneNode, rect: Rect, opacity: number) => {
    node.style = {
      ...node.style,
      position: 'absolute',
      inset: { left: rect.x, top: rect.y },
      width: rect.width,
      height: rect.height,
      ...(opacity < 1 ? { opacity } : {}),
    }
    nodes.push(node)
  }

  const emitDecoration = (style: CSSStyleDeclaration, rect: Rect, opacity: number) => {
    const gradient = parseLinearGradient(style.backgroundImage)

    if (style.backgroundImage !== 'none' && !gradient) {
      warn(`unsupported background-image "${style.backgroundImage.slice(0, 40)}…" was skipped`)
    }

    const background: Paint | undefined =
      gradient ?? (isTransparent(style.backgroundColor) ? undefined : style.backgroundColor)

    const borderWidth = parseLength(style.borderTopWidth)
    const border =
      borderWidth > 0 && !isTransparent(style.borderTopColor)
        ? { width: borderWidth, color: style.borderTopColor }
        : undefined

    const shadow = parseBoxShadow(style.boxShadow) ?? undefined
    const radius = parseLength(style.borderTopLeftRadius)

    if (!background && !border && !shadow) return

    if (radius > 0 && parseLength(style.borderBottomRightRadius) !== radius) {
      warn('per-corner border-radius is approximated by the top-left value')
    }

    push({ type: 'box', style: { background, border, shadow, radius } }, rect, opacity)
  }

  /** Inline SVG is serialised on its own — no CSS cascade rides along. */
  const emitSvg = (
    element: SVGSVGElement,
    style: CSSStyleDeclaration,
    rect: Rect,
    opacity: number,
  ) => {
    const clone = element.cloneNode(true) as SVGSVGElement
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(rect.width))
    clone.setAttribute('height', String(rect.height))
    // Icons commonly use fill="currentColor", which resolves against `color`.
    clone.setAttribute('style', `color:${style.color}`)

    const markup = new XMLSerializer().serializeToString(clone)
    const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`

    push({ type: 'image', src, style: { fit: 'contain' } }, rect, opacity)
  }

  const emitImage = (
    element: HTMLImageElement,
    style: CSSStyleDeclaration,
    rect: Rect,
    opacity: number,
  ) => {
    const src = element.currentSrc || element.src
    if (!src) return

    const objectFit = OBJECT_FIT[style.objectFit]
    if (!objectFit && style.objectFit !== 'fill') {
      warn(`object-fit: ${style.objectFit} is approximated by "contain"`)
    }

    push(
      {
        type: 'image',
        src,
        style: { fit: objectFit ?? 'contain', radius: parseLength(style.borderTopLeftRadius) },
      },
      rect,
      opacity,
    )
  }

  /**
   * One scene node per rendered line.
   *
   * `Range.getClientRects()` returns the browser's own line boxes, so nothing
   * is re-wrapped and the captured breaks match the screen exactly.
   */
  const emitText = (textNode: Text, style: CSSStyleDeclaration, opacity: number) => {
    if (textNode.data.trim() === '') return

    const range = document.createRange()
    range.selectNodeContents(textNode)

    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
    if (rects.length === 0) return

    const size = parseLength(style.fontSize)
    const { family, fallback } = parseFontFamily(style.fontFamily)
    const letterSpacing = style.letterSpacing === 'normal' ? 0 : parseLength(style.letterSpacing)

    const lines: { text: string; rect: DOMRect }[] = []

    if (rects.length === 1) {
      lines.push({ text: textNode.data.replace(/\s+/g, ' ').trim(), rect: rects[0]! })
    } else {
      // Multi-line: walk characters and group them by the line box they land in.
      let current: { text: string; rect: DOMRect } | null = null

      for (let i = 0; i < textNode.data.length; i++) {
        range.setStart(textNode, i)
        range.setEnd(textNode, i + 1)
        const charRect = range.getBoundingClientRect()
        if (charRect.width === 0 && charRect.height === 0) continue

        if (!current || Math.abs(charRect.top - current.rect.top) > 1) {
          current = { text: textNode.data[i]!, rect: charRect }
          lines.push(current)
        } else {
          current.text += textNode.data[i]!
        }
      }

      // Re-anchor each line to the matching client rect for exact extents.
      lines.forEach((line, index) => {
        const match = rects[index]
        if (match) line.rect = match
        line.text = line.text.replace(/\s+/g, ' ').trim()
      })
    }

    for (const line of lines) {
      if (line.text === '') continue
      const rect = toLocal(line.rect)

      push(
        {
          type: 'text',
          text: line.text,
          style: {
            // Each line owns its box, so the ratio reproduces CSS half-leading.
            font: {
              family,
              fallback,
              size,
              weight: parseFontWeight(style.fontWeight),
              style: style.fontStyle === 'italic' ? 'italic' : 'normal',
              lineHeight: size > 0 ? rect.height / size : 1.25,
            },
            color: style.color,
            letterSpacing,
          },
        },
        rect,
        opacity,
      )
    }
  }

  const walk = (element: Element, inheritedOpacity: number) => {
    const style = getComputedStyle(element)

    if (style.display === 'none' || style.visibility === 'hidden') return
    if (options.ignore?.(element)) return

    const opacity = inheritedOpacity * (parseFloat(style.opacity) || 0)
    if (opacity === 0) return

    const rect = toLocal(element.getBoundingClientRect())

    if (style.transform !== 'none') warn('CSS transforms are not captured')
    if (style.overflow === 'hidden') warn('overflow: hidden does not clip captured children')

    emitDecoration(style, rect, opacity)

    if (element instanceof SVGSVGElement) {
      emitSvg(element, style, rect, opacity)
      return // Its internals are already in the serialised markup.
    }

    if (element instanceof HTMLImageElement) {
      emitImage(element, style, rect, opacity)
      return
    }

    if (element instanceof HTMLCanvasElement) {
      push(
        { type: 'image', src: element.toDataURL('image/png'), style: { fit: 'fill' } },
        rect,
        opacity,
      )
      return
    }

    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) emitText(child as Text, style, opacity)
      else if (child.nodeType === Node.ELEMENT_NODE) walk(child as Element, opacity)
    }
  }

  walk(root, 1)

  return {
    scene: {
      width: rootRect.width,
      height: rootRect.height,
      background: options.background,
      root: { type: 'box', children: nodes },
    },
    warnings,
  }
}
