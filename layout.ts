/**
 * Flexbox-lite layout.
 *
 * Deliberately a subset: single-axis row/column with gap, padding, margin,
 * alignment and absolute positioning. No wrapping rows, no grid, no percentage
 * units. That subset covers share cards completely and keeps the engine small
 * enough to reason about.
 *
 * The whole module is pure — given a `Measurer` and image sizes it computes
 * boxes with no canvas and no DOM, which is what makes it unit-testable.
 */

import { lineHeightOf, wrapText, type Measurer, type TextLine } from './measure'
import type {
  Align,
  BoxNode,
  ImageNode,
  Inset,
  Justify,
  Length,
  Rect,
  Scene,
  SceneNode,
  Size,
  Spacing,
  TextNode,
} from './types'

export interface LayoutNode {
  node: SceneNode
  rect: Rect
  /** Present on text nodes. */
  lines?: TextLine[]
  lineHeight?: number
  ascent?: number
  descent?: number
  children: LayoutNode[]
}

export interface LayoutOptions {
  measurer: Measurer
  /** Natural size of a loaded image, used when width/height are `auto`. */
  intrinsicImageSize?: (node: ImageNode) => Size | null
}

type ResolvedInset = Required<Inset>

const ZERO: ResolvedInset = { top: 0, right: 0, bottom: 0, left: 0 }

export function resolveSpacing(spacing?: Spacing): ResolvedInset {
  if (spacing === undefined) return ZERO
  if (typeof spacing === 'number') {
    return { top: spacing, right: spacing, bottom: spacing, left: spacing }
  }
  return {
    top: spacing.top ?? 0,
    right: spacing.right ?? 0,
    bottom: spacing.bottom ?? 0,
    left: spacing.left ?? 0,
  }
}

function resolveLength(value: Length | undefined, available: number): number | null {
  if (typeof value === 'number') return value
  if (value === 'fill') return available
  return null // 'auto' or unset — determined by content
}

function isAbsolute(node: SceneNode): boolean {
  return node.style?.position === 'absolute'
}

function marginOf(node: SceneNode): ResolvedInset {
  return resolveSpacing(node.style?.margin)
}

/**
 * Layout entry point. Returns the positioned tree rooted at the scene box.
 *
 * A root box with no declared size fills the scene, so backgrounds cover it and
 * absolute insets resolve against the full canvas. Declare `width: 'auto'`
 * explicitly to opt out and size the root to its content instead.
 */
export function layoutScene(scene: Scene, options: LayoutOptions): LayoutNode {
  const available: Size = { width: scene.width, height: scene.height }

  const rootNode: SceneNode =
    scene.root.type === 'box'
      ? {
          ...scene.root,
          style: {
            ...scene.root.style,
            width: scene.root.style?.width ?? 'fill',
            height: scene.root.style?.height ?? 'fill',
          },
        }
      : scene.root

  const root = measureNode(rootNode, available, options)
  arrangeNode(root, 0, 0, options)
  return root
}

function measureNode(node: SceneNode, available: Size, options: LayoutOptions): LayoutNode {
  switch (node.type) {
    case 'text':
      return measureText(node, available, options)
    case 'image':
      return measureImage(node, available, options)
    case 'box':
      return measureBox(node, available, options)
  }
}

function measureText(node: TextNode, available: Size, options: LayoutOptions): LayoutNode {
  const style = node.style
  const explicitWidth = resolveLength(style.width, available.width)
  const maxWidth = explicitWidth ?? available.width

  const lines = wrapText(node.text, style.font, options.measurer, {
    maxWidth,
    maxLines: style.maxLines,
    ellipsis: style.ellipsis,
    letterSpacing: style.letterSpacing,
  })

  const probe = options.measurer.measure('Hg', style.font)
  const lineHeight = lineHeightOf(style.font)
  const intrinsicWidth = lines.reduce((max, line) => Math.max(max, line.width), 0)
  const explicitHeight = resolveLength(style.height, available.height)

  return {
    node,
    rect: {
      x: 0,
      y: 0,
      width: explicitWidth ?? Math.min(intrinsicWidth, maxWidth),
      height: explicitHeight ?? lines.length * lineHeight,
    },
    lines,
    lineHeight,
    ascent: probe.ascent,
    descent: probe.descent,
    children: [],
  }
}

function measureImage(node: ImageNode, available: Size, options: LayoutOptions): LayoutNode {
  const style = node.style ?? {}
  const natural = options.intrinsicImageSize?.(node) ?? null

  let width = resolveLength(style.width, available.width)
  let height = resolveLength(style.height, available.height)

  // With one axis fixed and a natural size known, preserve the aspect ratio.
  if (width === null && height !== null && natural && natural.height > 0) {
    width = (natural.width / natural.height) * height
  } else if (height === null && width !== null && natural && natural.width > 0) {
    height = (natural.height / natural.width) * width
  }

  return {
    node,
    rect: {
      x: 0,
      y: 0,
      width: width ?? natural?.width ?? 0,
      height: height ?? natural?.height ?? 0,
    },
    children: [],
  }
}

