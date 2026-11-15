import type { UIKitAdapter } from '#compiler/adapters/react/ui-kit/types'
import type { IRElement } from '#compiler/ir/types'

import { joinClass, escapeAttr } from './literals'

/**
 * Phase 4 §15.1 with §6 follow-up: card-like rounded FRAMEs should keep child
 * overflow clipped at compile/runtime even when node.clipsContent is not set.
 * Add overflow-hidden via IR-emitted className so UI-kit wrappers (`<Card>`) and
 * plain `<div>` frames both inherit the expected corner clipping.
 */
export function ensureCardClipClass(node: IRElement): string {
  if (node.containerKind !== 'card') return node.className
  if (node.className.includes('overflow-hidden')) return node.className
  return joinClass(node.className, 'overflow-hidden')
}

export function kitTagName(
  node: IRElement,
  uiKit: UIKitAdapter | null,
  displayMapping: ReturnType<NonNullable<UIKitAdapter['mapDisplay']>> | undefined
): string {
  // Phase 3 §15: an interactive tag may map to a UI-kit component (`<Button>`),
  // keeping the same attrs/children. The underlying tag still drives void-ness
  // (a mapped `<input>` stays self-closing as `<Input />`). Phase 4 §15.1: a
  // card-like container FRAME maps `<div>` → `<Card>` via `mapContainer`,
  // keeping its children inside (unlike a composed control, which owns its
  // markup). Explicit display primitives take precedence over container/tag
  // mapping; container mapping takes precedence over the tag mapping.
  return (
    displayMapping?.component ??
    (node.containerKind ? uiKit?.mapContainer?.(node.containerKind)?.component : undefined) ??
    uiKit?.mapTag(node.tag, node.attrs)?.component ??
    node.tag
  )
}

export function displayAttrs(attrsStr: string, node: IRElement): string {
  const parts: string[] = []
  if (attrsStr !== '') parts.push(attrsStr)
  if (node.display?.variant !== undefined)
    parts.push(`variant="${escapeAttr(node.display.variant)}"`)
  if (node.displayKind === 'progress' && node.display?.value !== undefined) {
    parts.push(`value={${node.display.value}}`)
  }
  return parts.join(' ')
}
