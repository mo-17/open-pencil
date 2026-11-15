import type { IRImage, IRLink } from '#compiler/ir/types'

import { emitExpression } from '@open-pencil/lowcode'

import { escapeAttr } from './literals'

/** Phase 4 §24.1: the JSX attrs for an image node — `src` (a literal URL or a
 *  bound expression) + `alt`. object-fit / aspect-ratio ride `className`. */
export function imageAttrParts(image: IRImage): string[] {
  const src =
    image.srcExpr !== undefined
      ? `src={${emitExpression(image.srcExpr)}}`
      : `src="${escapeAttr(image.srcLiteral ?? '')}"`
  const parts = [src, `alt="${escapeAttr(image.alt)}"`]
  if (image.loading !== undefined) parts.push(`loading="${image.loading}"`)
  return parts
}

export function emitPictureElement(opening: string, image: IRImage, indent: number): string {
  const pad = '  '.repeat(indent)
  const sourcePad = '  '.repeat(indent + 1)
  const lines = [`${pad}<picture>`]
  for (const source of image.sources ?? []) {
    lines.push(`${sourcePad}<source ${sourceAttrParts(source).join(' ')} />`)
  }
  lines.push(`${sourcePad}${opening} />`)
  lines.push(`${pad}</picture>`)
  return lines.join('\n')
}

function sourceAttrParts(source: NonNullable<IRImage['sources']>[number]): string[] {
  const srcSet =
    source.srcExpr !== undefined
      ? `srcSet={${emitExpression(source.srcExpr)}}`
      : `srcSet="${escapeAttr(source.srcLiteral ?? '')}"`
  const parts = [srcSet]
  if (source.media !== undefined) parts.push(`media="${escapeAttr(source.media)}"`)
  if (source.type !== undefined) parts.push(`type="${escapeAttr(source.type)}"`)
  if (source.sizes !== undefined) parts.push(`sizes="${escapeAttr(source.sizes)}"`)
  return parts
}

/** Phase 4 §25: external link attrs. `_blank` gets a safe `rel`; other targets
 *  keep only `target` so internal browser semantics are not changed. */
export function linkAttrParts(link: IRLink): string[] {
  const href =
    link.hrefExpr !== undefined
      ? `href={${emitExpression(link.hrefExpr)}}`
      : `href="${escapeAttr(link.hrefLiteral ?? '')}"`
  const parts = [href, `target="${link.target}"`]
  if (link.target === '_blank') parts.push('rel="noopener noreferrer"')
  return parts
}