function measureBox(node: BoxNode, available: Size, options: LayoutOptions): LayoutNode {
  const style = node.style ?? {}
  const padding = resolveSpacing(style.padding)
  const direction = style.direction ?? 'column'
  const gap = style.gap ?? 0
  const horizontal = direction === 'row'

  const explicitWidth = resolveLength(style.width, available.width)
  const explicitHeight = resolveLength(style.height, available.height)

  const innerAvailable: Size = {
    width: (explicitWidth ?? available.width) - padding.left - padding.right,
    height: (explicitHeight ?? available.height) - padding.top - padding.bottom,
  }

  const allChildren = node.children ?? []
  const flowChildren = allChildren.filter((child) => !isAbsolute(child))
  const absoluteChildren = allChildren.filter(isAbsolute)

  const mainAvailable = horizontal ? innerAvailable.width : innerAvailable.height
  const mainIsKnown = (horizontal ? explicitWidth : explicitHeight) !== null

  const isFillOnMain = (child: SceneNode) =>
    (horizontal ? child.style?.width : child.style?.height) === 'fill'

  // Pass 1: measure everything that is not `fill` on the main axis.
  const measured = new Map<SceneNode, LayoutNode>()
  let usedMain = 0

  for (const child of flowChildren) {
    if (isFillOnMain(child)) continue
    const margin = marginOf(child)
    const layout = measureNode(
      child,
      {
        width: innerAvailable.width - margin.left - margin.right,
        height: innerAvailable.height - margin.top - margin.bottom,
      },
      options,
    )
    measured.set(child, layout)
    usedMain += horizontal
      ? layout.rect.width + margin.left + margin.right
      : layout.rect.height + margin.top + margin.bottom
  }

  // Pass 2: split whatever is left between the `fill` children. When this box is
  // itself auto-sized there is no leftover to divide, so they behave as `auto`.
  const fillChildren = flowChildren.filter(isFillOnMain)
  if (fillChildren.length > 0) {
    const totalGap = gap * Math.max(0, flowChildren.length - 1)
    const leftover = mainIsKnown
      ? Math.max(0, mainAvailable - usedMain - totalGap) / fillChildren.length
      : null

    for (const child of fillChildren) {
      const margin = marginOf(child)
      const childAvailable: Size = {
        width: innerAvailable.width - margin.left - margin.right,
        height: innerAvailable.height - margin.top - margin.bottom,
      }

      if (leftover !== null) {
        if (horizontal) childAvailable.width = leftover - margin.left - margin.right
        else childAvailable.height = leftover - margin.top - margin.bottom
      }

      const layout = measureNode(child, childAvailable, options)

      if (leftover !== null) {
        if (horizontal) layout.rect.width = Math.max(0, leftover - margin.left - margin.right)
        else layout.rect.height = Math.max(0, leftover - margin.top - margin.bottom)
      }

      measured.set(child, layout)
      usedMain += horizontal
        ? layout.rect.width + margin.left + margin.right
        : layout.rect.height + margin.top + margin.bottom
    }
  }

  const orderedFlow = flowChildren.map((child) => measured.get(child)!)

  const contentMain = usedMain + gap * Math.max(0, flowChildren.length - 1)
  const contentCross = orderedFlow.reduce((max, layout) => {
    const margin = marginOf(layout.node)
    const cross = horizontal
      ? layout.rect.height + margin.top + margin.bottom
      : layout.rect.width + margin.left + margin.right
    return Math.max(max, cross)
  }, 0)

  const contentWidth = horizontal ? contentMain : contentCross
  const contentHeight = horizontal ? contentCross : contentMain

  const width = explicitWidth ?? contentWidth + padding.left + padding.right
  const height = explicitHeight ?? contentHeight + padding.top + padding.bottom

  // Absolute children resolve against the final content box, so they are
  // measured once it is known.
  const contentBox: Size = {
    width: width - padding.left - padding.right,
    height: height - padding.top - padding.bottom,
  }

  const absoluteLayouts = absoluteChildren.map((child) => {
    const inset = resolveSpacing(child.style?.inset)
    const hasBothX =
      child.style?.inset?.left !== undefined && child.style?.inset?.right !== undefined
    const hasBothY =
      child.style?.inset?.top !== undefined && child.style?.inset?.bottom !== undefined

    const childAvailable: Size = {
      width: hasBothX ? contentBox.width - inset.left - inset.right : contentBox.width,
      height: hasBothY ? contentBox.height - inset.top - inset.bottom : contentBox.height,
    }

    const layout = measureNode(child, childAvailable, options)

    // `inset` on both sides pins the size, mirroring CSS absolute positioning.
    if (hasBothX && child.style?.width === undefined) layout.rect.width = childAvailable.width
    if (hasBothY && child.style?.height === undefined) layout.rect.height = childAvailable.height

    return layout
  })

  // Preserve authored order so painting respects the intended stacking.
  const byNode = new Map<SceneNode, LayoutNode>()
  flowChildren.forEach((child, i) => byNode.set(child, orderedFlow[i]!))
  absoluteChildren.forEach((child, i) => byNode.set(child, absoluteLayouts[i]!))

  return {
    node,
    rect: { x: 0, y: 0, width, height },
    children: allChildren.map((child) => byNode.get(child)!),
  }
}

