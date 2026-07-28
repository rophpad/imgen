/**
 * Scene IR — the declarative description of an image.
 *
 * A scene is plain, serialisable data: no DOM nodes, no CSS, no engine-specific
 * behaviour. That is what makes rendering identical on every platform, testable
 * without a browser, and re-renderable on a server later.
 */

/** `auto` = intrinsic size, `fill` = consume the space the parent has left. */
export type Length = number | 'auto' | 'fill'

export interface Inset {
  top?: number
  right?: number
  bottom?: number
  left?: number
}

/** A single number applies to all four sides. */
export type Spacing = number | Inset

export interface FontSpec {
  family: string
  size: number
  weight?: number
  style?: 'normal' | 'italic'
  /** Multiplier applied to `size`. Defaults to 1.25. */
  lineHeight?: number
  /** Families tried when `family` is unavailable. */
  fallback?: string[]
}

export interface Shadow {
  color: string
  blur?: number
  offsetX?: number
  offsetY?: number
}

export interface Border {
  color: string
  width: number
}

export interface LinearGradient {
  type: 'linear'
  /** Degrees, clockwise, 0 = left-to-right. */
  angle: number
  stops: { offset: number; color: string }[]
}

export type Paint = string | LinearGradient

export type Direction = 'row' | 'column'
export type Align = 'start' | 'center' | 'end' | 'stretch'
export type Justify = 'start' | 'center' | 'end' | 'space-between' | 'space-around'
export type Fit = 'cover' | 'contain' | 'fill'
export type TextAlign = 'left' | 'center' | 'right'

export interface CommonStyle {
  width?: Length
  height?: Length
  margin?: Spacing
  /** `absolute` takes the node out of flow and positions it with `inset`. */
  position?: 'flow' | 'absolute'
  inset?: Inset
  /** 0–1. Multiplied with any inherited opacity. */
  opacity?: number
  shadow?: Shadow
  radius?: number
  /** Degrees, applied about the node's centre at paint time. Does not affect layout. */
  rotate?: number
}

export interface BoxStyle extends CommonStyle {
  padding?: Spacing
  direction?: Direction
  gap?: number
  align?: Align
  justify?: Justify
  background?: Paint
  border?: Border
  /** Clip children to the (rounded) box. Defaults to false. */
  clip?: boolean
}

export interface TextStyle extends CommonStyle {
  font: FontSpec
  color?: Paint
  align?: TextAlign
  /** Truncate after this many lines. */
  maxLines?: number
  /** Append an ellipsis when truncated by `maxLines`. Defaults to true. */
  ellipsis?: boolean
  letterSpacing?: number
}

export interface ImageStyle extends CommonStyle {
  /** Defaults to `cover`. */
  fit?: Fit
  border?: Border
}

/**
 * Where the pixels come from. The `{ webp, png }` form lets a scene carry both
 * encodings and have the loader pick one from probed support rather than from a
 * user-agent guess.
 */
export type ImageSource =
  | string
  | { webp?: string; png?: string; jpeg?: string; src?: string }
  | Blob
  | ImageBitmap
  | HTMLImageElement

export interface BoxNode {
  type: 'box'
  style?: BoxStyle
  children?: SceneNode[]
}

export interface TextNode {
  type: 'text'
  text: string
  style: TextStyle
}

export interface ImageNode {
  type: 'image'
  src: ImageSource
  style?: ImageStyle
}

export type SceneNode = BoxNode | TextNode | ImageNode

export interface Scene {
  /** Logical size. The output is this multiplied by the render scale. */
  width: number
  height: number
  background?: Paint
  root: SceneNode
}

export interface Size {
  width: number
  height: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export type Drawable = ImageBitmap | HTMLImageElement

/** Everything the painter needs that could not be derived from the scene alone. */
export interface ResolvedAssets {
  images: Map<ImageNode, Drawable>
  fonts: FontLoadReport[]
  /** Non-fatal problems worth surfacing (font substitution, tainting risk…). */
  warnings: string[]
}

export interface FontLoadReport {
  family: string
  weight: number
  style: string
  size: number
  loaded: boolean
  /**
   * True when the family measurably did not take effect and the browser
   * substituted something else. A successful `loaded` with `substituted: true`
   * means the face resolved but is not the font you asked for.
   */
  substituted: boolean
}
