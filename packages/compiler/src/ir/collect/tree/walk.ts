import { inputSuggestionFeatures } from '#compiler/ir/autocomplete'
import { collectGeneratedEffect } from '#compiler/ir/generated-effect'
import { inputControlFeatures } from '#compiler/ir/input-control'
import { selectFeatures } from '#compiler/ir/select'
import { tailwindClassName } from '#compiler/ir/style'
import type { IRAttrValue, IRElement, IRModule, IRNode } from '#compiler/ir/types'
import { collectAvatarImage, avatarHostStyleNode } from '#compiler/modules/avatar'
import { BUILTIN_COMPILER_MODULE_REGISTRY } from '#compiler/modules/builtin'
import { collectCompilerModule } from '#compiler/modules/collect'
import { collectContentModuleLanguage } from '#compiler/modules/content-language'
import { collectModuleContentSlots } from '#compiler/modules/content-slots'
import { collectModuleDataBinding } from '#compiler/modules/data-bindings'
import { collectPaginationModuleBindings } from '#compiler/modules/pagination'
import { collectStepperModuleBindings } from '#compiler/modules/stepper'
import { collectUploadButtonDisabledBinding } from '#compiler/modules/upload-button'
import { collectModuleValueFields } from '#compiler/modules/value-controls'
import { collectVideoModuleBindings } from '#compiler/modules/video'