function arrangeNode(layout: LayoutNode, x: number, y: number, options: LayoutOptions): void {
  layout.rect.x = x
  layout.rect.y = y

  if (layout.node.type !== 'box') return

  const style = layout.node.style ?? {}
  const padding = resolveSpacing(style.padding)
  const direction = style.direction ?? 'column'
  const horizontal = direction === 'row'
  const gap = style.gap ?? 0
  const align: Align = style.align ?? 'start'
  const justify: Justify = style.justify ?? 'start'

  const contentX = x + padding.left
  const contentY = y + padding.top
  const innerWidth = layout.rect.width - padding.left - padding.right
  const innerHeight = layout.rect.height - padding.top - padding.bottom
  const innerMain = horizontal ? innerWidth : innerHeight
  const innerCross = horizontal ? innerHeight : innerWidth

  const flow = layout.children.filter((child) => !isAbsolute(child.node))

  const usedMain = flow.reduce((total, child) => {
    const margin = marginOf(child.node)
    return (
      total +
      (horizontal
        ? child.rect.width + margin.left + margin.right
        : child.rect.height + margin.top + margin.bottom)
    )
  }, 0)

  const totalGap = gap * Math.max(0, flow.length - 1)
  const free = Math.max(0, innerMain - usedMain - totalGap)

  let cursor = 0
  let between = gap

  switch (justify) {
    case 'center':
      cursor = free / 2
      break
    case 'end':
      cursor = free
      break
    case 'space-between':
      between = gap + (flow.length > 1 ? free / (flow.length - 1) : 0)
      break
    case 'space-around':
      cursor = flow.length > 0 ? free / (flow.length * 2) : 0
      between = gap + (flow.length > 0 ? free / flow.length : 0)
      break
    default:
      cursor = 0
  }

  for (const child of flow) {
    const margin = marginOf(child.node)
    const mainStart = horizontal ? margin.left : margin.top
    const crossStartMargin = horizontal ? margin.top : margin.left
    const crossEndMargin = horizontal ? margin.bottom : margin.right

    // `stretch` resizes the child's cross axis after measurement. For children
    // whose content depends on width (wrapping text) prefer `width: 'fill'`,
    // which is honoured during the measure pass instead.
    if (align === 'stretch') {
      const stretched = Math.max(0, innerCross - crossStartMargin - crossEndMargin)
      if (horizontal) child.rect.height = stretched
      else child.rect.width = stretched
    }

    const childCross = horizontal ? child.rect.height : child.rect.width
    const crossFree = innerCross - childCross - crossStartMargin - crossEndMargin

    let crossOffset = crossStartMargin
    if (align === 'center') crossOffset = crossStartMargin + crossFree / 2
    else if (align === 'end') crossOffset = crossStartMargin + crossFree

    const mainPos = cursor + mainStart
    const childX = horizontal ? contentX + mainPos : contentX + crossOffset
    const childY = horizontal ? contentY + crossOffset : contentY + mainPos

    arrangeNode(child, childX, childY, options)

    cursor +=
      (horizontal
        ? child.rect.width + margin.left + margin.right
        : child.rect.height + margin.top + margin.bottom) + between
  }

  for (const child of layout.children) {
    if (!isAbsolute(child.node)) continue

    const declared = child.node.style?.inset ?? {}
    const inset = resolveSpacing(declared)

    let childX = contentX
    let childY = contentY

    if (declared.left !== undefined) childX = contentX + inset.left
    else if (declared.right !== undefined)
      childX = contentX + innerWidth - inset.right - child.rect.width

    if (declared.top !== undefined) childY = contentY + inset.top
    else if (declared.bottom !== undefined)
      childY = contentY + innerHeight - inset.bottom - child.rect.height

    arrangeNode(child, childX, childY, options)
  }
}
