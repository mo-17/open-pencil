import { describe, expect, test } from 'bun:test'

import { encodeNativeFigBuildPayload } from '#core/io/formats/fig/native-payload'

const document = {
  schemaDeflated: new Uint8Array([1, 2]),
  kiwiData: new Uint8Array([3, 4]),
  thumbnailPng: new Uint8Array([5]),
  metaJson: '{}',
  images: [{ name: 'images/icon', data: new Uint8Array([6, 7]) }],
  figKiwiVersion: 77
}

describe('native .fig compression envelope', () => {
  test.each([3, -5, 22])(
    'carries compression level %s without changing document bytes',
    (compressionLevel) => {
      const legacy = encodeNativeFigBuildPayload(document)
      const extended = encodeNativeFigBuildPayload({ ...document, compressionLevel })
      expect(new DataView(legacy.buffer).getUint32(8, true)).toBe(1)
      expect(new DataView(extended.buffer).getUint32(8, true)).toBe(2)
      expect(new DataView(extended.buffer).getInt32(40, true)).toBe(compressionLevel)
      expect(extended.subarray(44)).toEqual(legacy.subarray(40))
    }
  )
  test.each([Number.NaN, Infinity, -131073, 23, 1.5])(
    'refuses invalid compression level %s',
    (compressionLevel) => {
      expect(() => encodeNativeFigBuildPayload({ ...document, compressionLevel })).toThrow(
        'compression level'
      )
    }
  )
})
