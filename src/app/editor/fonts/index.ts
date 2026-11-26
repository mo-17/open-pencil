import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import * as nativePluginDialogModule from '@tauri-apps/plugin-dialog'
import * as nativePluginFsModule from '@tauri-apps/plugin-fs'
import { createEventHook, useEventListener, useLocalStorage } from '@vueuse/core'
import { ref, watch } from 'vue'

import { IS_BROWSER, IS_TAURI } from '@open-pencil/core/constants'
import {
  DEFAULT_WEB_FONT_PROVIDER_SETTINGS,
  WEB_FONT_PROVIDER_IDS,
  assessFontLicenseBytes,
  chooseLocalFontMatch,
  fontFamilyLicenseDisplayForCatalog,
  fontFamilyLicenseDisplayFromAssessments,
  fontManager,
  inspectImportedFontBytes,
  MAX_IMPORTED_FONT_BYTES,
  resetFontFamilyDemands,
  type FontFamilyLicenseDisplay,
  type FontFamilyOption,
  type FontLoadOptions,
  prepareGraphFonts,
  collectGraphFontRequirements,
  type HostFontFamily,
  type LocalFontAccessState,
  type WebFontProviderId,
  UnsupportedFontFormatError
} from '@open-pencil/core/text'
import type { SceneGraph } from '@open-pencil/scene-graph'
import { toError } from '@open-pencil/std/errors'

import {
  createBrowserDownloadedFontCache,
  type BrowserDownloadedFontCache
} from '@/app/editor/fonts/browser/downloaded-font-cache'
import { createBrowserWebFontFetch } from '@/app/editor/fonts/browser/web-font-fetch'
import {
  clearDownloadedFontCache as clearTauriDownloadedFontCache,
  createTauriDownloadedFontCache,
  downloadedFontCacheSummary as tauriDownloadedFontCacheSummary,
  groupImportedFontCacheFamilies,
  listImportedFontCacheFaces,
  stageImportedFontCache,
  type ImportedFontCacheFace
} from '@/app/editor/fonts/cache'
import {
  FONT_PROVIDER_SETTINGS_STORAGE_SERIALIZER,
  normalizeFontProviderSettings,
  type FontProviderSettings
} from '@/app/editor/fonts/provider-settings'
import { preferredFontStyle } from '@/app/editor/fonts/style-selection'
import { isTauri } from '@/app/tauri/env'
import { tauriFetch } from '@/app/tauri/http'

if (typeof navigator !== 'undefined') {
  fontManager.setFallbackUserAgent(navigator.userAgent)
}

export type { FontProviderSettings } from '@/app/editor/fonts/provider-settings'

const BROWSER_WEB_FONT_PROVIDER_IDS = new Set<WebFontProviderId>(['fontsource'])

/** Browser web-font transport currently reviews and permits Fontsource only. */
export function isOnlineFontProviderAvailable(provider: WebFontProviderId): boolean {
  return isTauri() || BROWSER_WEB_FONT_PROVIDER_IDS.has(provider)
}

/** Online fonts are on until turned off in Settings. */
export const DEFAULT_ONLINE_FONTS = true
export const onlineFontsEnabled = useLocalStorage('op-online-fonts-enabled', DEFAULT_ONLINE_FONTS)
export const fontProviderSettings = useLocalStorage<FontProviderSettings>(
  'op-font-providers',
  DEFAULT_WEB_FONT_PROVIDER_SETTINGS,
  { serializer: FONT_PROVIDER_SETTINGS_STORAGE_SERIALIZER }
)
fontProviderSettings.value = normalizeFontProviderSettings(fontProviderSettings.value)
/** Reactive signal for consumers whose output embeds the currently loaded font bytes. */
export const importedFontRevision = ref(0)

watch(
  [onlineFontsEnabled, fontProviderSettings],
  () => {
    fontManager.setOnlineFontProviders(
      onlineFontsEnabled.value
        ? Object.fromEntries(
            WEB_FONT_PROVIDER_IDS.map((provider) => [
              provider,
              isOnlineFontProviderAvailable(provider) && fontProviderSettings.value[provider]
            ])
          )
        : {}
    )
  },
  { deep: true, immediate: true }
)

let tauriFontCacheConfigured = false
let browserFontInfrastructureConfigured = false
let browserDownloadedFontCache: BrowserDownloadedFontCache | null = null

function configureTauriFontCache() {
  if (tauriFontCacheConfigured || !isTauri()) return
  tauriFontCacheConfigured = true
  fontManager.setDownloadedFontCache(createTauriDownloadedFontCache())
  fontManager.setWebFontFetch(tauriFetch)
  fontManager.setHostFontLoader(loadSystemFont)
}

