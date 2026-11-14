import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import type { CanvasKit, TypefaceFontProvider } from '@open-pencil/canvaskit'
import { FontManager, fontManager } from '@open-pencil/core/text'
import { SceneGraph } from '@open-pencil/scene-graph'

import { isTextPictureCurrent } from '#core/canvas/renderer/fonts'
import { nodeFontReadiness } from '#core/canvas/text'
import { FontManager, fontManager } from '#core/text/font/manager'
import { fontFaceDemand, fontResolver } from '#core/text/resolver'
import { WEB_FONT_PROVIDER_IDS } from '#core/text/web-font/resolver'

import { asDouble } from '@open-pencil/test-support/doubles'

const bundledFetchRestorers: Array<() => void> = []
afterEach(() => {
  for (const restore of bundledFetchRestorers.splice(0)) restore()
})

function withoutBundledFonts(manager: FontManager): void {
  const fetch = spyOn(manager, 'fetchBundledFont').mockResolvedValue(null)
  bundledFetchRestorers.push(() => fetch.mockRestore())
}

function offlineFontManager(): FontManager {
  const manager = new FontManager()
  manager.setOnlineFontProviders(
    Object.fromEntries(WEB_FONT_PROVIDER_IDS.map((provider) => [provider, false]))
  )
  return manager
}

function pageId(graph: SceneGraph): string {
  return graph.getPages()[0].id
}

