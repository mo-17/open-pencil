import { parseInertHTML } from '#dom-css/inert-markup'
import type { DesignDocument } from '#dom-css/types'

import { parseStyleAttribute } from './attributes/style'

/** Parse HTML into renderable layers and text with the existing inert markup rules. */
export function parseHTMLDocument(html: string): DesignDocument {
  return parseInertHTML(html, parseStyleAttribute)
}
