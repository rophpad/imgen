/**
 * Capability and environment probes.
 *
 * Rule: prefer feature detection. User-agent sniffing appears only where the
 * behaviour genuinely cannot be probed — canvas memory ceilings and in-app
 * webview quirks have no feature test.
 */

const ua = () => (typeof navigator === 'undefined' ? '' : navigator.userAgent)

/**
 * iOS proper, plus iPadOS which reports itself as a Mac. Used for canvas budget
 * and share-sheet decisions, never for image format choice (probe that instead).
 */
export function isIOSLike(): boolean {
  if (typeof navigator === 'undefined') return false
  const agent = ua()
  return (
    /iPad|iPhone|iPod/i.test(agent) ||
    (/Macintosh/i.test(agent) && (navigator.maxTouchPoints ?? 0) > 1)
  )
}

export function isSafari(): boolean {
  const agent = ua()
  return /^((?!chrome|android|crios|fxios).)*safari/i.test(agent)
}

/**
 * Embedded webviews (Instagram, Facebook, WhatsApp, TikTok, LinkedIn…).
 * These block downloads and often the share sheet, so the delivery ladder needs
 * to fall through to "long-press this image" there.
 */
export function isInAppBrowser(): boolean {
  const agent = ua()
  return /FBAN|FBAV|FB_IAB|Instagram|Line\/|Twitter|TikTok|LinkedInApp|MicroMessenger|WhatsApp/i.test(
    agent,
  )
}

/** Installed PWA. iOS standalone mode is where `<a download>` is most broken. */
export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false
  const iosStandalone = (navigator as { standalone?: boolean }).standalone === true
  return iosStandalone || window.matchMedia?.('(display-mode: standalone)').matches === true
}

export function supportsOffscreenCanvas(): boolean {
  return typeof OffscreenCanvas !== 'undefined'
}

export function supportsImageBitmap(): boolean {
  return typeof createImageBitmap === 'function'
}

export function supportsFileShare(files: File[]): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false
  try {
    return navigator.canShare({ files })
  } catch {
    return false
  }
}

export function supportsClipboardImage(): boolean {
  return (
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function'
  )
}

/**
 * Total canvas area a platform will actually back with memory. Exceeding it
 * yields a blank canvas with no thrown error, which is the worst possible
 * failure mode, so we clamp instead of finding out.
 *
 * WebKit caps at 16.7M device pixels (and lower on memory-constrained devices);
 * Chrome and Firefox are far more generous.
 */
export function maxCanvasArea(): number {
  if (isIOSLike() || isSafari()) return 16_777_216
  return 268_435_456
}

let webpSupport: Promise<boolean> | null = null

/**
 * Probes WebP *decoding*, which is what matters here.
 *
 * Note the common mistake: `canvas.toDataURL('image/webp')` tests the *encoder*
 * and reports false on browsers that decode WebP perfectly well.
 */
export function supportsWebP(): Promise<boolean> {
  if (webpSupport) return webpSupport

  const pixel = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='

  webpSupport = new Promise<boolean>((resolve) => {
    if (typeof Image === 'undefined') return resolve(false)
    const img = new Image()
    img.onload = () => resolve(img.width > 0 && img.height > 0)
    img.onerror = () => resolve(false)
    img.src = pixel
  })

  return webpSupport
}
