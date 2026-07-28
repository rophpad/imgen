/**
 * Getting the finished image to the user.
 *
 * This is where most "it works on my machine" bugs actually live. `<a download>`
 * is not a cross-platform save button:
 *
 *  - iOS Safari largely ignores `download` on `blob:` URLs and navigates instead;
 *    in an installed PWA it can do nothing at all.
 *  - In-app webviews (Instagram, Facebook, WhatsApp) block downloads outright.
 *  - Revoking the object URL in the same tick cancels the download that just
 *    started.
 *
 * So delivery is a capability ladder, not a single call, with the Web Share API
 * first because it is the only path that reaches the native "Save Image" sheet
 * on both iOS and Android.
 */

import { isInAppBrowser, isIOSLike, supportsClipboardImage, supportsFileShare } from './platform'

export type DeliveryMethod = 'share' | 'download' | 'clipboard' | 'longpress' | 'cancelled'

export interface DeliveryResult {
  method: DeliveryMethod
  ok: boolean
  reason?: string
}

export interface DeliverOptions {
  blob: Blob
  fileName: string
  /** Shown in the native share sheet. */
  title?: string
  text?: string
  url?: string
  /**
   * Show the long-press-to-save overlay when nothing else works. Defaults to
   * true — without it, in-app webviews have no way to save at all.
   */
  allowLongPressFallback?: boolean
  /** Copy shown above the image in the fallback overlay. */
  longPressMessage?: string
  closeLabel?: string
}

function toFile(blob: Blob, fileName: string): File {
  return new File([blob], fileName, { type: blob.type || 'image/png' })
}

/**
 * Native share sheet. On iOS this is the *only* reliable route to the camera
 * roll, and on Android it beats a download for sharing flows.
 *
 * Must be reached from a user gesture. A long `await` before this call can cost
 * the activation on WebKit, which surfaces as `NotAllowedError` — treated here
 * as "unavailable" so the ladder falls through rather than dead-ends.
 */
export async function shareImage(options: DeliverOptions): Promise<DeliveryResult> {
  const file = toFile(options.blob, options.fileName)

  if (!supportsFileShare([file])) {
    return { method: 'share', ok: false, reason: 'file sharing unsupported' }
  }

  try {
    await navigator.share({
      files: [file],
      title: options.title,
      text: options.text,
      url: options.url,
    })
    return { method: 'share', ok: true }
  } catch (error) {
    const name = (error as Error)?.name

    // The user dismissed the sheet. That is a completed interaction, not a
    // failure, so the caller must not fall through to a download.
    if (name === 'AbortError') return { method: 'cancelled', ok: true }

    return { method: 'share', ok: false, reason: name ?? 'share failed' }
  }
}

/** Classic download. Reliable on desktop and Android, unreliable on iOS. */
export function downloadImage(options: DeliverOptions): DeliveryResult {
  if (isIOSLike() || isInAppBrowser()) {
    return { method: 'download', ok: false, reason: 'downloads unsupported on this platform' }
  }

  try {
    const url = URL.createObjectURL(options.blob)
    const link = document.createElement('a')
    link.href = url
    link.download = options.fileName
    link.rel = 'noopener'
    link.style.display = 'none'

    document.body.appendChild(link)
    link.click()
    link.remove()

    // Never revoke synchronously: the download may not have started yet.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)

    return { method: 'download', ok: true }
  } catch (error) {
    return { method: 'download', ok: false, reason: (error as Error).message }
  }
}

export async function copyImageToClipboard(blob: Blob): Promise<DeliveryResult> {
  if (!supportsClipboardImage()) {
    return { method: 'clipboard', ok: false, reason: 'clipboard images unsupported' }
  }

  try {
    // Safari requires the ClipboardItem to be constructed synchronously with a
    // promise value; passing the resolved blob directly works everywhere.
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })])
    return { method: 'clipboard', ok: true }
  } catch (error) {
    return { method: 'clipboard', ok: false, reason: (error as Error).name }
  }
}

/**
 * Last resort: present the image full-screen so the user can long-press and
 * "Add to Photos". Ugly, but it is the only thing that works inside the
 * Instagram and Facebook webviews.
 *
 * Returns a dispose function.
 */
export function presentImageForSaving(
  blob: Blob,
  options: Partial<DeliverOptions> = {},
): () => void {
  const url = URL.createObjectURL(blob)

  const overlay = document.createElement('div')
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:2147483647',
    'display:flex',
    'flex-direction:column',
    'align-items:center',
    'justify-content:center',
    'gap:16px',
    'padding:24px',
    'background:rgba(0,0,0,.92)',
    '-webkit-backdrop-filter:blur(4px)',
    'backdrop-filter:blur(4px)',
  ].join(';')

  const message = document.createElement('p')
  message.textContent =
    options.longPressMessage ?? 'Press and hold the image, then choose "Save" or "Add to Photos".'
  message.style.cssText =
    'margin:0;color:#fff;font:500 15px/1.4 system-ui,sans-serif;text-align:center;max-width:32ch'

  const image = document.createElement('img')
  image.src = url
  image.alt = options.title ?? 'Generated image'
  // -webkit-touch-callout must stay enabled or long-press does nothing on iOS.
  image.style.cssText =
    'max-width:100%;max-height:70vh;border-radius:12px;-webkit-touch-callout:default;touch-action:manipulation'

  const close = document.createElement('button')
  close.type = 'button'
  close.textContent = options.closeLabel ?? 'Close'
  close.style.cssText =
    'padding:10px 24px;border:0;border-radius:9999px;background:#fff;color:#111;font:600 15px system-ui,sans-serif;cursor:pointer'

  const dispose = () => {
    overlay.remove()
    document.removeEventListener('keydown', onKeydown)
    URL.revokeObjectURL(url)
  }

  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') dispose()
  }

  close.addEventListener('click', dispose)
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) dispose()
  })
  document.addEventListener('keydown', onKeydown)

  overlay.append(message, image, close)
  document.body.appendChild(overlay)

  return dispose
}

/**
 * Runs the full ladder: share sheet → download → long-press overlay.
 *
 * Call this directly from a click handler, having rendered the blob beforehand
 * where possible, to keep the user activation intact for `navigator.share`.
 */
export async function deliverImage(options: DeliverOptions): Promise<DeliveryResult> {
  const shared = await shareImage(options)
  if (shared.ok) return shared

  const downloaded = downloadImage(options)
  if (downloaded.ok) return downloaded

  if (options.allowLongPressFallback ?? true) {
    presentImageForSaving(options.blob, options)
    return { method: 'longpress', ok: true }
  }

  return { method: 'download', ok: false, reason: downloaded.reason ?? shared.reason }
}
