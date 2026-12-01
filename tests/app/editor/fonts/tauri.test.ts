import { afterEach, describe, expect, test, vi } from 'bun:test'
import { readFile } from 'node:fs/promises'

import { Font, Glyph, Path } from 'opentype.js'
import * as v from 'valibot'

import { resolveCompilerWebFonts } from '@open-pencil/compiler'
import {
  fontFaceDemand,
  fontFamilyLicenseDisplayForCatalog,
  fontManager,
  fontResolver,
  resetFontFamilyDemands
} from '@open-pencil/core/text'
import { FONT_FIXTURES } from '@open-pencil/test-support/fonts/files'
import { repoPath } from '@open-pencil/test-support/paths'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

import { createTauriDownloadedFontCache } from '@/app/editor/fonts/cache'

import { clearTauriMocks, mockTauriIPC } from '#tests/helpers/tauri/mocks'

function copiedBytes(value: unknown): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0))
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()
  }
  if (Array.isArray(value)) return Uint8Array.from(value)
  throw new Error('Expected binary mock payload')
}

function generatedFontBytes(family: string, style: string): ArrayBuffer {
  const glyphPath = new Path()
  glyphPath.moveTo(50, 0)
  glyphPath.lineTo(250, 700)
  glyphPath.lineTo(450, 0)
  glyphPath.close()
  return new Font({
    familyName: family,
    styleName: style,
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs: [
      new Glyph({ name: '.notdef', advanceWidth: 500, path: new Path() }),
      new Glyph({ name: 'A', unicode: 65, advanceWidth: 500, path: glyphPath })
    ]
  }).toArrayBuffer()
}

afterEach(async () => {
  await clearTauriMocks()
  vi.restoreAllMocks()
  fontManager.setDownloadedFontCache(null)
  // The app font module owns this process-wide loader and configures it once.
  // Keep it installed while mockTauriIPC swaps the active IPC handler per test.
  fontManager.setWebFontFetch(null)
  Reflect.deleteProperty(globalThis, 'document')
  Reflect.deleteProperty(globalThis, 'FontFace')
  fontManager.setHostFontCatalog([])
})

/** Installed font files as the desktop catalog lists them, by path, with their bytes. */
type Disk = Record<string, Uint8Array>

async function fixture(path: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(path))
}

/** The font with its outline table listed as Apple's `hvgl`, as PingFang's is on macOS 15. */
async function undrawable(path: string): Promise<Uint8Array> {
  const bytes = await fixture(path)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < view.getUint16(4); i++) {
    const record = 12 + i * 16
    if (new TextDecoder().decode(bytes.subarray(record, record + 4)) === 'glyf') {
      bytes.set(new TextEncoder().encode('hvgl'), record)
    }
  }
  return bytes
}

function files(disk: Disk, paths = Object.keys(disk)) {
  return paths.map((path) => ({ path, size: disk[path].byteLength }))
}

/** Answers the desktop font commands from `disk`, with `familyFiles` per family. */
function serveFonts(disk: Disk, familyFiles: Record<string, string[]>, calls: string[] = []) {
  return mockTauriIPC((cmd, args) => {
    calls.push(cmd)
    if (cmd === 'font_files') return files(disk)
    if (cmd === 'family_font_files') {
      const { family } = args as { family: string }
      return files(disk, familyFiles[family] ?? [])
    }
    expect(cmd).toBe('read_font_file')
    const { path, ranges } = args as { path: string; ranges: [number, number][] }
    const bytes = ranges.map(([position, length]) => disk[path].slice(position, position + length))
    const out = new Uint8Array(bytes.reduce((total, part) => total + part.byteLength, 0))
    let at = 0
    for (const part of bytes) {
      out.set(part, at)
      at += part.byteLength
    }
    return out.buffer
  })
}

