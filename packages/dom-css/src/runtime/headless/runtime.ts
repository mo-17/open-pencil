import { serializeHTML } from '#dom-css/export/html'
import { parseStyleAttribute } from '#dom-css/import/style-attribute'
import { assertInertCSSText, parseInertHTML, sanitizeDesignDocument } from '#dom-css/inert-markup'
import { type CSSComputeOptions, type CSSRuntime, type DesignDocument } from '#dom-css/types'

import { computeHeadlessStyles } from './styles'

export function createHeadlessCSSRuntime(): CSSRuntime {
  return {
    kind: 'headless',
    parseHTML: (html) => parseInertHTML(html, parseStyleAttribute),
    serializeHTML(document: DesignDocument) {
      return serializeHTML(document)
    },
    async computeStyles(document: DesignDocument, cssText = '', options: CSSComputeOptions = {}) {
      // It resolves the cascade without a layout engine, so it has no boxes to record.
      if (options.layout) {
        throw new Error('The headless CSS runtime cannot record layout; use the browser runtime')
      }
      assertInertCSSText(cssText)
      return computeHeadlessStyles(sanitizeDesignDocument(document), cssText)
    }
  }
}
