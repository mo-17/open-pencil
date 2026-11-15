import { type Fill } from '@open-pencil/scene-graph'

const BLACK = { r: 0, g: 0, b: 0, a: 1 }

export function pngBytes(width = 1, height = 1): Uint8Array {
  const bytes = new Uint8Array(45)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  bytes[11] = 13
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  bytes.set([0x49, 0x45, 0x4e, 0x44], 37)
  return bytes
}

export function gifBytes(width = 1, height = 1): Uint8Array {
  const bytes = new Uint8Array(14)
  bytes.set(new TextEncoder().encode('GIF89a'))
  const view = new DataView(bytes.buffer)
  view.setUint16(6, width, true)
  view.setUint16(8, height, true)
  bytes[13] = 0x3b
  return bytes
}

export function jpegBytes(width = 1, height = 1): Uint8Array {
  const bytes = new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0,
    7,
    8,
    (height >>> 8) & 0xff,
    height & 0xff,
    (width >>> 8) & 0xff,
    width & 0xff,
    0xff,
    0xd9
  ])
  return bytes
}

export function webpBytes(width = 1, height = 1): Uint8Array {
  const bytes = new Uint8Array(30)
  const view = new DataView(bytes.buffer)
  bytes.set(new TextEncoder().encode('RIFF'))
  view.setUint32(4, 22, true)
  bytes.set(new TextEncoder().encode('WEBPVP8X'), 8)
  view.setUint32(16, 10, true)
  for (const [offset, value] of [
    [24, width - 1],
    [27, height - 1]
  ] as const) {
    bytes[offset] = value & 0xff
    bytes[offset + 1] = (value >>> 8) & 0xff
    bytes[offset + 2] = (value >>> 16) & 0xff
  }
  return bytes
}

export function imageFill(imageHash: string): Fill {
  return {
    type: 'IMAGE',
    color: BLACK,
    opacity: 1,
    visible: true,
    imageHash,
    imageScaleMode: 'FILL'
  }
}

export function patternFill(sourceNodeId: string): Fill {
  return {
    type: 'PATTERN',
    color: BLACK,
    opacity: 1,
    visible: true,
    sourceNodeId
  }
}
