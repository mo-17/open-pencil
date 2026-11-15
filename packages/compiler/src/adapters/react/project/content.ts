import { OVERLAY_RUNTIME_CLASSES } from '#compiler/adapters/react/emit/element'
import {
  referencedComponentNames,
  stripNavigateFromNodesForSinglePage
} from '#compiler/adapters/react/ir-walk'
import { type PagePathInfo } from '#compiler/adapters/react/route-paths'
import { PAGE_WRAPPER_CLASSES } from '#compiler/adapters/react/scaffold'
import type { ComponentDef, IRAsset, IRNode, IRTree } from '#compiler/ir/types'
import type { CompilerOptions, CompileWarning, HTMLMetadata } from '#compiler/types'

import { compactLowcodeHeadMetadata } from '@open-pencil/lowcode'

/** Phase 3 §8 v10 — all body nodes of a component def. A COMPONENT_SET's body
 *  lives in its variant subtrees (`children` is empty for a SET), so refs nested
 *  inside variants are missed unless those subtrees are walked too. */
export function componentBodyNodes(def: ComponentDef): IRNode[] {
  return def.variants ? [...def.children, ...def.variants.flatMap((v) => v.children)] : def.children
}

/** A single-page bundle has no Router context. Reusable component bodies live
 *  outside the page IR, so strip their navigate actions separately and retain
 *  the same per-node warnings as the page transform. */
export function stripComponentNavigateForSinglePage(components: readonly ComponentDef[]): {
  components: ComponentDef[]
  warnings: CompileWarning[]
} {
  const warnings: CompileWarning[] = []
  const stripped = components.map((def) => {
    const childResult = stripNavigateFromNodesForSinglePage(def.children)
    for (const warning of childResult.warnings) warnings.push(warning)
    const variants = def.variants?.map((variant) => {
      const result = stripNavigateFromNodesForSinglePage(variant.children)
      for (const warning of result.warnings) warnings.push(warning)
      return result.nodes === variant.children ? variant : { ...variant, children: result.nodes }
    })
    const variantsUnchanged =
      variants === undefined ||
      variants.every((variant, index) => variant === def.variants?.[index])
    if (childResult.nodes === def.children && variantsUnchanged) {
      return def
    }
    return { ...def, children: childResult.nodes, variants }
  })
  return { components: stripped, warnings }
}

/**
 * Phase 3 §8 v10 — the components actually reachable from the pages, transitively
 * through component bodies. A registered component whose every usage was inlined
 * (e.g. a §8 v9 deep-override instance) is referenced by no page or component
 * body, so it is pruned — no orphan `src/components/<Name>.tsx` is emitted, and
 * its classes/messages don't bloat the safelist/catalog. Order-preserving.
 */
export function reachableComponents(
  irs: readonly IRTree[],
  components: readonly ComponentDef[]
): ComponentDef[] {
  if (components.length === 0) return []
  const byName = new Map(components.map((d) => [d.name, d]))
  const reachable = new Set<string>()
  const queue: string[] = []
  const seed = (names: readonly string[]): void => {
    for (const name of names) {
      if (byName.has(name) && !reachable.has(name)) {
        reachable.add(name)
        queue.push(name)
      }
    }
  }
  for (const ir of irs) seed(referencedComponentNames(ir.children))
  while (queue.length > 0) {
    const name = queue.pop()
    const def = name === undefined ? undefined : byName.get(name)
    if (def) seed(referencedComponentNames(componentBodyNodes(def)))
  }
  return components.filter((d) => reachable.has(d.name))
}

export function resolveIndexMetadata(
  irs: readonly IRTree[],
  options: CompilerOptions
): HTMLMetadata | undefined {
  const base = cleanMetadata(options.metadata)
  const pageOverride =
    irs.length === 1 ? cleanMetadata(options.metadata?.pages?.[irs[0].pageId]) : undefined
  return mergeMetadata(base, pageOverride)
}

function cleanMetadata(metadata: HTMLMetadata | undefined): HTMLMetadata | undefined {
  if (!metadata) return undefined
  const title = cleanMetadataText(metadata.title)
  const description = cleanMetadataText(metadata.description)
  const image = cleanMetadataText(metadata.image)
  const canonicalURL = cleanMetadataText(metadata.canonicalUrl)
  const head = compactLowcodeHeadMetadata(metadata.head)
  const customCSS = cleanMetadataText(metadata.customCss)
  if (!title && !description && !image && !canonicalURL && !head && !customCSS) return undefined
  return {
    title,
    description,
    image,
    canonicalUrl: canonicalURL,
    head,
    customCss: customCSS
  }
}

