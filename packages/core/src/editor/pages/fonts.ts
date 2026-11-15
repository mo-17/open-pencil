import type { EditorContext } from '#core/editor/types'
import { fontManager } from '#core/text/font/manager'
import type { collectGraphFontRequirements } from '#core/text/requirements/collect'
import { missingGraphFontScripts } from '#core/text/requirements/resolved'

export const PAGE_FONT_BACKGROUND_DELAY_MS = 32

export async function waitUnlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new DOMException('Page switch was superseded', 'AbortError')
  let abort: () => void = () => undefined
  const aborted = new Promise<never>((_, reject) => {
    abort = () => reject(new DOMException('Page switch was superseded', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([promise, aborted])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

type GraphFontRequirements = ReturnType<typeof collectGraphFontRequirements>
type PageFontLoadResult = {
  attemptedFaces: Array<ArrayBuffer | null>
  requiredFallbacks: ReturnType<typeof missingGraphFontScripts>
  fallbacks?: Awaited<ReturnType<typeof fontManager.ensureFallbackPack>>
  generation: number
  cjkFallbackFamilies: string[]
  arabicFallbackFamilies: string[]
}

export interface PageFontProgressReporter {
  start(total: number): void
  settle(failed: boolean): void
}

export async function loadPageFontsInBackground(
  ctx: EditorContext,
  fontKeys: ReturnType<typeof fontManager.collectFontKeys>,
  requirements: GraphFontRequirements,
  signal: AbortSignal,
  progress: PageFontProgressReporter
): Promise<PageFontLoadResult> {
  const requiredCharacters = Array.from(requirements.characters)
  const attemptedFontKeys = fontKeys.filter(
    ([family, style]) =>
      !fontManager.isStyleLoaded(family, style) ||
      fontManager.remoteStyleNeedsCoverage(family, style, requiredCharacters)
  )
  const before = {
    generation: fontManager.generation(),
    cjkFallbackFamilies: [...fontManager.getCJKFallbackFamilies()],
    arabicFallbackFamilies: [...fontManager.getArabicFallbackFamilies()]
  }
  const evaluatesFallbacks = requirements.scripts.length > 0
  progress.start(attemptedFontKeys.length + (evaluatesFallbacks ? 1 : 0))

  const attemptedFaces = await Promise.all(
    attemptedFontKeys.map(async ([family, style]) => {
      let face: ArrayBuffer | null
      try {
        face = await ctx.loadFont(family, style, requirements.characters, {
          signal
        })
      } catch {
        face = null
      }
      progress.settle(face === null)
      return face
    })
  )
  if (signal.aborted) throw new DOMException('Page switch was superseded', 'AbortError')

  // Coverage for an unregistered authored face is intentionally treated as unknown. Re-evaluate
  // only after those faces settle so a face such as Bebas Neue can reveal its missing CJK glyphs
  // before the progress operation is allowed to complete.
  const requiredFallbacks = missingGraphFontScripts(requirements)
  let fallbacks: PageFontLoadResult['fallbacks']
  if (evaluatesFallbacks) {
    if (requiredFallbacks.length === 0) {
      progress.settle(false)
    } else {
      try {
        fallbacks = await fontManager.ensureFallbackPack(
          requiredFallbacks,
          requirements.characters,
          { signal }
        )
        progress.settle(
          requiredFallbacks.some((script) => (fallbacks?.[script]?.length ?? 0) === 0)
        )
      } catch {
        progress.settle(true)
      }
    }
  }

  return {
    ...before,
    attemptedFaces,
    requiredFallbacks,
    fallbacks
  }
}

function arraysEqual(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((value, index) => value === second[index])
}

export function pageFontStateChanged(before: PageFontLoadResult): boolean {
  return (
    before.attemptedFaces.some((face) => face !== null) ||
    fontManager.generation() !== before.generation ||
    !arraysEqual(before.cjkFallbackFamilies, fontManager.getCJKFallbackFamilies()) ||
    !arraysEqual(before.arabicFallbackFamilies, fontManager.getArabicFallbackFamilies())
  )
}

export function pageFontRequirementsResolved(result: PageFontLoadResult): boolean {
  return (
    result.attemptedFaces.every((face) => face !== null) &&
    result.requiredFallbacks.every((script) => (result.fallbacks?.[script]?.length ?? 0) > 0)
  )
}

export function clearTextPictures(requirements: GraphFontRequirements): void {
  for (const node of requirements.nodes) if (node.type === 'TEXT') node.textPicture = null
}