function configureBrowserFontInfrastructure(): void {
  if (browserFontInfrastructureConfigured || !IS_BROWSER || isTauri()) return
  browserFontInfrastructureConfigured = true
  if (typeof indexedDB !== 'undefined') {
    browserDownloadedFontCache = createBrowserDownloadedFontCache()
    fontManager.setDownloadedFontCache(browserDownloadedFontCache)
  }
  if (typeof globalThis.fetch === 'function') {
    fontManager.setWebFontFetch(createBrowserWebFontFetch())
  }
}

/**
 * Starts a new bounded browser-font transport session after an explicit user retry.
 *
 * The browser fetcher deliberately accounts requests and downloaded bytes for its whole
 * lifetime. Clearing a face's negative cache is therefore insufficient after that lifetime
 * budget has been exhausted. Keep automatic loads on the existing session, and only renew it
 * for the document-level Retry action. Tauri continues to use its existing HTTP bridge.
 */
export function resetBrowserWebFontFetchSession(): boolean {
  if (!IS_BROWSER || isTauri() || typeof globalThis.fetch !== 'function') return false
  fontManager.setWebFontFetch(createBrowserWebFontFetch())
  return true
}

configureTauriFontCache()
configureBrowserFontInfrastructure()

let tauriFontsCache: HostFontFamily[] | null = null
let tauriFontsPromise: Promise<HostFontFamily[]> | null = null

const fontLicenseAuditStyles = new Map<string, string>()
const fontLicenseInspectionCache = new Map<string, Promise<FontFamilyLicenseDisplay>>()
const fontLicenseInspectionQueue: Array<() => void> = []
const MAX_CONCURRENT_FONT_LICENSE_INSPECTIONS = 2
let activeFontLicenseInspections = 0

function drainFontLicenseInspectionQueue(): void {
  if (activeFontLicenseInspections >= MAX_CONCURRENT_FONT_LICENSE_INSPECTIONS) return
  const next = fontLicenseInspectionQueue.shift()
  if (!next) return
  next()
  drainFontLicenseInspectionQueue()
}

function scheduleFontLicenseInspection<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    fontLicenseInspectionQueue.push(() => {
      activeFontLicenseInspections++
      void (async () => {
        try {
          resolve(await task())
        } catch (error) {
          reject(toError(error))
        } finally {
          activeFontLicenseInspections--
          drainFontLicenseInspectionQueue()
        }
      })()
    })
    drainFontLicenseInspectionQueue()
  })
}

async function getTauriFonts(): Promise<HostFontFamily[]> {
  if (tauriFontsCache) return tauriFontsCache
  if (!tauriFontsPromise) {
    const request: Promise<HostFontFamily[]> = invoke<HostFontFamily[]>('list_system_fonts')
      .then((fonts) => {
        // A list asked for before the fonts changed again may answer after the newer one.
        if (tauriFontsPromise !== request) return tauriFontsCache ?? fonts
        tauriFontsCache = Array.isArray(fonts) ? fonts : []
        // The weight list and family switches read each family's faces from these.
        fontManager.setHostFontCatalog(fonts)
        return fonts
      })
      .catch(() => [])
    tauriFontsPromise = request
  }
  return tauriFontsPromise
}

export function preloadFonts(): void {
  configureTauriFontCache()
  watchInstalledFonts()
  // The installed families are listed ahead for the font picker. The page draws them by name
  // already; a face registered under a family's name would stand in for all of its faces.
  if (isTauri()) {
    void getTauriFonts()
  }
  // Browser catalogs stay demand-driven (FontPicker or an actual missing face). This avoids
  // startup network requests and keeps document opening independent from third-party CDNs.
}

/** The event the desktop host sends once it has listed the system fonts again. */
const FONTS_CHANGED_EVENT = 'fonts:changed'

const installedFonts = createEventHook()
let watchingInstalledFonts = false

/** Hears fonts installed or removed while the app runs, until the caller's scope ends. */
export const onInstalledFontsChanged = installedFonts.on

function installedFontsChanged() {
  void installedFonts.trigger()
}

/**
 * Lists the installed fonts again when they change: the desktop host says so once it has read
 * them anew; a browser can only be asked again, which costs no font reads, so it is asked when
 * the window comes back, as it does after a font is installed in another app.
 */
function watchInstalledFonts() {
  if (watchingInstalledFonts) return
  watchingInstalledFonts = true
  if (isTauri()) {
    void listen(FONTS_CHANGED_EVENT, () => {
      tauriFontsCache = null
      tauriFontsPromise = null
      void getTauriFonts().then(installedFontsChanged)
    })
    return
  }
  if (!IS_BROWSER) return
  useEventListener(window, 'focus', () => {
    if (fontManager.localAccessState() !== 'granted') return
    void fontManager.refreshLocalFonts().then((changed) => {
      if (changed) installedFontsChanged()
      return undefined
    })
  })
}