function mergeMetadata(
  base: HTMLMetadata | undefined,
  override: HTMLMetadata | undefined
): HTMLMetadata | undefined {
  if (!base) return override
  if (!override) return base
  const merged: HTMLMetadata = { ...base }
  if (override.title) merged.title = override.title
  if (override.description) merged.description = override.description
  if (override.image) merged.image = override.image
  if (override.canonicalUrl) merged.canonicalUrl = override.canonicalUrl
  if (override.head) merged.head = override.head
  if (override.customCss) merged.customCss = override.customCss
  return merged
}

function cleanMetadataText(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

export function emitAssets(
  files: Map<string, string | Uint8Array>,
  assets: readonly IRAsset[]
): void {
  for (const asset of assets) files.set(asset.path, asset.bytes)
}

export function collectAssets(
  irs: readonly IRTree[],
  components: readonly ComponentDef[]
): IRAsset[] {
  const byPath = new Map<string, IRAsset>()
  for (const ir of irs) {
    for (const asset of ir.assets ?? []) byPath.set(asset.path, asset)
  }
  for (const def of components) {
    for (const asset of def.assets ?? []) byPath.set(asset.path, asset)
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path))
}

export function collectSlugWarnings(infos: readonly PagePathInfo[]): CompileWarning[] {
  const warnings: CompileWarning[] = []
  for (const info of infos) {
    if (info.slug === info.originalSlug) continue
    warnings.push({
      code: 'multi-page-duplicate-slug',
      message:
        `Page "${info.ir.pageName}" produced URL slug "${info.originalSlug}" ` +
        `which collided with an earlier page; routed at "${info.route}" instead. ` +
        `Rename the page to silence this warning.`,
      nodeId: info.ir.pageId
    })
  }
  return warnings
}

export function collectClassNames(
  irs: readonly IRTree[],
  components: readonly ComponentDef[] = []
): string[] {
  // Seed with the wrapper classes scaffold.ts emits on the page <div>.
  // They never appear in the IR (the wrapper isn't an IRNode), so without
  // this seed Tailwind v4 wouldn't generate them and absolute children lose
  // their reference frame in the VFS-served iframe.
  const acc = new Set<string>(PAGE_WRAPPER_CLASSES)
  for (const ir of irs) {
    for (const child of ir.children) walk(child, acc)
  }
  // Phase 3 §8: component bodies live in their own files, so their classes
  // must reach the safelist too — otherwise an instanced-only component's
  // styles get stripped in the iframe. Phase 3 §8 v4: a COMPONENT_SET's
  // subtrees live per-variant.
  for (const def of components) {
    for (const child of def.children) walk(child, acc)
    for (const variant of def.variants ?? []) {
      for (const child of variant.children) walk(child, acc)
    }
  }
  return [...acc].sort()
}

function walk(node: IRNode, acc: Set<string>): void {
  // Phase 2 §9: IRConditional / IRList carry no className of their own, but
  // their subtrees do. Without descending here, Tailwind's safelist would miss
  // classes on conditionally-rendered or list-templated elements and the
  // iframe would silently strip their CSS.
  if (node.kind === 'conditional') {
    walk(node.consequent, acc)
    return
  }
  if (node.kind === 'list') {
    walk(node.template, acc)
    return
  }
  // Phase 3 §8: a component ref carries the usage-site root classes. Phase 3
  // §8 v3: a className-kind prop value is a Tailwind class string the instance
  // passes into the component body (`badgeClassName="bg-blue-500 .."`) — it
  // never appears as a literal in any file, so it must be safelisted here.
  if (node.kind === 'componentRef') {
    addClasses(node.className, acc)
    for (const prop of node.props) {
      if (prop.kind === 'className' && typeof prop.value === 'string') addClasses(prop.value, acc)
    }
    return
  }
  if (node.kind !== 'element') return
  addClasses(node.className, acc)
  if (node.overlay) {
    for (const cls of OVERLAY_RUNTIME_CLASSES) acc.add(cls)
  }
  for (const child of node.children) walk(child, acc)
}

function addClasses(className: string, acc: Set<string>): void {
  if (!className) return
  for (const cls of className.split(/\s+/)) {
    if (cls) acc.add(cls)
  }
}