import { type NodeType, type SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { shaderContentNode } from '@open-pencil/scene-graph/shaders'

import { backendListContainerClassName } from '../backend-client'
import { resolveEvents, resolveTextBinding } from '../bindings'
import { collectNativeButtonDisabledBinding } from '../button-disabled'
import { collectNodeMotionDrivers } from '../drivers'
import { collectLayoutFields } from '../layout'
import { collectNodeMotion } from '../motion'
import { collectPrototypeDecoration } from '../prototype'
import { collectVRTourSampleAssets } from '../vr-tour-assets'
import { type WalkCtx, isCheckboxGroup } from './context'
import { collectFrameMotionSceneFields } from './document'
import { wrapConditional, resolveReactiveExpr, collectVRTourBinding } from './expressions'
import {
  warnUnsupportedVisualSemantics,
  appendVisualFillClasses,
  registerImageFillAsset
} from './fills'
import { appendAspectRatio, resolveImageNode, buildImageElement } from './images'
import { applyInteractiveProps, resolveControlDescriptors } from './input'
import { collectListDirective } from './list'
import { displayText } from './messages'
import { applyOptionGroupWrapper, optionSource } from './options'
import { resolveComponentRef } from './references'
import { resolveElementSemantics } from './semantics'
import {
  markFormManagedModuleFields,
  applyModuleFieldValidation,
  applyFormValidation
} from './validation'
import { applyBoundVariableStyles } from './variable-styles'
import { resolveVectorSVG } from './vectors'

/** Phase 3 §8 v8 / §7 v2 — whether a child reaches emit. Visible children
 *  always do. An invisible child is kept when EITHER (a) it carries a component
 *  prop slot — some instance overrides it (a `:visible=true` reverse override,
 *  or any other override on a base-hidden child, §8 v8); OR (b) it carries a
 *  responsive re-show (a breakpoint override sets `visible:true`, §7 v2). Such a
 *  child emits with `hidden` in its base className (§8 v7a) so it stays hidden
 *  at base, while the instance className prop / `${bp}:<display>` re-show class
 *  un-hides it. */
export function shouldEmitChild(child: SceneNode, ctx: WalkCtx): boolean {
  return (
    child.visible || (ctx.componentPropSlots?.has(child.id) ?? false) || hasResponsiveReshow(child)
  )
}

/** Phase 3 §7 v2 — true when a base-hidden node is re-shown at some breakpoint
 *  (a `responsiveOverrides[bp].visible === true`), so the tree walk keeps it. */
function hasResponsiveReshow(node: SceneNode): boolean {
  const overrides = node.responsiveOverrides
  if (!overrides) return false
  return Object.values(overrides).some((o) => o.visible === true)
}

/** Walk a master / variant node's visible children through the shared
 *  `nodeToIR` pipeline into a component-body subtree. */
export function collectChildSubtree(graph: SceneGraph, parentId: string, ctx: WalkCtx): IRNode[] {
  const children: IRNode[] = []
  for (const child of graph.getChildren(parentId)) {
    if (!shouldEmitChild(child, ctx)) continue
    const ir = nodeToIR(child, ctx)
    if (ir) children.push(ir)
  }
  return children
}

/**
 * Map SceneNode types to the HTML tag the React adapter will emit.
 * Tags that don't have a Phase 0 mapping (CONNECTOR, SHAPE_WITH_TEXT,
 * CANVAS drops out by returning undefined here.
 */
const TAG_BY_TYPE: Partial<Record<NodeType, string>> = {
  FRAME: 'div',
  RECTANGLE: 'div',
  ROUNDED_RECTANGLE: 'div',
  ELLIPSE: 'div',
  STAR: 'div',
  POLYGON: 'div',
  VECTOR: 'div',
  BOOLEAN_OPERATION: 'div',
  LINE: 'div',
  GROUP: 'div',
  SECTION: 'section',
  COMPONENT: 'div',
  COMPONENT_SET: 'div',
  INSTANCE: 'div',
  TEXT: 'p',
  INPUT: 'input',
  BUTTON: 'button',
  SELECT: 'select',
  CHECKBOX: 'input',
  FORM: 'form',
  LIST: 'div',
  // Phase 2 §8
  RADIO: 'div',
  TEXTAREA: 'textarea',
  DATEPICKER: 'input',
  SWITCH: 'input'
}

const CONTAINER_TYPES_FOR_RECURSION: ReadonlySet<NodeType> = new Set([
  'FRAME',
  'RECTANGLE',
  'ROUNDED_RECTANGLE',
  'ELLIPSE',
  'GROUP',
  'SECTION',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE',
  'FORM'
  // 'LIST' deliberately excluded: Phase 2 §9 routes LIST through
  // collectListDirective so its children become an IRList template rather
  // than statically emitted siblings.
])

function collectElementChildren(
  node: SceneNode,
  ctx: WalkCtx,
  children: IRNode[],
  rawHTML: string | undefined,
  module: IRModule | null
): void {
  if (rawHTML !== undefined && !module) return
  collectChildNodes(node, ctx, children)
}

function applicationShellContext(node: SceneNode, ctx: WalkCtx): WalkCtx {
  if (!ctx.applicationPageStates || !ctx.applicationShellNodeIds) return ctx
  return {
    ...ctx,
    states: ctx.applicationShellNodeIds.has(node.id) ? new Map() : ctx.applicationPageStates
  }
}

export function nodeToIR(node: SceneNode, ctx: WalkCtx): IRNode | null {
  node = shaderContentNode(ctx.graph, node)
  ctx = applicationShellContext(node, ctx)
  // Phase 3 §8 — a registered COMPONENT master, or a clean INSTANCE of one,
  // renders as `<Name className="..." />` (the shared subtree lives in the
  // emitted component file). Dirty instances (with overrides) and unregistered
  // components fall through to normal inline emission.
  const componentRef = resolveComponentRef(node, ctx)
  if (componentRef) return componentRef

  // Phase 3 §3.v4 step 8 — CHECKBOX with options[] becomes a multi-select
  // group: render as a <div> wrapper with N child <input type="checkbox">
  // (mirrors RADIO). Without options it stays the single-input boolean
  // toggle from §3.x / §3.v4.
  const tag = isCheckboxGroup(node) ? 'div' : TAG_BY_TYPE[node.type]
  if (!tag) return null

  warnUnsupportedVisualSemantics(node, ctx)

  const module = collectCompilerModule(node, ctx.warnings, BUILTIN_COMPILER_MODULE_REGISTRY)
  const visualNode = avatarHostStyleNode(node, module)
  let className = tailwindClassName(visualNode, ctx.graph, ctx.styleOptions)
  // Phase 4 §24.3: an `interactiveProps.aspectRatio` adds `aspect-[w/h]` to any
  // node (most useful on image / media containers, but not limited to them).
  className = appendAspectRatio(className, node, ctx)
  // Phase 4 §24 v2/v7: Figma visual fills become background classes. Single
  // fills keep the old compact utilities; multiple fills are collapsed into
  // one CSS multi-background so layers don't overwrite each other.
  className = appendVisualFillClasses(className, visualNode, ctx)
  // Phase 4 §24.1: a node carrying `interactiveProps.image` renders as a void
  // `<img>` leaf — resolved + returned here so it skips the control / vector /
  // child-recursion path (an image has none). Events (e.g. onClick) still apply.
  const image = resolveImageNode(visualNode, ctx)
  if (image) {
    collectGeneratedEffect(node, ctx.warnings, false)
    return wrapConditional(node, buildImageElement(node, ctx, className, image), ctx)
  }
  // Phase 3 §3.v5 — RADIO / CHECKBOX-group wrappers get a vertical option-stack.
  className = applyOptionGroupWrapper(className, node)
  const attrs: Record<string, IRAttrValue> = {}
  const children: IRNode[] = []

  applyInteractiveProps(node, attrs, children, ctx)
  collectNativeButtonDisabledBinding(
    node,
    module,
    attrs,
    ctx.warnings,
    (source) => resolveReactiveExpr(node, source, 'button-disabled-binding', ctx)?.ast
  )
  collectContentModuleLanguage(node, module, attrs)
  applyBoundVariableStyles(node, ctx, attrs)
  collectAvatarImage(node, module, (fill) => registerImageFillAsset(fill, node, ctx), ctx.warnings)
  collectVRTourSampleAssets(node.id, module, ctx.graph, ctx.assets, ctx.warnings)
  collectVRTourBinding(node, module, ctx)
  collectUploadButtonDisabledBinding(
    node,
    module,
    attrs,
    ctx.warnings,
    (source) =>
      resolveReactiveExpr(node, source, 'upload-button-binding', { ...ctx, inScope: new Set() })
        ?.ast
  )
  collectPaginationModuleBindings(
    node,
    module,
    attrs,
    ctx,
    (source) => resolveReactiveExpr(node, source, 'pagination-binding', ctx)?.ast
  )
  collectModuleDataBinding(
    node,
    module,
    ctx,
    (source) => resolveReactiveExpr(node, source, 'module-data-binding', ctx)?.ast
  )
  collectModuleValueFields(node, module, ctx, attrs)
  collectStepperModuleBindings(node, module, attrs, ctx)
  markFormManagedModuleFields(module, ctx.inForm)
  applyModuleFieldValidation(node, module, ctx)
  collectVideoModuleBindings(
    node,
    module,
    attrs,
    ctx.warnings,
    (source) => resolveReactiveExpr(node, source, 'video-binding', ctx)?.ast
  )

  // Icon nodes (a vector shape, or an all-vector container — see isVectorIcon)
  // emit their geometry as one inline SVG; the wrapper keeps layout/size classes
  // but sheds paint classes, and no children are collected (a folded container
  // is rendered whole by renderNodesToSVG). The branching lives in
  // resolveVectorSvg / collectChildNodes so nodeToIR stays under the complexity
  // gate.
  const vector = resolveVectorSVG(node, ctx.graph, className, module !== null)
  className = vector.className
  collectElementChildren(node, ctx, children, vector.extra.rawHtml, module)
  collectModuleContentSlots(node, module, ctx.graph, children, ctx.warnings)
  className = backendListContainerClassName(className, children)

  const events = resolveEvents(
    node,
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
    (node.events?.onClick?.length ?? 0) > 0
  )

  // §18/§3.x/§15: the mutually-exclusive interactive control descriptors —
  // file upload > controlled value > UI-kit control hint. Folded into one helper
  // (with its own side effects) to keep nodeToIR under the complexity gate.
  const controls = resolveControlDescriptors(node, ctx, attrs, children, module)

  // Phase 3 §8 v3: inside a component body, a child with a `:fills` override
  // slot emits `className={prop}` so an instance can re-style it; the static
  // `className` above is the prop default (and what Tailwind safelists).
  const propOverrides = componentBodyPropOverrides(node, ctx, attrs)

  // Phase 4 §15.1: tag a card-like container FRAME so a UI-kit adapter can wrap
  // it in `<Card>`. Kit-agnostic — the plain emit ignores it (byte-identical).
  const semantics = resolveElementSemantics(node, ctx)

  const motion = collectNodeMotion(
    node,
    ctx.warnings,
    vector.extra.rawHtml === undefined ? (node.type === 'TEXT' ? 'text' : 'box') : 'vector',
    ctx.motionCache
  )
  const motionSceneFields = collectFrameMotionSceneFields(node, ctx.graph, ctx.warnings)
  const motionDriverFields = collectElementMotionDriverFields(node, ctx)
  const generatedEffect = collectGeneratedEffect(
    node,
    ctx.warnings,
    vector.extra.rawHtml === undefined &&
      !['input', 'img', 'br', 'hr', 'meta', 'link'].includes(tag)
  )
  const element: IRElement = {
    kind: 'element',
    sourceId: node.id,
    ...collectLayoutFields(visualNode, ctx.graph, ctx.styleOptions),
    ...prototype,
    ...(motion ? { motion } : {}),
    ...motionSceneFields,
    ...motionDriverFields,
    ...(generatedEffect ? { generatedEffect } : {}),
    tag: semantics.link ? 'a' : tag,
    className,
    ...propOverrides,
    attrs,
    children,
    ...(module ? { module } : {}),
    ...(events && Object.keys(events).length > 0 ? { events } : {}),
    ...controls,
    ...(node.type === 'SELECT' && optionSource(node.interactiveProps ?? {})
      ? { selectOptionsSource: true as const }
      : {}),
    ...selectFeatures(node),
    ...inputSuggestionFeatures(node, ctx.warnings),
    ...inputControlFeatures(node, ctx.warnings),
    ...semantics,
    ...vector.extra
  }
  applyFormValidation(node, element, ctx)
  return wrapConditional(node, element, ctx)
}

function componentBodyPropOverrides(
  node: SceneNode,
  ctx: WalkCtx,
  attrs: Record<string, IRAttrValue>
): Pick<IRElement, 'classNameProp' | 'classNamePropFallback' | 'styleProp' | 'stylePropFallback'> {
  const slot = ctx.componentPropSlots?.get(node.id)
  const classNameProp = slot?.className?.name
  const styleProp = slot?.style?.name
  return {
    ...(classNameProp ? { classNameProp } : {}),
    // Phase 3 §8 v5: in a variant subtree the prop spans variants with
    // different static defaults → emit `className={prop ?? "ownClasses"}`.
    ...(classNameProp && ctx.variantBody ? { classNamePropFallback: true } : {}),
    ...(styleProp ? { styleProp } : {}),
    ...(styleProp && (ctx.variantBody || attrs.style) ? { stylePropFallback: true } : {})
  }
}

/**
 * Collect an element's children: TEXT bindings/literals, a LIST directive, or
 * the recursive container children. Extracted from nodeToIR so the icon-fold
 * path can skip it (a folded icon renders its whole subtree as one SVG) and to
 * keep nodeToIR under the cyclomatic-complexity gate.
 */
function collectChildNodes(node: SceneNode, ctx: WalkCtx, children: IRNode[]): void {
  if (node.type === 'TEXT') {
    const binding = resolveTextBinding(
      node,
      ctx.states,
      ctx.warnings,
      ctx.inScope,
      ctx.docStates,
      ctx.docStateReads
    )
    // Phase 3 §8 v2: inside a component body, a TEXT node that an instance
    // overrides becomes a `{prop}` slot instead of a literal, so each usage
    // can pass its own text. A real binding still wins (component bodies have
    // empty page-state, so this only matters if a docState binding exists).
    const textProp = ctx.componentPropSlots?.get(node.id)?.text
    if (binding) {
      children.push(binding)
    } else if (textProp) {
      // Phase 3 §8 v5: in a COMPONENT_SET variant subtree, emit
      // `{prop ?? "thisVariantsOwnText"}` so an un-passed prop keeps each
      // variant's own default; a plain component (single body) emits `{prop}`
      // and defaults via the signature.
      children.push({
        kind: 'expression',
        ast: { kind: 'ident', name: textProp.name },
        references: [textProp.name],
        ...(ctx.variantBody ? { fallback: node.text } : {})
      })
    } else if (node.text) {
      children.push(displayText(node.text, ctx))
    }
  }

  if (node.type === 'LIST') {
    const dataSourceRef = (node.interactiveProps as { dataSourceRef?: unknown } | undefined)
      ?.dataSourceRef
    // A LIST is also a visual authoring container. Only switch it into dynamic
    // template mode when the author actually configured a datasource. This
    // preserves ordinary LIST children (including multiple rows) in compiled
    // output while keeping the established first-child template semantics for
    // real state/document/Supabase-backed lists.
    if (dataSourceRef == null) {
      collectAuthoredChildren(node, ctx, children)
      return
    }

    const irList = collectListDirective(node, ctx, nodeToIR)
    if (irList) {
      children.push(irList)
    } else {
      // A broken dynamic reference should not erase the author's canvas. Keep
      // the warning from collectListDirective, then degrade to the static
      // children so preview remains visually faithful and recoverable.
      collectAuthoredChildren(node, ctx, children)
    }
  } else if (CONTAINER_TYPES_FOR_RECURSION.has(node.type)) {
    collectAuthoredChildren(node, ctx, children)
  }
}

function collectAuthoredChildren(node: SceneNode, ctx: WalkCtx, children: IRNode[]): void {
  const childCtx = node.type === 'FORM' && !ctx.inForm ? { ...ctx, inForm: true } : ctx
  for (const child of node.childIds.flatMap((id) => ctx.graph.getNode(id) ?? [])) {
    if (!shouldEmitChild(child, ctx)) continue
    const ir = nodeToIR(child, childCtx)
    if (ir) children.push(ir)
  }
}

function collectElementMotionDriverFields(
  node: SceneNode,
  ctx: WalkCtx
): Pick<IRElement, 'motionDrivers' | 'motionDriverMarker'> {
  const motionDrivers = collectNodeMotionDrivers(ctx.graph, node, ctx.warnings)
  return {
    ...(motionDrivers ? { motionDrivers } : {}),
    ...(ctx.motionDriverNodeIds.has(node.id) ? { motionDriverMarker: true } : {})
  }
}