export function localFontAccessState(): LocalFontAccessState {
  return isTauri() ? 'granted' : fontManager.localAccessState()
}

export async function requestLocalFontAccess(): Promise<FontFamilyOption[]> {
  if (isTauri()) return listFamilies()
  await fontManager.requestLocalFontAccess()
  return listFamilies()
}

export async function downloadedFontCacheSummary() {
  configureTauriFontCache()
  configureBrowserFontInfrastructure()
  if (!isTauri()) {
    return (
      (await browserDownloadedFontCache?.summary()) ?? {
        count: 0,
        byteLength: 0,
        updatedAt: null
      }
    )
  }
  return tauriDownloadedFontCacheSummary()
}

export async function clearDownloadedFontCache(): Promise<void> {
  configureTauriFontCache()
  configureBrowserFontInfrastructure()
  if (!isTauri()) {
    await browserDownloadedFontCache?.clear()
    return
  }
  await clearTauriDownloadedFontCache()
}

export async function predownloadFallbackFonts() {
  return fontManager.ensureFallbackPack()
}

export async function listFamilies(): Promise<FontFamilyOption[]> {
  configureTauriFontCache()
  if (isTauri()) {
    const [systemFonts, webFonts, importedFonts] = await Promise.all([
      listFonts(),
      fontManager.listFamilyOptions(),
      listImportedFontCacheFaces()
    ])
    const byFamily = new Map(webFonts.map((font) => [font.family.trim().toLocaleLowerCase(), font]))
    for (const font of systemFonts) {
      fontLicenseAuditStyles.set(
        font.family,
        preferredFontStyle(
          font.faces.map((face) => face.style),
          (style) => style.includes('Italic')
        )
      )
      byFamily.set(font.family.trim().toLocaleLowerCase(), {
        family: font.family,
        source: 'local',
        licenseDisplay: fontFamilyLicenseDisplayForCatalog(font.family, 'local')
      })
    }
    for (const font of groupImportedFontCacheFamilies(importedFonts)) {
      fontLicenseAuditStyles.set(font.family, font.auditStyle)
      byFamily.set(font.family.trim().toLocaleLowerCase(), {
        family: font.family,
        source: 'imported',
        licenseDisplay: font.licenseDisplay
      })
    }
    return [...byFamily.values()].sort((a, b) => a.family.localeCompare(b.family))
  }
  return fontManager.listFamilyOptions()
}

export async function listFonts(): Promise<HostFontFamily[]> {
  configureTauriFontCache()
  if (isTauri()) {
    return getTauriFonts()
  }
  return []
}

interface FontRenderInvalidator {
  invalidateNodesForFonts(graph: SceneGraph, nodeIds: readonly string[]): void
}

type FontLoadCancellation = AbortSignal | FontLoadOptions

function fontLoadOptions(cancellation?: FontLoadCancellation): FontLoadOptions {
  if (!cancellation) return {}
  if ('aborted' in cancellation) return { signal: cancellation }
  return cancellation
}

/**
 * Prepares the fonts of `nodeIds` with the app's loader, keeping them off the canvas meanwhile;
 * resolves to whether that changed any face their text draws with.
 */
export async function ensureGraphFonts(
  graph: SceneGraph,
  nodeIds: string[],
  renderer?: FontRenderInvalidator | null,
  cancellation?: FontLoadCancellation
): Promise<boolean> {
  const options = fontLoadOptions(cancellation)
  try {
    // Preparing new text must not hide its already-visible container and siblings.
    const textIds = collectGraphFontRequirements(graph, nodeIds)
      .nodes.filter((node) => node.type === 'TEXT')
      .map((node) => node.id)
    const prepared = await prepareGraphFonts(graph, textIds, {
      loadFont: (family, style, characters, signal) =>
        loadFont(family, style, characters, { ...options, signal }),
      signal: options.signal,
      hide: true,
      treatUnknownCoverageAsMissing: IS_TAURI
    })
    return prepared.changed
  } finally {
    renderer?.invalidateNodesForFonts(graph, nodeIds)
  }
}

type NativeFontLoadError = { code?: 'not-found' | 'unsupported-format' | 'failed' }