describe('font lifecycle', () => {
  test('advances generation only for provider epochs and unique registrations', async () => {
    const manager = offlineFontManager()
    const registrations: string[] = []
    const provider = asDouble<TypefaceFontProvider>({
      registerFont(_data: ArrayBuffer, family: string) {
        registrations.push(family)
      }
    })
    const data = new ArrayBuffer(12)

    expect(manager.generation()).toBe(0)
    manager.attachProvider({} as CanvasKit, provider)
    const providerGeneration = manager.generation()
    await manager.markLoaded('Generation Test', 'Regular', data)
    const registrationGeneration = manager.generation()
    await manager.markLoaded('Generation Test', 'Regular', data)

    expect(providerGeneration).toBeGreaterThan(0)
    expect(registrationGeneration).toBeGreaterThan(providerGeneration)
    expect(manager.generation()).toBe(registrationGeneration)
    expect(registrations).toEqual(['Generation Test'])
  })

  test('snapshots primary and supplemental face data without exposing retained buffers', () => {
    const manager = offlineFontManager()
    const latin = Uint8Array.from([0, 1, 0, 0, 1, 2, 3, 4]).buffer
    const cjk = Uint8Array.from([0, 1, 0, 0, 5, 6, 7, 8]).buffer

    manager.markLoaded('Shard Snapshot', 'Regular', latin)
    manager.markLoaded('Shard Snapshot', 'Regular', cjk)
    const snapshot = manager.loadedDataShards('Shard Snapshot', 'Regular')

    expect(snapshot).toHaveLength(2)
    expect(snapshot).not.toContain(latin)
    expect(snapshot).not.toContain(cjk)
    new Uint8Array(snapshot[0])[4] = 99
    expect(new Uint8Array(manager.loadedDataShards('Shard Snapshot', 'Regular')[0])[4]).toBe(5)
  })

  test('does not report a font as loaded when CanvasKit rejects its bytes', () => {
    const manager = offlineFontManager()
    const provider = asDouble<TypefaceFontProvider>({
      registerFont() {
        throw new Error('invalid font bytes')
      }
    })

    manager.attachProvider({} as CanvasKit, provider)
    const generationBeforeLoad = manager.generation()
    manager.markLoaded('Rejected Font', 'Regular', new ArrayBuffer(12))

    expect(manager.isStyleLoaded('Rejected Font', 'Regular')).toBe(false)
    expect(manager.generation()).toBe(generationBeforeLoad)
  })

  test('does not treat retained bytes as loaded after a provider rejects replay', async () => {
    const manager = offlineFontManager()
    const data = new ArrayBuffer(12)
    const provider = asDouble<TypefaceFontProvider>({
      registerFont() {
        throw new Error('invalid retained font bytes')
      }
    })

    manager.markLoaded('Rejected Retained Font', 'Regular', data)
    expect(manager.isStyleLoaded('Rejected Retained Font', 'Regular')).toBe(true)

    manager.attachProvider({} as CanvasKit, provider)
    const generationAfterAttach = manager.generation()
    manager.setOnlineFontProviders({ google: false, fontsource: false })

    expect(manager.isStyleLoaded('Rejected Retained Font', 'Regular')).toBe(false)
    await expect(manager.loadLocalFont('Rejected Retained Font', 'Regular')).resolves.toBeNull()
    await expect(manager.loadFont('Rejected Retained Font', 'Regular')).resolves.toBeNull()
    expect(manager.generation()).toBe(generationAfterAttach)
  })

  test('requires every active provider to accept a retained face', () => {
    const manager = offlineFontManager()
    const accepting = asDouble<TypefaceFontProvider>({ registerFont: () => undefined })
    const rejecting = asDouble<TypefaceFontProvider>({
      registerFont() {
        throw new Error('provider rejected font')
      }
    })

    manager.attachProvider({} as CanvasKit, accepting)
    manager.markLoaded('Shared Canvas Font', 'Regular', new ArrayBuffer(12))
    expect(manager.isStyleLoaded('Shared Canvas Font', 'Regular')).toBe(true)

    manager.attachProvider({} as CanvasKit, rejecting)
    expect(manager.isStyleLoaded('Shared Canvas Font', 'Regular')).toBe(false)

    manager.detachProvider(rejecting)
    expect(manager.isStyleLoaded('Shared Canvas Font', 'Regular')).toBe(true)
  })

  test('does not persist or advance coverage for a remote face rejected by CanvasKit', async () => {
    const manager = offlineFontManager()
    const data = new ArrayBuffer(12)
    const rejecting = asDouble<TypefaceFontProvider>({
      registerFont() {
        throw new Error('invalid remote font bytes')
      }
    })
    let cacheWrites = 0
    const webFonts = Reflect.get(manager, 'webFonts') as {
      fetchFont: () => Promise<{ buffers: ArrayBuffer[]; provider: 'google' }>
    }
    webFonts.fetchFont = async () => ({ buffers: [data], provider: 'google' })
    manager.setDownloadedFontCache({
      async read() {
        return null
      },
      async write() {
        cacheWrites++
      }
    })
    manager.attachProvider({} as CanvasKit, rejecting)

    await expect(
      manager.loadRemoteFont('Rejected Remote Font', 'Regular', 'ABC')
    ).resolves.toBeNull()
    expect(manager.isStyleLoaded('Rejected Remote Font', 'Regular')).toBe(false)
    expect(manager.remoteStyleNeedsCoverage('Rejected Remote Font', 'Regular', ['A'])).toBe(false)
    expect(cacheWrites).toBe(0)

    manager.detachProvider(rejecting)
    manager.attachProvider(
      {} as CanvasKit,
      asDouble<TypefaceFontProvider>({ registerFont: () => undefined })
    )
    await expect(manager.loadRemoteFont('Rejected Remote Font', 'Regular', 'ABC')).resolves.toBe(
      data
    )
    expect(manager.isStyleLoaded('Rejected Remote Font', 'Regular')).toBe(true)
    expect(cacheWrites).toBe(1)
  })

  test('keeps cumulative subset registrations under the source family', async () => {
    const manager = offlineFontManager()
    const registrations: Array<{ family: string; data: ArrayBuffer }> = []
    const provider = asDouble<TypefaceFontProvider>({
      registerFont(data: ArrayBuffer, family: string) {
        registrations.push({ data, family })
      }
    })

    manager.attachProvider({} as CanvasKit, provider)
    await manager.markLoaded('Subset Font', 'Regular', new ArrayBuffer(8))
    const firstGeneration = manager.generation()
    const replacement = new ArrayBuffer(12)
    await manager.markLoaded('Subset Font', 'Regular', replacement)

    // CanvasKit draws from the first file registered under a name, which is the replaced one,
    // and picks between files under one name by the weight each declares, so the name the
    // style draws under holds the replacement alone.
    const drawn = manager.renderFamily('Subset Font', 'Regular')
    expect(drawn).not.toBe('Subset Font')
    expect(manager.generation()).toBeGreaterThan(firstGeneration)
    expect(registrations.filter(({ family }) => family === drawn).map(({ data }) => data)).toEqual([
      replacement
    ])
  })

  test('deduplicates concurrent host loads and byte-identical buffers', async () => {
    const manager = offlineFontManager()
    const registrations: string[] = []
    const provider = asDouble<TypefaceFontProvider>({
      registerFont(_data: ArrayBuffer, family: string) {
        registrations.push(family)
      }
    })
    let hostLoads = 0

    manager.attachProvider({} as CanvasKit, provider)
    manager.setHostFontLoader(async () => {
      hostLoads++
      await Promise.resolve()
      return Uint8Array.from([0, 1, 0, 0, 7, 8, 9, 10]).buffer
    })

    await Promise.all(
      Array.from({ length: 20 }, () => manager.loadFont('Bounded Host Font', 'Regular'))
    )
    manager.markLoaded(
      'Bounded Host Font',
      'Regular',
      Uint8Array.from([0, 1, 0, 0, 7, 8, 9, 10]).buffer
    )

    expect(hostLoads).toBe(1)
    expect(registrations).toEqual(['Bounded Host Font'])
    expect(manager.retainedDataCount('Bounded Host Font')).toBe(1)
  })

  test('restores an imported full face before a same-named system font', async () => {
    const manager = offlineFontManager()
    const imported = Uint8Array.from([0, 1, 0, 0, 7, 7, 7, 7]).buffer
    const system = Uint8Array.from([0, 1, 0, 0, 9, 9, 9, 9]).buffer
    let hostLoads = 0
    manager.setDownloadedFontCache({
      async read() {
        return null
      },
      async readImported(family, style) {
        expect([family, style]).toEqual(['Conflicting Face', 'Regular'])
        return imported
      },
      async write() {
        throw new Error('Unexpected cache write')
      }
    })
    manager.setHostFontLoader(async () => {
      hostLoads++
      return system
    })

    await expect(manager.loadFont('Conflicting Face', 'Regular')).resolves.toBe(imported)
    expect(hostLoads).toBe(0)
    expect(new Uint8Array(manager.loadedData('Conflicting Face', 'Regular') ?? [])).toEqual(
      new Uint8Array(imported)
    )
  })

  test('production resolver selects an imported face before the same-named system face', async () => {
    const family = 'Production Resolver Imported Priority'
    const imported = Uint8Array.from([0, 1, 0, 0, 4, 4, 4, 4]).buffer
    const system = Uint8Array.from([0, 1, 0, 0, 8, 8, 8, 8]).buffer
    const demand = fontFaceDemand(family, 'Regular')
    let hostLoads = 0
    let remoteCacheReads = 0

    fontManager.setDownloadedFontCache({
      async read() {
        remoteCacheReads++
        return null
      },
      async readImported() {
        return imported
      },
      async write() {
        throw new Error('Unexpected cache write')
      }
    })
    fontManager.setHostFontLoader(async () => {
      hostLoads++
      return system
    })
    fontResolver.reset(demand)

    try {
      await expect(fontResolver.demand(demand)).resolves.toMatchObject({
        state: 'loaded',
        source: 'imported'
      })
      expect(hostLoads).toBe(0)
      expect(remoteCacheReads).toBe(0)
      expect(new Uint8Array(fontManager.loadedData(family, 'Regular') ?? [])).toEqual(
        new Uint8Array(imported)
      )
    } finally {
      fontResolver.reset(demand)
      fontManager.setDownloadedFontCache(null)
      fontManager.setHostFontLoader(null)
    }
  })

  test('resolves twenty Simplified Chinese fallback requests after one host probe', async () => {
    const manager = offlineFontManager()
    withoutBundledFonts(manager)
    const registrations: string[] = []
    const provider = asDouble<TypefaceFontProvider>({
      registerFont(_data: ArrayBuffer, family: string) {
        registrations.push(family)
      }
    })
    let hostLoads = 0

    manager.attachProvider({} as CanvasKit, provider)
    manager.setFallbackUserAgent('Mozilla/5.0 (Macintosh)')
    manager.setHostFontLoader(async (family) => {
      hostLoads++
      return family === 'PingFang SC' ? Uint8Array.from([0, 1, 0, 0, 11, 12, 13, 14]).buffer : null
    })

    const results = []
    for (let index = 0; index < 20; index++) {
      results.push(await manager.ensureFallbackPack(['cjk-sc']))
    }

    expect(results.every((result) => result['cjk-sc']?.[0] === 'PingFang SC')).toBe(true)
    expect(hostLoads).toBe(1)
    expect(registrations).toEqual(['PingFang SC'])
    expect(manager.retainedDataCount('PingFang SC')).toBe(1)
  })

  test('resolves Simplified Chinese and Korean through independent single flights', async () => {
    const manager = offlineFontManager()
    withoutBundledFonts(manager)
    const loadedFamilies: string[] = []
    const fontData = Uint8Array.from([0, 1, 0, 0, 17, 18, 19, 20]).buffer

    manager.setFallbackUserAgent('Mozilla/5.0 (Macintosh)')
    manager.setHostFontLoader(async (family) => {
      loadedFamilies.push(family)
      return family === 'PingFang SC' || family === 'Apple SD Gothic Neo' ? fontData : null
    })

    const simplified = await manager.ensureFallbackPack(['cjk-sc'])
    const korean = await manager.ensureFallbackPack(['cjk-kr'])

    expect(simplified['cjk-sc']).toEqual(['PingFang SC'])
    expect(korean['cjk-kr']).toEqual(['Apple SD Gothic Neo'])
    expect(loadedFamilies).toEqual(['PingFang SC', 'Apple SD Gothic Neo'])
    expect(manager.getCJKFallbackFamilies()).toEqual(['PingFang SC', 'Apple SD Gothic Neo'])
  })

  test('finishes a missing remote coverage extension without recursive retries', async () => {
    const manager = offlineFontManager()
    const data = Uint8Array.from([0, 1, 0, 0, 21, 22, 23, 24]).buffer
    const remoteCoverage = Reflect.get(manager, 'remoteCoverage') as Map<string, Set<string>>
    let remoteLoads = 0

    await manager.markLoaded('Remote Subset', 'Regular', data)
    remoteCoverage.set('Remote Subset|Regular', new Set('A'))
    Reflect.set(manager, 'loadRemoteFont', async () => {
      remoteLoads++
      return null
    })

    await expect(manager.loadFont('Remote Subset', 'Regular', '中')).resolves.toBe(data)
    expect(remoteLoads).toBe(1)
  })

  test('retries failed host loads instead of caching a transient null result', async () => {
    const manager = offlineFontManager()
    const data = Uint8Array.from([0, 1, 0, 0, 25, 26, 27, 28]).buffer
    let hostLoads = 0

    manager.setOnlineFontProviders({ google: false, fontsource: false })
    manager.setHostFontLoader(async () => {
      hostLoads++
      if (hostLoads === 1) throw new Error('temporary font IPC failure')
      return data
    })

    await expect(manager.loadFont('Retryable Host Font', 'Regular')).resolves.toBeNull()
    await expect(manager.loadFont('Retryable Host Font', 'Regular')).resolves.toBe(data)
    expect(hostLoads).toBe(2)
  })

  test('retries an unresolved fallback script after its sources become available', async () => {
    const manager = offlineFontManager()
    const data = Uint8Array.from([0, 1, 0, 0, 29, 30, 31, 32]).buffer
    let koreanAvailable = false

    manager.setFallbackUserAgent('Mozilla/5.0 (Macintosh)')
    manager.setHostFontLoader(async (family) =>
      koreanAvailable && family === 'Apple SD Gothic Neo' ? data : null
    )
    manager.loadFont = async () => null

    await expect(manager.ensureFallbackPack(['cjk-kr'])).resolves.toEqual({
      'cjk-kr': []
    })
    koreanAvailable = true
    await expect(manager.ensureFallbackPack(['cjk-kr'])).resolves.toEqual({
      'cjk-kr': ['Apple SD Gothic Neo']
    })
  })

  test('lets a caller abort without duplicating or cancelling the shared host load', async () => {
    const manager = offlineFontManager()
    const controller = new AbortController()
    let releaseHostLoad: ((data: ArrayBuffer) => void) | undefined
    let hostLoads = 0

    manager.setHostFontLoader(
      () =>
        new Promise((resolve) => {
          hostLoads++
          releaseHostLoad = resolve
        })
    )

    const cancelled = manager.loadFont('Abortable Host Font', 'Regular', '', {
      signal: controller.signal
    })
    const surviving = manager.loadFont('Abortable Host Font', 'Regular')
    controller.abort(new Error('stop font wait'))

    await expect(cancelled).rejects.toThrow('stop font wait')
    releaseHostLoad?.(Uint8Array.from([0, 1, 0, 0, 3, 4, 5, 6]).buffer)
    await expect(surviving).resolves.toHaveProperty('byteLength', 8)
    expect(hostLoads).toBe(1)
    expect(manager.retainedDataCount('Abortable Host Font')).toBe(1)
  })

  test('rejects a pre-aborted load before invoking the host loader', async () => {
    const manager = offlineFontManager()
    const controller = new AbortController()
    let hostLoads = 0

    manager.setHostFontLoader(async () => {
      hostLoads++
      return new ArrayBuffer(8)
    })
    controller.abort(new Error('already stopped'))

    await expect(
      manager.loadFont('Pre-aborted Host Font', 'Regular', '', { signal: controller.signal })
    ).rejects.toThrow('already stopped')
    expect(hostLoads).toBe(0)
  })

  test('tracks nodes gated by pre-render font resolution', () => {
    const manager = offlineFontManager()
    const graph = new SceneGraph()
    const other = new SceneGraph()
    manager.blockNodesUntilFontsResolve(graph, ['first', 'second'])
    manager.blockNodesUntilFontsResolve(graph, ['second'])
    expect(manager.isNodeBlocked(graph, 'first')).toBe(true)
    expect(manager.isNodeBlocked(other, 'first')).toBe(false)
    manager.unblockNodes(other, ['first'])
    manager.unblockNodes(graph, ['first', 'second'])
    expect(manager.isNodeBlocked(graph, 'first')).toBe(false)
    // Another preparation still holds it.
    expect(manager.isNodeBlocked(graph, 'second')).toBe(true)
    manager.unblockNodes(graph, ['second'])
    expect(manager.isNodeBlocked(graph, 'second')).toBe(false)
  })

  test('reports the nodes whose last block ended, for the canvas to draw them again', () => {
    const manager = new FontManager()
    const graph = new SceneGraph()
    const other = new SceneGraph()
    const reports: Array<[SceneGraph, readonly string[]]> = []
    const stop = manager.onNodesUnblocked((from, nodeIds) => reports.push([from, nodeIds]))
    manager.blockNodesUntilFontsResolve(graph, ['first', 'second'])
    manager.blockNodesUntilFontsResolve(graph, ['second'])
    manager.unblockNodes(other, ['first'])
    manager.unblockNodes(graph, ['first', 'second', 'never-blocked'])
    // Another preparation still holds the second.
    expect(reports).toEqual([[graph, ['first']]])
    manager.unblockNodes(graph, ['second'])
    manager.unblockNodes(graph, ['second'])
    expect(reports).toEqual([
      [graph, ['first']],
      [graph, ['second']]
    ])
    stop()
    manager.blockNodesUntilFontsResolve(graph, ['first'])
    manager.unblockNodes(graph, ['first'])
    expect(reports).toHaveLength(2)
  })

  test('rejects a text picture observed before the font generation changed', () => {
    const graph = new SceneGraph()
    const node = graph.createNode('TEXT', pageId(graph), {
      name: 'Cached fallback',
      x: 0,
      y: 0,
      width: 100,
      height: 20,
      text: 'Hello',
      textPicture: new Uint8Array([1, 2, 3])
    })
    const renderer = {
      fontGeneration: 1,
      textFonts: {
        pictureGenerations: new Map<string, { data: Uint8Array; generation: number }>()
      }
    }

    expect(isTextPictureCurrent(renderer, node)).toBe(true)
    renderer.fontGeneration = 2
    expect(isTextPictureCurrent(renderer, node)).toBe(false)
  })

  test('keeps text visible when an unavailable italic face can use a loaded family face', async () => {
    const family = 'Missing Italic Regression'
    const demand = fontFaceDemand(family, 'Regular Italic', 'Hello')
    fontResolver.reset(demand)
    fontResolver.exhaust(demand)
    await fontManager.markLoaded(family, 'Regular', new ArrayBuffer(12))

    const graph = new SceneGraph()
    const node = graph.createNode('TEXT', pageId(graph), {
      name: 'Synthetic italic',
      x: 0,
      y: 0,
      width: 100,
      height: 20,
      text: 'Hello',
      fontFamily: family,
      italic: true
    })

    expect(nodeFontReadiness({}, node)).toBe('ready')
    fontResolver.reset(demand)
  })

  test('shares one bundled font request between concurrent loads', async () => {
    const manager = offlineFontManager()

    const [first, second] = await Promise.all([
      manager.fetchBundledFont('/InterVariable.ttf'),
      manager.fetchBundledFont('/InterVariable.ttf')
    ])
    expect(first).not.toBeNull()
    expect(second).toBe(first)

    // A settled request is not kept, so a later load (or a retry after a failure) reads again.
    const later = await manager.fetchBundledFont('/InterVariable.ttf')
    expect(later).not.toBe(first)
    expect(later?.byteLength).toBe(first?.byteLength)
  })
})
