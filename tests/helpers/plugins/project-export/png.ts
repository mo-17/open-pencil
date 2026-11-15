import { expect } from 'bun:test'

import { unzlibSync } from 'fflate'

const decoder = new TextDecoder()
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function readUint32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0)
}

function pngCrc32(type: Uint8Array, data: Uint8Array): number {
  let crc = 0xffffffff
  for (const bytes of [type, data]) {
    for (const byte of bytes) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit += 1) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
      }
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function concatenateBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0))
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

export function decodeGeneratedRgbaPNG(bytes: Uint8Array): { width: number; height: number } {
  expect(bytes.subarray(0, PNG_SIGNATURE.byteLength)).toEqual(PNG_SIGNATURE)
  const imageData: Uint8Array[] = []
  let width = 0
  let height = 0
  let offset = PNG_SIGNATURE.byteLength
  let sawHeader = false
  let sawEnd = false
  while (offset < bytes.byteLength) {
    const length = readUint32(bytes, offset)
    const type = bytes.subarray(offset + 4, offset + 8)
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    const expectedCrc = readUint32(bytes, offset + 8 + length)
    expect(pngCrc32(type, data)).toBe(expectedCrc)
    const typeName = decoder.decode(type)
    if (typeName === 'IHDR') {
      expect(sawHeader).toBe(false)
      expect(length).toBe(13)
      width = readUint32(data, 0)
      height = readUint32(data, 4)
      expect([...data.subarray(8)]).toEqual([8, 6, 0, 0, 0])
      sawHeader = true
    } else if (typeName === 'IDAT') {
      imageData.push(data)
    } else if (typeName === 'IEND') {
      expect(length).toBe(0)
      sawEnd = true
    }
    offset += length + 12
  }
  expect(offset).toBe(bytes.byteLength)
  expect(sawHeader).toBe(true)
  expect(sawEnd).toBe(true)
  const pixels = unzlibSync(concatenateBytes(imageData))
  const rowBytes = width * 4 + 1
  expect(pixels.byteLength).toBe(rowBytes * height)
  for (let y = 0; y < height; y += 1) expect(pixels[y * rowBytes]).toBe(0)
  return { width, height }
}