describe('Tauri font helpers', () => {
  test('lists the families of every font file the platform lists', async () => {
    await serveFonts(
      {
        '/fonts/naskh.ttf': await fixture(FONT_FIXTURES.naskh),
        '/fonts/cjk.otf': await fixture(FONT_FIXTURES.cjk)
      },
      {}
    )
    vi.spyOn(fontManager, 'enabledOnlineFontProviders').mockReturnValue([])
    const { listFamilies, listFonts } = await import('@/app/editor/fonts')

    const regular = [{ style: 'Regular', weight: 400, italic: false }]
    await expect(listFonts()).resolves.toEqual([
      { family: 'Noto Naskh Arabic', faces: regular },
      { family: 'Noto Sans CJK SC', faces: regular }
    ])
    await expect(listFamilies()).resolves.toMatchObject([
      { family: 'Inter', source: 'bundled' },
      { family: 'Noto Naskh Arabic', source: 'local' },
      { family: 'Noto Sans CJK SC', source: 'local' }
    ])
  })

  test('loads a face from the files the platform lists under its family', async () => {
    const font = await fixture(FONT_FIXTURES.cjk)
    const calls: string[] = []
    await serveFonts({ '/fonts/cjk.otf': font }, { 'Noto Sans CJK SC': ['/fonts/cjk.otf'] }, calls)

    const { loadFont } = await import('@/app/editor/fonts')
    const buffer = await loadFont('Noto Sans CJK SC', 'Regular')

    expect(buffer?.byteLength).toBe(font.byteLength)
    // The family's files only: every other file is read when no face of them is the one.
    expect(calls).not.toContain('font_files')
    expect(fontManager.isStyleLoaded('Noto Sans CJK SC', 'Regular')).toBe(true)
  })

  test('records a family listed only in outlines that cannot be drawn', async () => {
    await serveFonts(
      { '/fonts/inter-variable.ttf': await undrawable(FONT_FIXTURES.interVariable) },
      { 'Inter Variable': ['/fonts/inter-variable.ttf'] }
    )
    await import('@/app/editor/fonts')

    await expect(fontManager.loadLocalFont('Inter Variable', 'Regular')).resolves.toBeNull()
    expect(fontManager.unavailableReason('Inter Variable', 'Regular')).toBe('unsupported-format')
    expect(fontManager.unavailableReason('Inter Variable', 'Bold')).toBeNull()
  })

  test('reads a file again after a read of it failed, rather than keeping it without faces', async () => {
    const disk: Disk = { '/fonts/cjk.otf': await fixture(FONT_FIXTURES.cjk) }
    let failures = 1
    await mockTauriIPC((cmd, args) => {
      if (cmd === 'font_files') return files(disk)
      expect(cmd).toBe('read_font_file')
      if (failures-- > 0) throw new Error('The file is not a font file the system lists')
      const { path, ranges } = args as { path: string; ranges: [number, number][] }
      const [[position, length]] = ranges
      return disk[path].slice(position, position + length).buffer
    })
    const { forgetSystemFaces, listSystemFonts } = await import('@/app/editor/fonts/system')
    forgetSystemFaces()

    await expect(listSystemFonts()).resolves.toEqual([])
    const listed = await listSystemFonts()
    expect(listed.map((family) => family.family)).toEqual(['Noto Sans CJK SC'])
  })

  test('falls back to font manager loading when the system font command fails', async () => {
    await mockTauriIPC((cmd) => {
      expect(cmd).toBe('family_font_files')
      throw new Error('missing system font')
    })
    const fallback = new Uint8Array([9, 8, 7]).buffer
    const loadFontSpy = vi.spyOn(fontManager, 'loadFont').mockResolvedValue(fallback)

    const { loadFont } = await import('@/app/editor/fonts')

    await expect(loadFont('Missing Family', 'Regular')).resolves.toBe(fallback)
    expect(loadFontSpy).toHaveBeenCalledWith('Missing Family', 'Regular', '', {})
  })

  test('rolls back a staged manifest when persistence commits before its acknowledgement fails', async () => {
    const files = new Map<string, Uint8Array>()
    let manifestWrites = 0
    await mockTauriIPC((cmd, args, options) => {
      const payload = args as { path?: string }
      if (cmd === 'plugin:fs|read_file') {
        const stored = files.get(payload.path ?? '')
        if (!stored) throw new Error('missing')
        return [...stored]
      }
      if (cmd === 'plugin:fs|mkdir') return null
      if (cmd === 'plugin:fs|write_file') {
        const encodedPath = (options as { headers?: { path?: string } } | undefined)?.headers?.path
        const path = decodeURIComponent(encodedPath ?? '')
        files.set(path, copiedBytes(args))
        if (path.endsWith('/manifest') && ++manifestWrites === 1) {
          throw new Error('manifest write failed')
        }
        return null
      }
      if (cmd === 'plugin:fs|remove') {
        files.delete(payload.path ?? '')
        return null
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })
    const register = vi.spyOn(fontManager, 'registerImportedFontBytes').mockResolvedValue(true)
    const { importFontBytes, importedFontRevision } = await import('@/app/editor/fonts')
    const { listImportedFontCacheFaces } = await import('@/app/editor/fonts/cache')
    const bytes = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    const revisionBefore = importedFontRevision.value
    const renderFamilyBefore = fontManager.renderFamily('Inter', 'Regular')

    await expect(importFontBytes(bytes)).rejects.toThrow('manifest write failed')

    expect(register).not.toHaveBeenCalled()
    await expect(listImportedFontCacheFaces()).resolves.toEqual([])
    const manifestBytes = files.get('cache/v1/font-cache/v1/manifest')
    expect(manifestBytes).toBeDefined()
    const manifestEnvelope = v.parse(
      v.pipe(
        v.string(),
        v.parseJson(),
        v.object({
          value: v.optional(v.object({ entries: v.optional(v.record(v.string(), v.unknown())) }))
        })
      ),
      new TextDecoder().decode(manifestBytes)
    )
    expect(manifestEnvelope.value?.entries).toEqual({})
    expect(importedFontRevision.value).toBe(revisionBefore)
    expect(fontManager.renderFamily('Inter', 'Regular')).toBe(renderFamilyBefore)
    expect([...files.keys()].some((path) => path.includes('/files/'))).toBe(false)
  })

  test('rolls back persisted metadata when runtime font registration fails', async () => {
    const files = new Map<string, Uint8Array>()
    await mockTauriIPC((cmd, args, options) => {
      const payload = args as { path?: string }
      if (cmd === 'plugin:fs|read_file') {
        const stored = files.get(payload.path ?? '')
        if (!stored) throw new Error('missing')
        return [...stored]
      }
      if (cmd === 'plugin:fs|write_file') {
        const encodedPath = (options as { headers?: { path?: string } } | undefined)?.headers?.path
        if (!encodedPath) throw new Error('Expected write path header')
        files.set(decodeURIComponent(encodedPath), copiedBytes(args))
        return null
      }
      if (cmd === 'plugin:fs|mkdir') return null
      if (cmd === 'plugin:fs|remove') {
        files.delete(payload.path ?? '')
        return null
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })
    vi.spyOn(fontManager, 'registerImportedFontBytes').mockResolvedValue(false)
    const { importFontBytes, importedFontRevision } = await import('@/app/editor/fonts')
    const { listImportedFontCacheFaces } = await import('@/app/editor/fonts/cache')
    const bytes = await Bun.file(repoPath('packages/core/assets/InterVariable.ttf')).arrayBuffer()
    const revisionBefore = importedFontRevision.value

    await expect(importFontBytes(bytes)).rejects.toThrow('CanvasKit could not register')

    await expect(listImportedFontCacheFaces()).resolves.toEqual([])
    expect(importedFontRevision.value).toBe(revisionBefore)
    expect([...files.keys()].some((path) => path.includes('/files/'))).toBe(false)
  })

  test('invalidates settled synthetic family demands and refreshes compiler candidates after import', async () => {
    const files = new Map<string, Uint8Array>()
    await mockTauriIPC((cmd, args, options) => {
      const payload = args as { path?: string }
      if (cmd === 'plugin:fs|read_file') {
        const stored = files.get(payload.path ?? '')
        if (!stored) throw new Error('missing')
        return [...stored]
      }
      if (cmd === 'plugin:fs|write_file') {
        const encodedPath = (options as { headers?: { path?: string } } | undefined)?.headers?.path
        if (!encodedPath) throw new Error('Expected write path header')
        files.set(decodeURIComponent(encodedPath), copiedBytes(args))
        return null
      }
      if (cmd === 'plugin:fs|mkdir') return null
      throw new Error(`Unexpected command: ${cmd}`)
    })
    const family = 'Dynamic Imported Candidate'
    const otherFamily = 'Unrelated Settled Candidate'
    const demand = fontFaceDemand(family, 'Bold Italic')
    const otherDemand = fontFaceDemand(otherFamily, 'Bold Italic')
    const regular = generatedFontBytes(family, 'Regular')
    const italic = generatedFontBytes(family, 'Italic')
    const previousCache = Reflect.get(fontManager, 'downloadedFontCache')
    const previousHostLoader = Reflect.get(fontManager, 'hostFontLoader')
    const previousProviders = new Set(fontManager.enabledOnlineFontProviders())
    const loadedFamilies = Reflect.get(fontManager, 'loadedFamilies') as Map<string, ArrayBuffer>
    const supplementalFamilyData = Reflect.get(fontManager, 'supplementalFamilyData') as Map<
      string,
      ArrayBuffer[]
    >
    const remoteCoverage = Reflect.get(fontManager, 'remoteCoverage') as Map<string, Set<string>>
    const importedRenderFamilies = Reflect.get(fontManager, 'importedRenderFamilies') as Map<
      string,
      string
    >
    const { importFontBytes, importedFontRevision } = await import('@/app/editor/fonts')
    const revisionBefore = importedFontRevision.value
    fontManager.setDownloadedFontCache(createTauriDownloadedFontCache())
    fontManager.setHostFontLoader(null)
    fontManager.setOnlineFontProviders({
      google: false,
      fontsource: false,
      bunny: false,
      fontshare: false
    })

    try {
      expect(await fontManager.registerImportedFontBytes(family, 'Regular', regular)).toBe(true)
      expect(await fontManager.registerImportedFontBytes(otherFamily, 'Regular', regular)).toBe(
        true
      )
      resetFontFamilyDemands(family)
      resetFontFamilyDemands(otherFamily)
      const before = await fontResolver.demand(demand)
      const unrelated = await fontResolver.demand(otherDemand)
      expect(before.candidate?.style).toBe('Regular')
      expect(unrelated.candidate?.style).toBe('Regular')

      await expect(importFontBytes(italic)).resolves.toMatchObject({ family, style: 'Italic' })
      expect(fontResolver.state(demand).state).toBe('idle')
      expect(fontResolver.state(otherDemand)).toBe(unrelated)

      const after = await fontResolver.demand(demand)
      expect(after.candidate?.style).toBe('Regular Italic')
      expect(fontManager.renderFamily(family, 'Regular Italic')).toStartWith(
        '__openpencil_imported_'
      )

      const graph = makeSceneGraph()
      const pageId = firstPageId(graph)
      graph.createNode('TEXT', pageId, {
        text: 'A',
        fontFamily: family,
        fontWeight: 700,
        italic: true
      })
      const manifest = await resolveCompilerWebFonts({
        graph,
        pageIds: [pageId],
        providers: [],
        preferLoaded: true,
        refresh: true
      })
      const faces = manifest.faces.filter((face) => face.family === family)
      expect(faces).toHaveLength(1)
      expect(faces[0]).toMatchObject({ weight: 400, style: 'italic' })
      expect(faces[0].content).toEqual(new Uint8Array(italic))
    } finally {
      resetFontFamilyDemands(family)
      resetFontFamilyDemands(otherFamily)
      for (const targetFamily of [family, otherFamily]) {
        for (const style of ['Regular', 'Italic', 'Regular Italic']) {
          const key = `${targetFamily}|${style}`
          loadedFamilies.delete(key)
          supplementalFamilyData.delete(key)
          remoteCoverage.delete(key)
          importedRenderFamilies.delete(key)
        }
      }
      importedFontRevision.value = revisionBefore
      fontManager.setDownloadedFontCache(previousCache)
      fontManager.setHostFontLoader(previousHostLoader)
      fontManager.setOnlineFontProviders({
        google: previousProviders.has('google'),
        fontsource: previousProviders.has('fontsource'),
        bunny: previousProviders.has('bunny'),
        fontshare: previousProviders.has('fontshare')
      })
    }
  })
})
