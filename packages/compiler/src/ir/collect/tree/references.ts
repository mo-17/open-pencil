import { tailwindClassName } from '#compiler/ir/style'
import type { ComponentRefProp, VariantAxis, IRComponentRef } from '#compiler/ir/types'
import { BUILTIN_COMPILER_MODULE_REGISTRY } from '#compiler/modules/builtin'
import { collectCompilerModule } from '#compiler/modules/collect'
import { isPortaledContentModule } from '#compiler/modules/content-slots'

import { type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import { remapLowcodeMotionActionTargets } from '@open-pencil/scene-graph/copy'
import { remapMotionDriverNodeReferences } from '@open-pencil/scene-graph/motion'
import { parseVariantName } from '@open-pencil/scene-graph/variant-name'

import { resolveEvents } from '../bindings'
import { type ComponentSlot, instanceHasDeepOverride, overrideKind } from '../components'
import { collectNodeMotionDrivers } from '../drivers'
import { collectLayoutFields } from '../layout'
import { collectNodeMotion } from '../motion'
import { collectPrototypeDecoration } from '../prototype'
import type { WalkCtx } from './context'
import { CONTROLLED_NODE_TYPES, hasConfiguredButtonInteraction } from './input'
import { boundVariableStyleDeclarations, hasStyleDeclarations } from './variable-styles'

/** Phase 3 §8 — emit a `<Name />` ref for a registered COMPONENT master or an
 *  INSTANCE of one; null for everything else (normal inline emit). Phase 3 §8
 *  v6: every instance composes — `:text` overrides pass as content props
 *  (`title=`), every other visual override passes as a className prop
 *  (`badgeClassName=`, the whole recomputed child className). Phase 5 §5 follow-up:
 *  token-bound inline styles on an overridden child additionally pass through a
 *  sibling style prop (`badgeStyle=`). */
export function resolveComponentRef(node: SceneNode, ctx: WalkCtx): IRComponentRef | null {
  // A generated layer owns a concrete DOM overlay boundary. Inline its root so
  // the adapter can attach that layer without threading unsafe opaque props.
  if (node.generatedEffect !== undefined) return null
  if (node.type === 'COMPONENT') {
    const meta = ctx.components.get(node.id)
    if (!meta) return null
    if (shouldInlineFormComponent(node, node, ctx)) return null
    return refOf(node, meta.name, [], meta.prototypeBody, ctx)
  }
  if (node.type !== 'INSTANCE' || !node.componentId) return null
  // Phase 3 §8 v9: an instance that overrides a node inside a nested instance
  // can't thread that override through the `<Nested/>` ref, so it falls back to
  // inlining (return null) — its own clone subtree carries the override values.
  if (instanceHasDeepOverride(ctx.graph, node)) return null
  const meta = ctx.components.get(node.componentId)
  if (meta) {
    const source = ctx.graph.getNode(node.componentId)
    if (shouldInlineFormComponent(node, source, ctx)) return null
    return refOf(
      node,
      meta.name,
      resolveInstanceProps(node, meta.propSlots, ctx),
      meta.prototypeBody,
      ctx
    )
  }
  // Phase 3 §8 v4: a variant instance — componentId points to a variant child
  // of a registered COMPONENT_SET.
  const variantChild = ctx.graph.getNode(node.componentId)
  const setMeta = variantChild?.parentId ? ctx.components.get(variantChild.parentId) : undefined
  if (!variantChild || !setMeta?.variants) return null
  if (shouldInlineFormComponent(node, variantChild, ctx)) return null
  // Phase 3 §8 v5/v6: a variant instance composes its variant prop with any
  // text/className override props.
  const props = [
    ...variantProps(variantChild, setMeta.variants.axes),
    ...resolveInstanceProps(node, setMeta.propSlots, ctx)
  ]
  return refOf(node, setMeta.name, props, setMeta.prototypeBody, ctx)
}

function shouldInlineFormComponent(
  node: SceneNode,
  source: SceneNode | undefined,
  ctx: WalkCtx
): boolean {
  if (!ctx.inForm) return false
  return (
    hasFormOwnedFieldCandidate(node, ctx) ||
    (source !== undefined && shouldInlineImplicitSubmitComponent(node, source, ctx))
  )
}

/** A reusable body outside a FORM cannot know which FORM owns a control. Inline
 * only usages with an actual bound field in their cloned subtree so the normal
 * binding, validation and reset collection runs with the owning FORM context. */
function hasFormOwnedFieldCandidate(
  node: SceneNode,
  ctx: WalkCtx,
  referencePath: ReadonlySet<string> = new Set()
): boolean {
  if (referencePath.has(node.id) || referencePath.size >= 128) return false
  const nextPath = new Set([...referencePath, node.id])
  const children = ctx.graph.getChildren(node.id)
  if (node.type === 'INSTANCE' && children.length === 0) {
    warnUnexpandedFormComponent(node, ctx, nextPath)
    return false
  }
  const pending = children.map((child) => ({ child, depth: 1 }))
  const visited = new Set<string>()
  let found = false
  while (pending.length > 0) {
    const entry = pending.pop()
    if (!entry || visited.has(entry.child.id)) continue
    visited.add(entry.child.id)
    if (entry.depth > 128) {
      ctx.warnings.push({
        code: 'form-component-depth-limit',
        nodeId: node.id,
        message: `FORM component ${node.id} exceeds the supported 128-level field scan depth.`
      })
      return false
    }
    const child = entry.child
    if (child.type === 'FORM') continue
    if (isFormOwnedFieldCandidate(child)) found = true
    if (isPortaledContentModule(collectCompilerModule(child, [], BUILTIN_COMPILER_MODULE_REGISTRY)))
      continue
    const descendants = ctx.graph.getChildren(child.id)
    if (child.type === 'INSTANCE' && descendants.length === 0) {
      warnUnexpandedFormComponent(child, ctx, nextPath)
      continue
    }
    appendAll(
      pending,
      descendants.map((descendant) => ({ child: descendant, depth: entry.depth + 1 }))
    )
  }
  return found
}

function warnUnexpandedFormComponent(
  node: SceneNode,
  ctx: WalkCtx,
  referencePath: ReadonlySet<string>
): void {
  const source = node.componentId ? ctx.graph.getNode(node.componentId) : undefined
  if (!source || !hasFormOwnedFieldCandidate(source, ctx, referencePath)) return
  if (
    ctx.warnings.some(
      (warning) => warning.code === 'form-reset-component-unexpanded' && warning.nodeId === node.id
    )
  )
    return
  ctx.warnings.push({
    code: 'form-reset-component-unexpanded',
    nodeId: node.id,
    message: `FORM component instance ${node.id} has no cloned children; its bound fields cannot join this FORM reset owner.`
  })
}

function isFormOwnedFieldCandidate(node: SceneNode): boolean {
  if (isStepperResetCandidate(node)) return true
  if (!node.bindings?.value && !node.bindings?.endValue) return false
  return CONTROLLED_NODE_TYPES.has(node.type) || node.type === 'FRAME'
}

function isStepperResetCandidate(node: SceneNode): boolean {
  if (node.type !== 'FRAME' || !node.bindings || !Object.hasOwn(node.bindings, 'currentIndex'))
    return false
  const module = collectCompilerModule(node, [], BUILTIN_COMPILER_MODULE_REGISTRY)
  return module?.pluginId === 'open-pencil.stepper' && module.moduleType === 'stepper'
}

/** A clean component ref hides its descendants behind one reusable module.
 *  Inside a FORM, inline only refs whose emitted subtree needs native implicit
 *  submit semantics. Other usages keep sharing the component module, while an
 *  interactive component boundary remains an explicit button. */
function shouldInlineImplicitSubmitComponent(
  node: SceneNode,
  source: SceneNode,
  ctx: WalkCtx
): boolean {
  if (!ctx.inForm || componentBoundaryHasInteraction(node, source)) return false
  const stack = ctx.graph
    .getChildren(source.id)
    .map((child) => ({ child, insideAuthoredForm: false }))
  const visited = new Set<string>()
  while (stack.length > 0) {
    const entry = stack.pop()
    if (!entry || visited.has(entry.child.id)) continue
    visited.add(entry.child.id)
    if (
      entry.child.type === 'BUTTON' &&
      !entry.insideAuthoredForm &&
      !hasConfiguredButtonInteraction(entry.child)
    ) {
      return true
    }
    const descendantsInsideForm = entry.insideAuthoredForm || entry.child.type === 'FORM'
    appendAll(
      stack,
      ctx.graph
        .getChildren(entry.child.id)
        .map((child) => ({ child, insideAuthoredForm: descendantsInsideForm }))
    )
  }
  return false
}

function componentBoundaryHasInteraction(node: SceneNode, source: SceneNode): boolean {
  const events = node.events ?? source.events
  const prototype = node.prototype ?? source.prototype
  return (
    Object.values(events ?? {}).some((actions) => actions.length > 0) ||
    prototype?.connections.some((connection) => connection.trigger.kind === 'click') === true
  )
}

/** Phase 3 §8 v4 — the per-axis variant props a variant instance passes. The
 *  instance's variant is the parsed name of the variant COMPONENT it points to;
 *  an axis equal to its default is omitted (the component default covers it). */
function variantProps(variantChild: SceneNode, axes: VariantAxis[]): ComponentRefProp[] {
  const values = parseVariantName(variantChild.name)
  const props: ComponentRefProp[] = []
  for (const axis of axes) {
    const value = values[axis.rawName] ?? axis.defaultValue
    if (value !== axis.defaultValue) props.push({ name: axis.name, value, kind: 'variant' })
  }
  return props
}

function refOf(
  node: SceneNode,
  name: string,
  props: ComponentRefProp[],
  prototypeBody: boolean,
  ctx: WalkCtx
): IRComponentRef {
  const styleDeclarations = boundVariableStyleDeclarations(node, ctx)
  const motion = collectNodeMotion(node, ctx.warnings, undefined, ctx.motionCache)
  const motionDriverNode = componentRefMotionDriverNode(node, ctx)
  const motionDrivers = collectNodeMotionDrivers(ctx.graph, motionDriverNode, ctx.warnings)
  const eventNode = componentRefEventNode(node, ctx)
  const events = resolveEvents(
    eventNode,
    ctx.states,
    ctx.warnings,
    ctx.docStates,
    ctx.docStateWrites,
    ctx.inScope,
    ctx.docStateReads,
    ctx.workflows,
    ctx.serverWorkflows,
    ctx.graph,
    ctx.backendApplication
  )
  const prototype = collectPrototypeDecoration(
    node,
    ctx.prototypeContext,
    (eventNode.events?.onClick?.length ?? 0) > 0
  )
  return {
    kind: 'componentRef',
    sourceId: node.id,
    ...collectLayoutFields(node, ctx.graph, ctx.styleOptions),
    ...prototype,
    name,
    className: tailwindClassName(node, ctx.graph, ctx.styleOptions),
    ...(motion ? { motion } : {}),
    ...(motionDrivers ? { motionDrivers } : {}),
    ...(ctx.motionDriverNodeIds.has(node.id) ? { motionDriverMarker: true as const } : {}),
    ...(events ? { events } : {}),
    ...(hasStyleDeclarations(styleDeclarations)
      ? { styleAttr: { kind: 'styleAttr', declarations: styleDeclarations } }
      : {}),
    ...(prototypeBody ? { prototypeBody: true as const } : {}),
    ...(ctx.prototypeContext.componentBody ? { componentScope: true as const } : {}),
    props
  }
}

function componentRefMotionDriverNode(node: SceneNode, ctx: WalkCtx): SceneNode {
  if (node.type !== 'INSTANCE' || !node.componentId || !node.motionDrivers) return node
  const motionDrivers = remapMotionDriverNodeReferences(node.motionDrivers, (targetNodeId) => {
    if (targetNodeId === node.id) return node.id
    const target = ctx.graph.getNode(targetNodeId)
    return target?.componentId && isDescendantOf(target, node.id, ctx.graph)
      ? target.componentId
      : targetNodeId
  })
  return { ...node, motionDrivers }
}

/** Clean instances do not necessarily materialize inherited root events on the
 * clone node. Resolve them from the referenced master while retaining the
 * instance id as the diagnostic/event ownership boundary. */
function componentRefEventNode(node: SceneNode, ctx: WalkCtx): SceneNode {
  if (node.type !== 'INSTANCE' || !node.componentId) return node
  const source = ctx.graph.getNode(node.componentId)
  const sourceEvents = node.events ?? source?.events
  if (!sourceEvents) return node

  const events = structuredClone(sourceEvents)
  remapLowcodeMotionActionTargets(events, (targetNodeId) => {
    if (targetNodeId === node.componentId) return node.id
    const target = ctx.graph.getNode(targetNodeId)
    if (!target?.componentId || !isDescendantOf(target, node.id, ctx.graph)) return undefined
    return target.componentId
  })
  return { ...node, events }
}

function isDescendantOf(node: SceneNode, ancestorId: string, graph: SceneGraph): boolean {
  const visited = new Set<string>()
  let parentId: string | null | undefined = node.parentId
  while (parentId && !visited.has(parentId)) {
    if (parentId === ancestorId) return true
    visited.add(parentId)
    parentId = graph.getNode(parentId)?.parentId
  }
  return false
}

/** Phase 3 §8 v2/v3/v6 — the override values an instance passes. For each
 *  override, map the instance child back to the master descendant (its
 *  `componentId`) to find the prop slot, then read the diverged value off the
 *  instance child: text from `instChild.text`, className from
 *  `tailwindClassName(instChild)` (the whole recomputed appearance, so a single
 *  className prop covers fills + font + size + … on that child). Multiple
 *  non-text overrides on one child collapse onto its single className prop, so
 *  it is emitted once (`seen` dedup). Overrides whose target isn't a known slot
 *  are skipped (defensive). */
function resolveInstanceProps(
  node: SceneNode,
  propSlots: Map<string, ComponentSlot>,
  ctx: WalkCtx
): ComponentRefProp[] {
  const props: ComponentRefProp[] = []
  const seen = new Set<string>()
  for (const key of Object.keys(node.overrides)) {
    const colon = key.lastIndexOf(':')
    if (colon === -1) continue
    const instChild = ctx.graph.getNode(key.slice(0, colon))
    const slot = instChild?.componentId ? propSlots.get(instChild.componentId) : undefined
    if (!slot || !instChild) continue
    const kind = overrideKind(key)
    if (kind === 'text' && slot.text && !seen.has(slot.text.name)) {
      seen.add(slot.text.name)
      props.push({ name: slot.text.name, value: instChild.text, kind: 'text' })
    } else if (kind === 'className' && slot.className && !seen.has(slot.className.name)) {
      seen.add(slot.className.name)
      props.push({
        name: slot.className.name,
        value: tailwindClassName(instChild, ctx.graph, ctx.styleOptions),
        kind: 'className'
      })
      const declarations = boundVariableStyleDeclarations(instChild, ctx)
      if (slot.style && hasStyleDeclarations(declarations) && !seen.has(slot.style.name)) {
        seen.add(slot.style.name)
        props.push({ name: slot.style.name, value: declarations, kind: 'style' })
      }
    }
  }
  return props
}
