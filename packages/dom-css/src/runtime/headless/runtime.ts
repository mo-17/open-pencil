import { serializeHTML } from '#dom-css/export/html'
import { parseStyleAttribute } from '#dom-css/import/style-attribute'
import { assertInertCSSText, parseInertHTML, sanitizeDesignDocument } from '#dom-css/inert-markup'
import type { CSSRuntime, DesignDocument } from '#dom-css/types'

import { computeHeadlessStyles } from './styles'

export function createHeadlessCSSRuntime(): CSSRuntime {
  return {
    kind: 'headless',
    parseHTML: (html) => parseInertHTML(html, parseStyleAttribute),
    serializeHTML(document: DesignDocument) {
      return serializeHTML(document)
    },
    async computeStyles(document: DesignDocument, cssText = '') {
      assertInertCSSText(cssText)
      return computeHeadlessStyles(sanitizeDesignDocument(document), cssText)
    }
  }
}
