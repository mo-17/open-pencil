import interSemiBold from '@open-pencil/core/assets/Inter-SemiBold.ttf?url'
import interVariableItalic from '@open-pencil/core/assets/InterVariable-Italic.ttf?url'
import interVariable from '@open-pencil/core/assets/InterVariable.ttf?url'
import notoNaskhArabic from '@open-pencil/core/assets/NotoNaskhArabic-Regular.ttf?url'
import notoSansSC from '@open-pencil/core/assets/NotoSansSC-Regular.ttf?url'
import emojiMetrics from '@open-pencil/core/assets/OpenPencilEmojiMetrics-Regular.ttf?url'
import { fontManager } from '@open-pencil/core/text'

/**
 * Core ships its bundled fonts in `@open-pencil/core/assets`. Importing them as assets lets
 * Vite serve them in development and emit hashed copies with the build, so no host keeps a
 * second copy in `public/`. Kept apart from `index.ts` because `?url` imports only resolve
 * in a Vite build, not in the Bun test runner.
 */
const BUNDLED_FONT_URLS: Record<string, string> = {
  'InterVariable.ttf': interVariable,
  'InterVariable-Italic.ttf': interVariableItalic,
  'Inter-Regular.ttf': interVariable,
  'Inter-Medium.ttf': interVariable,
  'Inter-SemiBold.ttf': interSemiBold,
  'Inter-Bold.ttf': interVariable,
  'Inter-ExtraBold.ttf': interVariable,
  'NotoNaskhArabic-Regular.ttf': notoNaskhArabic,
  'NotoSansSC-Regular.ttf': notoSansSC,
  'OpenPencilEmojiMetrics-Regular.ttf': emojiMetrics
}

/** Points core at the emitted font files. Call before any font loads. */
export function installBundledFonts(): void {
  fontManager.setBundledFontLocator((file) => BUNDLED_FONT_URLS[file] ?? `/${file}`)
}
