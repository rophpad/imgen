/**
 * Authoring helpers for hand-written scenes.
 *
 * The raw IR is a fine compilation target but a tedious thing to type: every
 * node needs `type`, every style needs a nested `style` key, and `direction`
 * and `position` are repeated constantly. These builders remove that noise
 * without adding a layer — they return plain IR nodes, so anything accepting a
 * `SceneNode` accepts them.
 */

import type {
  BoxNode,
  BoxStyle,
  FontSpec,
  ImageNode,
  ImageSource,
  ImageStyle,
  Inset,
  Justify,
  Paint,
  SceneNode,
  TextNode,
  TextStyle,
} from './types'

/** `'between'` / `'around'` are accepted alongside the CSS-length spellings. */
type JustifyShorthand = Justify | 'between' | 'around'

type BoxOptions = Omit<BoxStyle, 'position' | 'inset' | 'justify' | 'direction'> & {
  /** Shorthand for `position: 'absolute'` plus `inset`. */
  abs?: Inset
  justify?: JustifyShorthand
}

type LeafOptions<T> = Omit<T, 'position' | 'inset'> & { abs?: Inset }

function expandJustify(justify?: JustifyShorthand): Justify | undefined {
  if (justify === 'between') return 'space-between'
  if (justify === 'around') return 'space-around'
  return justify
}

/** Lifts `abs` out of the options and expands it into IR positioning fields. */
function splitAbs<T extends { abs?: Inset }>(options: T) {
  const { abs, ...rest } = options
  return {
    rest,
    position: abs ? ({ position: 'absolute', inset: abs } as const) : {},
  }
}

function boxStyle(options: BoxOptions, direction?: 'row' | 'column'): BoxStyle {
  const { rest, position } = splitAbs(options)
  const { justify, ...style } = rest

  return {
    ...style,
    ...position,
    ...(direction ? { direction } : {}),
    ...(justify ? { justify: expandJustify(justify) } : {}),
  }
}

function normalise<T>(a?: T | SceneNode[], b?: SceneNode[]): { options: T; children: SceneNode[] } {
  if (Array.isArray(a)) return { options: {} as T, children: a }
  return { options: (a ?? {}) as T, children: b ?? [] }
}

/** A container. Defaults to the IR default direction (`column`). */
export function box(children: SceneNode[]): BoxNode
export function box(options: BoxOptions, children?: SceneNode[]): BoxNode
export function box(a?: BoxOptions | SceneNode[], b?: SceneNode[]): BoxNode {
  const { options, children } = normalise<BoxOptions>(a, b)
  return { type: 'box', style: boxStyle(options), children }
}

/** A vertical stack. */
export function col(children: SceneNode[]): BoxNode
export function col(options: BoxOptions, children?: SceneNode[]): BoxNode
export function col(a?: BoxOptions | SceneNode[], b?: SceneNode[]): BoxNode {
  const { options, children } = normalise<BoxOptions>(a, b)
  return { type: 'box', style: boxStyle(options, 'column'), children }
}

/** A horizontal stack. */
export function row(children: SceneNode[]): BoxNode
export function row(options: BoxOptions, children?: SceneNode[]): BoxNode
export function row(a?: BoxOptions | SceneNode[], b?: SceneNode[]): BoxNode {
  const { options, children } = normalise<BoxOptions>(a, b)
  return { type: 'box', style: boxStyle(options, 'row'), children }
}

export function txt(text: string, options: LeafOptions<TextStyle>): TextNode {
  const { rest, position } = splitAbs(options)
  return { type: 'text', text, style: { ...rest, ...position } as TextStyle }
}

export function img(src: ImageSource, options: LeafOptions<ImageStyle> = {}): ImageNode {
  const { rest, position } = splitAbs(options)
  return { type: 'image', src, style: { ...rest, ...position } }
}

/** Fills the parent — the common case for a full-bleed background image. */
export const FILL_PARENT: Inset = { top: 0, right: 0, bottom: 0, left: 0 }

/**
 * Builds a `FontSpec` from a size and a *line box height* in pixels, which is
 * how design systems (and Tailwind's `text-*` scale) express leading. The IR
 * stores a ratio, so this saves doing the division by hand at every call site.
 */
export function font(spec: {
  family: string
  size: number
  /** Line box height in px. Defaults to 1.25 × size. */
  leading?: number
  weight?: number
  style?: 'normal' | 'italic'
  fallback?: string[]
}): FontSpec {
  const { leading, ...rest } = spec
  return {
    ...rest,
    ...(leading ? { lineHeight: leading / spec.size } : {}),
  }
}

export interface ThemeSpec<F extends Record<string, FontSpec>, C extends Record<string, Paint>> {
  fonts: F
  colors: C
}

export interface Theme<F extends Record<string, FontSpec>, C extends Record<string, Paint>> {
  fonts: F
  colors: C
  /**
   * `txt` bound to the theme: `font` and `color` take token names instead of
   * values, so a typo is a type error rather than a silently wrong colour.
   */
  text(
    text: string,
    options: Omit<LeafOptions<TextStyle>, 'font' | 'color'> & {
      font: keyof F & string
      color?: keyof C & string
    },
  ): TextNode
}

/**
 * Names the fonts and colours a scene uses once, so scenes reference tokens
 * rather than repeating hex values and font specs at every node.
 *
 * The generics keep the *value* types of the spec, so `theme.colors.primary`
 * stays a `string` rather than widening to `Paint` — which matters when feeding
 * it somewhere that needs a colour specifically, like a gradient stop.
 */
export function defineTheme<F extends Record<string, FontSpec>, C extends Record<string, Paint>>(
  spec: ThemeSpec<F, C>,
): Theme<F, C> {
  return {
    fonts: spec.fonts,
    colors: spec.colors,
    text(text, options) {
      const { font: fontToken, color: colorToken, ...rest } = options
      // Both tokens are constrained to `keyof`, so the lookups cannot miss;
      // the assertions only satisfy noUncheckedIndexedAccess.
      return txt(text, {
        ...rest,
        font: spec.fonts[fontToken]!,
        ...(colorToken ? { color: spec.colors[colorToken]! } : {}),
      })
    },
  }
}
