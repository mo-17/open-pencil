import { onTestFinished } from 'bun:test'

import type { Canvas, CanvasKit, Paragraph, TypefaceFontProvider } from '@open-pencil/canvaskit'
import { asDouble } from '@open-pencil/test-support/doubles'

import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import { fontManager } from '#core/text/font/manager'
import type { TextLayout } from '#core/canvas/text'
export { asDouble }

export function asCanvas<T extends object>(double: T): Canvas & T {
  return asDouble<Canvas & T>(double)
}

export function asCanvasKit(double: object): CanvasKit {
  return asDouble<CanvasKit>(double)
}

export function asRenderer<T extends object>(double: T): SkiaRenderer & T {
  return asDouble<SkiaRenderer & T>(double)
}

/**
 * `Image.readPixels` is typed for every colour type CanvasKit supports, so an 8-bit RGBA
 * read still widens to `Float32Array | Uint8Array | null`. Renderer tests always ask for
 * `RGBA_8888`; this narrows that result and fails the test when the surface returned
 * nothing or a float buffer instead.
 */
export function expectRgbaPixels(
  pixels: Float32Array | Uint8Array | null,
  label = 'pixels'
): Uint8Array {
  if (pixels == null) {
    throw new Error(`${label} were expected to be read back`)
  }
  if (!(pixels instanceof Uint8Array)) {
    throw new TypeError(`${label} were expected to be 8-bit RGBA data`)
  }
  return pixels
}

/** Preserve the drawing and lifetime contract while keeping native paragraph stand-ins deterministic. */
export function textLayoutDouble<T extends object>(paragraph: T): TextLayout & T {
  return asDouble<TextLayout & T>({
    ...paragraph,
    draw(canvas: Canvas, x: number, y: number) {
      canvas.drawParagraph(asDouble<Paragraph>(paragraph), x, y)
    }
  })
}

/**
 * A font provider attached to the shared font manager for the running test, then detached and
 * deleted when the test ends. One left attached becomes the latest provider for `ck` and is
 * handed to later files in the same process instead of their own.
 */
export function attachFontProvider(ck: CanvasKit): TypefaceFontProvider {
  const provider = ck.TypefaceFontProvider.Make()
  fontManager.attachProvider(ck, provider)
  onTestFinished(() => {
    fontManager.detachProvider(provider)
    provider.delete()
  })
  return provider
}
