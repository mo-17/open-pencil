import type { Surface } from 'canvaskit-wasm'

import type { SkiaRenderer } from '#core/canvas/renderer'

import { TILE_DEVICE_SIZE } from './geometry'

export class TileSurfacePool {
  private readonly available: Surface[] = []

  acquire(renderer: SkiaRenderer): Surface | null {
    const available = this.available.pop()
    if (available) return available
    try {
      return renderer.surface.makeSurface({
        width: TILE_DEVICE_SIZE,
        height: TILE_DEVICE_SIZE,
        colorType: renderer.ck.ColorType.RGBA_8888,
        alphaType: renderer.ck.AlphaType.Premul,
        colorSpace: renderer.ck.ColorSpace.SRGB
      })
    } catch (error) {
      console.warn('Tile surface allocation failed; drawing the current scene directly', error)
      return null
    }
  }

  release(surface: Surface): void {
    this.available.push(surface)
  }

  clear(): void {
    for (const surface of this.available) surface.delete()
    this.available.length = 0
  }

  size(): number {
    return this.available.length
  }
}