async function loadSystemFont(family: string, style = 'Regular'): Promise<ArrayBuffer | null> {
  if (!isTauri()) return null
  try {
    const data = await invoke<ArrayBuffer | Uint8Array | number[] | null>('load_system_font', {
      family,
      style
    })
    if (data instanceof ArrayBuffer) return data.byteLength > 0 ? data : null
    if (ArrayBuffer.isView(data)) {
      if (data.byteLength === 0) return null
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice().buffer
    }
    if (!data?.length) return null
    return Uint8Array.from(data).buffer
  } catch (error) {
    if ((error as NativeFontLoadError | null)?.code === 'unsupported-format') {
      throw new UnsupportedFontFormatError(family, style)
    }
    return null
  }
}

export async function loadFont(
  family: string,
  style = 'Regular',
  characters = '',
  cancellation?: FontLoadCancellation
): Promise<ArrayBuffer | null> {
  configureTauriFontCache()
  return fontManager.loadFont(family, style, characters, fontLoadOptions(cancellation))
}

export async function importFontBytes(bytes: ArrayBuffer): Promise<ImportedFontCacheFace> {
  configureTauriFontCache()
  if (!isTauri()) throw new Error('Font file import is only available in the desktop app')
  const inspection = await inspectImportedFontBytes(bytes)
  const transaction = await stageImportedFontCache(inspection, bytes)
  try {
    if (
      !(await fontManager.registerImportedFontBytes(inspection.family, inspection.style, bytes))
    ) {
      throw new Error('CanvasKit could not register the selected font face')
    }
  } catch (error) {
    try {
      await transaction.rollback()
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Font registration failed and its cache transaction could not be rolled back'
      )
    }
    throw error
  }
  resetFontFamilyDemands(inspection.family)
  fontLicenseAuditStyles.set(inspection.family, inspection.style)
  importedFontRevision.value++
  return transaction.face
}

export async function importFontFile(): Promise<ImportedFontCacheFace | null> {
  if (!isTauri()) throw new Error('Font file import is only available in the desktop app')
  const [{ open }, { readFile, stat }] = await Promise.all([
    Promise.resolve(nativePluginDialogModule),
    Promise.resolve(nativePluginFsModule)
  ])
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Font files', extensions: ['ttf', 'otf', 'woff'] }]
  })
  if (typeof path !== 'string') return null
  const fileInfo = await stat(path)
  if (!fileInfo.isFile) throw new Error('The selected path is not a font file')
  if (fileInfo.size > MAX_IMPORTED_FONT_BYTES) {
    throw new Error(`Font files must be ${MAX_IMPORTED_FONT_BYTES / 1024 / 1024} MiB or smaller`)
  }
  const data = await readFile(path)
  const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
  return importFontBytes(bytes)
}

interface LocalFontLicenseProbe {
  bytes: ArrayBuffer
  style: string
}

async function readBrowserLocalFontForLicense(
  family: string
): Promise<LocalFontLicenseProbe | null> {
  if (!IS_BROWSER || !window.queryLocalFonts) return null
  try {
    const fonts = await window.queryLocalFonts()
    const match = chooseLocalFontMatch(fonts, family)
    if (!match) return null
    const blob = await match.blob()
    if (blob.size === 0) return null
    return { bytes: await blob.arrayBuffer(), style: match.style }
  } catch {
    return null
  }
}

async function readLocalFontForLicense(family: string): Promise<LocalFontLicenseProbe | null> {
  if (!isTauri()) return readBrowserLocalFontForLicense(family)
  const style = fontLicenseAuditStyles.get(family)
  if (!style) return null
  const bytes = await loadSystemFont(family, style)
  return bytes ? { bytes, style } : null
}

/**
 * Lazily inspects one catalog option. Provider-policy and reviewed bundled
 * results are returned without loading bytes; unknown local faces are loaded
 * once so their OpenType license metadata can refine the display status.
 */
export function inspectFontFamilyLicense(
  option: FontFamilyOption
): Promise<FontFamilyLicenseDisplay> {
  const current =
    option.licenseDisplay ?? fontFamilyLicenseDisplayForCatalog(option.family, option.source)
  if (current.status !== 'unknown' || option.source !== 'local') return Promise.resolve(current)

  const styleHint = fontLicenseAuditStyles.get(option.family) ?? 'auto'
  const key = `${option.source}|${option.family}|${styleHint}`
  let inspection = fontLicenseInspectionCache.get(key)
  if (!inspection) {
    inspection = scheduleFontLicenseInspection(async () => {
      const probe = await readLocalFontForLicense(option.family)
      if (!probe) {
        fontLicenseInspectionCache.delete(key)
        return current
      }
      const assessment = await assessFontLicenseBytes(option.family, probe.style, probe.bytes)
      return fontFamilyLicenseDisplayFromAssessments([assessment])
    }).catch(() => {
      fontLicenseInspectionCache.delete(key)
      return current
    })
    fontLicenseInspectionCache.set(key, inspection)
  }
  return inspection
}
