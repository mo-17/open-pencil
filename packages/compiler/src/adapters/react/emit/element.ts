import { emitReactBackendListStatus } from '#compiler/adapters/backend-client/list/status'
import {
  nodeHasFieldValidation,
  validationErrorExpression
} from '#compiler/adapters/form-validation'
import { reactModuleDataBinding } from '#compiler/adapters/module-data'
import { reactModuleValueBindings } from '#compiler/adapters/module-values'
import { reactStepperBindings } from '#compiler/adapters/navigation/stepper/bindings'
import { reactPaginationBindings } from '#compiler/adapters/pagination/bindings'
import type { IRElement, IRLucideIcon, IRNode, IROverlay } from '#compiler/ir/types'
import { moduleContentNodes } from '#compiler/modules/content-slots'

import { collectReferences, emitExpression } from '@open-pencil/lowcode'

import { VALIDATION_ERROR_CLASS } from '../lowcode/validation'
import { requireReactModuleAdapter } from '../modules/registry'
import type { ReactModuleAdapter } from '../modules/types'
import { motionToken } from '../motion/key'
import { instrumentVectorMotionHTML } from '../motion/target'
import { emitEnhancedSelect } from '../select/emit'
import type { UIKitAdapter } from '../ui-kit/types'
import { componentRefAttrs, formatAttrs } from './element/attributes'
import {
  formResetAttribute,
  prototypeAttrs,
  motionSceneOwnerAttrs,
  motionDriverAttrs,
  generatedEffectAttrs
} from './element/decoration'
import { eventHandlerOptions, eventRequestTiming, requestStateAttrs } from './element/events'
import {
  emitText,
  emitExpressionWithFallback,
  injectKey,
  tryInlineSingleChild,
  joinAttrs,
  escapeAttr,
  joinClass
} from './element/literals'
import { emitPictureElement } from './element/media'
import { ensureCardClipClass, displayAttrs, kitTagName } from './element/ui-kit'
import { emitValidationSummary } from './element/validation-summary'
import { emitEventHandler } from './event'
export { controlledWriteCall } from './element/controls'

/** Tags that must self-close in JSX (no children). */
const VOID_TAGS: ReadonlySet<string> = new Set(['input', 'br', 'hr', 'img', 'meta', 'link'])

/**
 * IR → JSX source string. Pure, single-pass, no scene-graph access — the
 * adapter layer's contract.
 *
 * Indent is in two-space units, matching the surrounding `App.tsx` template.
 *
 * `devMode` toggles the canvas↔preview bridge hook: when true, every element
 * is tagged with `data-node-id="<sceneId>"` so the bridge runtime can map a
 * DOM click back to a SceneNode. Off for production / CLI export.
 *
 * Phase 3 §15: `uiKit`, when set, rewrites interactive element tags
 * (`<button>` → `<Button>` etc.) to the kit's component; the design classes
 * and event/controlled props pass straight through. Null → plain HTML tags.
 */
export function emitElement(
  node: IRNode,
  indent: number,
  devMode = false,
  uiKit: UIKitAdapter | null = null
): string {
  const pad = '  '.repeat(indent)

  if (node.kind === 'text') {
    return `${pad}${emitText(node)}`
  }

  if (node.kind === 'expression') {
    // Phase 3 §8 v5: a COMPONENT_SET variant text prop carries a per-variant
    // fallback → `{prop ?? "thisVariantsOwnText"}`.
    return `${pad}{${emitExpressionWithFallback(node)}}`
  }

  if (node.kind === 'conditional') {
    // Phase 2 §9: `{(<expr>) && (<consequent>)}`. Trailing parens around the
    // consequent let it span multiple lines without confusing the `&&`.
    const inner = emitElement(node.consequent, indent + 1, devMode, uiKit)
    return `${pad}{!!(${emitExpression(node.ast)}) && (\n${inner}\n${pad})}`
  }

  if (node.kind === 'componentRef') {
    // Phase 3 §8: `<Name className="..." />`. The shared subtree lives in the
    // emitted component file; the usage site supplies its own root classes.
    // Phase 3 §8 v2: text-only instances pass their overridden text as props.
    const attrs = componentRefAttrs(node, devMode)
    return `${pad}<${node.name}${attrs} />`
  }

  if (node.kind === 'list') {
    // Phase 2 §9: `{(<arr>).map((item, index) => (<template/>))}`. The
    // template inherits the adapter's data-node-id when devMode is on.
    // React needs `key=` on the iterated element; we inject it into the
    // template's first JSX opening tag so even an IRConditional template
    // ends up with the key on the inner element rather than the `&&`.
    const template = emitListTemplate(node.template, node.indexName, indent + 1, devMode, uiKit)
    const tpl = nodeHasFieldValidation(node.template)
      ? `((__opValidationIteration: readonly number[]) => (\n${template}\n${pad}))([...__opValidationIteration, ${node.indexName}])`
      : template
    return (
      emitReactBackendListStatus(node, indent) +
      `${pad}{(${node.arrayName}).map((${node.itemName}, ${node.indexName}) => (\n` +
      `${tpl}\n` +
      `${pad}))}`
    )
  }

  if (node.selectEmptyOptionGuard) {
    const guard = node.selectEmptyOptionGuard
    const params = collectReferences(guard.value).has(guard.indexName)
      ? `${guard.itemName}, ${guard.indexName}`
      : guard.itemName
    const condition = `!(${guard.arrayName}).some((${params}) => (${emitExpression(guard.value)}) === "")`
    return `${pad}{${condition} && (\n${emitTagElement(node, indent + 1, devMode, uiKit)}\n${pad})}`
  }
  return emitTagElement(node, indent, devMode, uiKit)
}

/** A map callback is a JavaScript expression, so conditional templates omit JSX child braces. */
function emitListTemplate(
  node: IRNode,
  indexName: string,
  indent: number,
  devMode: boolean,
  uiKit: UIKitAdapter | null
): string {
  if (node.kind === 'conditional') {
    const pad = '  '.repeat(indent)
    const inner = emitListTemplate(node.consequent, indexName, indent + 1, devMode, uiKit)
    return `${pad}!!(${emitExpression(node.ast)}) && (\n${inner}\n${pad})`
  }
  return injectKey(emitElement(node, indent, devMode, uiKit), indexName)
}

/** Enhanced fields reuse the native field attributes, binding and validation events. */
function emitEnhancedField(node: IRElement, indent: number, devMode: boolean): string | null {
  const pad = '  '.repeat(indent)
  const resetKey = node.controlled
    ? ` formResetFieldKey=${JSON.stringify(`${node.controlled.write.kind}:${node.controlled.write.name}`)}`
    : ''
  if (node.inputControl) {
    const { attrsStr } = tagOpenParts(node, devMode, null)
    const externalRebase = node.validation
      ? ` onExternalRebase={() => __resetFieldValidation(${JSON.stringify(node.validation.key)})}`
      : ''
    return `${pad}<__OpenPencilInputControl ${attrsStr} config={${JSON.stringify(node.inputControl)}}${resetKey}${externalRebase} />`
  }
  if (node.inputSuggestions) {
    const { attrsStr } = tagOpenParts(node, devMode, null)
    const externalRebase = node.validation
      ? ` onExternalRebase={() => __resetFieldValidation(${JSON.stringify(node.validation.key)})}`
      : ''
    return `${pad}<__OpenPencilAutocomplete ${attrsStr} suggestions={${JSON.stringify(node.inputSuggestions)}}${resetKey}${externalRebase} />`
  }

  if (node.selectFeatures)
    return emitEnhancedSelect(node, tagOpenParts(node, devMode, null).attrsStr, indent)

  return null
}

/** Emit a plain element node (the `kind === 'element'` tail of `emitElement`).
 *  Phase 4 §19: a validated field is wrapped in a fragment with a per-field
 *  error `<p>` — the inner element is built one level deeper so it nests under
 *  the `<>`. Split from the core builder to avoid re-wrapping on recursion. */
function emitTagElement(
  node: IRElement,
  indent: number,
  devMode: boolean,
  uiKit: UIKitAdapter | null
): string {
  if (node.validation) {
    const inner = emitTagElementCore(node, indent + 1, devMode, uiKit)
    return wrapValidatedField(inner, node.validation.key, indent)
  }
  return emitTagElementCore(node, indent, devMode, uiKit)
}

/** Phase 4 §19: wrap a validated field's emitted element in a fragment that
 *  also renders its current error message below it. */
function wrapValidatedField(inner: string, key: string, indent: number): string {
  const pad = '  '.repeat(indent)
  const errPad = '  '.repeat(indent + 1)
  const k = JSON.stringify(key)
  return [
    `${pad}<>`,
    inner,
    `${errPad}{__fieldErrors[${k}] && (`,
    `${errPad}  <p id={${validationErrorExpression(key)}} className="${VALIDATION_ERROR_CLASS}" role="alert">{__fieldErrors[${k}]}</p>`,
    `${errPad})}`,
    `${pad}</>`
  ].join('\n')
}

/** The `<tag attrs>children` / void / inline-single-child / UI-kit composed
 *  control forms. Split out to keep `emitElement` under the complexity gate and
 *  to let `emitTagElement` wrap a validated field without recursing. */
function emitTagElementCore(
  node: IRElement,
  indent: number,
  devMode: boolean,
  uiKit: UIKitAdapter | null
): string {
  const pad = '  '.repeat(indent)

  if (node.overlay) return emitOverlayElement(node, indent, devMode, uiKit)
  if (node.module) {
    const moduleAdapter = requireReactModuleAdapter(node.module)
    return emitModuleElement(node, moduleAdapter, indent, devMode, uiKit)
  }
  if (node.icon) return emitLucideIconElement(node, indent, devMode)

  const enhancedField = emitEnhancedField(node, indent, devMode)
  if (enhancedField !== null) return enhancedField

  // Phase 3 §15 Phase B: a marked form control (SELECT/CHECKBOX/SWITCH/RADIO)
  // may be emitted as a composed kit component (`<Select><SelectTrigger>…`),
  // owning its own event-API translation + markup. Null → plain-HTML fallback.
  const kitControl = tryEmitKitControl(node, indent, devMode, uiKit)
  if (kitControl !== null) return kitControl
  const kitDisplay = tryEmitKitDisplay(node, indent, devMode, uiKit)
  if (kitDisplay !== null) return kitDisplay

  const { attrsStr, tagName } = tagOpenParts(node, devMode, uiKit)
  const { emittedTag, nativeNumberProps } = nativeNumberTag(node, tagName)
  const opening = attrsStr
    ? `<${emittedTag} ${attrsStr}${nativeNumberProps}`
    : `<${emittedTag}${nativeNumberProps}`

  // Vector-shape nodes carry their geometry as inline SVG via
  // dangerouslySetInnerHTML (React forbids combining it with children, so the
  // collect pass leaves `children` empty when `rawHtml` is set).
  if (node.rawHtml !== undefined) {
    const rawHTML = node.motion
      ? instrumentVectorMotionHTML(node.rawHtml, node.motion, node.sourceId)
      : node.rawHtml
    return `${pad}${opening} dangerouslySetInnerHTML={{ __html: ${JSON.stringify(rawHTML)} }} />`
  }

  if (node.tag === 'img' && node.image?.sources && node.image.sources.length > 0) {
    return emitPictureElement(opening, node.image, indent)
  }

  if (VOID_TAGS.has(node.tag) || node.children.length === 0) {
    return `${pad}${opening} />`
  }

  // Inline single-child text/expression for compactness: <p>{count}</p>.
  const inlined = tryInlineSingleChild(node.children, opening, pad, emittedTag)
  if (inlined !== undefined) return inlined

  const lines = [`${pad}${opening}>`]
  if (node.formValidationSummary && node.formValidationKeys) {
    lines.push(
      emitValidationSummary(
        node.formValidationKeys,
        node.formValidationSummary.title,
        indent + 1,
        node.formValidationMountedOnly
      )
    )
  }
  for (const child of node.children) lines.push(emitElement(child, indent + 1, devMode, uiKit))
  lines.push(`${pad}</${emittedTag}>`)
  return lines.join('\n')
}

function nativeNumberTag(
  node: IRElement,
  tagName: string
): { emittedTag: string; nativeNumberProps: string } {
  if (node.tag !== 'input' || node.controlled?.write.targetType !== 'number')
    return { emittedTag: tagName, nativeNumberProps: '' }
  if (node.inputControl !== undefined) return { emittedTag: tagName, nativeNumberProps: '' }
  const as = tagName === 'input' ? '' : ` as={${tagName}}`
  const resetKey = `${node.controlled.write.kind}:${node.controlled.write.name}`
  const externalRebase = node.validation
    ? ` onExternalRebase={() => __resetFieldValidation(${JSON.stringify(node.validation.key)})}`
    : ''
  return {
    emittedTag: '__OpenPencilNumberInput',
    nativeNumberProps: `${as} formResetFieldKey=${JSON.stringify(resetKey)}${externalRebase}`
  }
}

/** Emit a validated trusted module through its generated local React component.
 * Ordinary host attrs preserve layout, events, selection, prototype and Motion. */
function emitModuleElement(
  node: IRElement,
  adapter: ReactModuleAdapter,
  indent: number,
  devMode: boolean,
  uiKit: UIKitAdapter | null
): string {
  const pad = '  '.repeat(indent)
  const change = moduleChangeEvent(adapter)
  const hostNode = change ? { ...node, events: { ...node.events } } : node
  if (change && hostNode.events) delete hostNode.events.onChange
  const { attrsStr } = tagOpenParts(hostNode, devMode, null)
  const attrs = attrsStr === '' ? '' : ` ${attrsStr}`
  const changeProp = moduleChangeProp(node, change)
  const panorama =
    node.module?.panoramaUrlExpr && adapter.pluginId === 'open-pencil.vr-tour'
      ? ` panoramaBound panoramaUrl={(() => { try { return ${emitExpression(node.module.panoramaUrlExpr)} } catch { return undefined } })()}`
      : ''
  const video = videoModuleBindings(node)
  const uploadDisabled =
    node.module?.uploadDisabledExpr && adapter.pluginId === 'open-pencil.upload-button'
      ? ` disabled={(() => { try { return (${emitExpression(node.module.uploadDisabledExpr)} as unknown) !== false } catch { return true } })()}`
      : ''
  const slots = moduleContentNodes(node)
  const content = slots?.map((slot) => ({
    name: slot.name,
    source: `<>${slot.nodes.map((child) => emitElement(child, indent + 2, devMode, uiKit)).join('\n')}</>`
  }))
  const slotProps = moduleContentProps(content, adapter.moduleType, adapter.pluginId)
  const opening = `${pad}<${adapter.componentName} config={${JSON.stringify(node.module?.payload)}}${panorama}${video}${uploadDisabled}${reactModuleDataBinding(node.module)}${reactPaginationBindings(node.module)}${reactStepperBindings(node.module)}${reactModuleValueBindings(node.module)}${attrs}${changeProp}${slotProps}`
  if (slots || node.children.length === 0) return `${opening} />`
  return [
    `${opening}>`,
    ...node.children.map((child) => emitElement(child, indent + 1, devMode, uiKit)),
    `${pad}</${adapter.componentName}>`
  ].join('\n')
}

function moduleChangeEvent(
  adapter: ReactModuleAdapter
): { prop: string; value: string } | undefined {
  if (adapter.pluginId === 'open-pencil.stepper' && adapter.moduleType === 'stepper')
    return { prop: 'onStepsChange', value: 'currentIndex' }
  if (adapter.pluginId === 'open-pencil.data-grid' && adapter.moduleType === 'data-grid')
    return { prop: 'onRowSelect', value: 'row' }
  return undefined
}

function moduleChangeProp(node: IRElement, change: ReturnType<typeof moduleChangeEvent>): string {
  if (!change || !node.events?.onChange?.length) return ''
  return ` ${change.prop}={${emitEventHandler(node.events.onChange, {
    ...eventHandlerOptions(
      'onChange',
      change.value === 'row'
        ? undefined
        : eventRequestTiming(node.sourceId, 'onChange', node.events.onChange)
    ),
    eventLocals: false,
    prelude: ['const $event = e', 'const $value = e.detail.' + change.value]
  })}}`
}

function moduleContentProps(
  content: { name: string; source: string }[] | undefined,
  moduleType: string,
  pluginId: string
): string {
  if (!content) return ''
  if (
    moduleType === 'modal' ||
    moduleType === 'popover' ||
    (pluginId === 'open-pencil.slide-menu' && moduleType === 'slide-menu')
  )
    return content[0] ? ` content={${content[0].source}}` : ''
  return ` panels={{${content.map((slot) => `${JSON.stringify(slot.name)}: (${slot.source})`).join(',')}}}`
}

function videoModuleBindings(node: IRElement): string {
  if (node.module?.pluginId !== 'open-pencil.video' || node.module.moduleType !== 'video') return ''
  return (['Src', 'Poster'] as const)
    .map((key) => {
      const ast = key === 'Src' ? node.module?.videoSrcExpr : node.module?.videoPosterExpr
      if (!ast) return ''
      return ` ${key.toLowerCase()}Bound video${key}={(() => { try { return ${emitExpression(ast)} } catch { return undefined } })()}`
    })
    .join('')
}

function tagOpenParts(
  node: IRElement,
  devMode: boolean,
  uiKit: UIKitAdapter | null
): { attrsStr: string; tagName: string } {
  const className = ensureCardClipClass(node)
  const requestState = requestStateAttrs(node)
  const standardAttrs = formatAttrs(
    className,
    node.attrs,
    node.events,
    devMode || node.motion || node.motionScene || node.motionDriverMarker || node.motionDrivers
      ? node.sourceId
      : undefined,
    node.motion ? motionToken(node.motion) : undefined,
    node.controlled,
    node.upload,
    node.classNameProp,
    node.classNamePropFallback,
    node.styleProp,
    node.stylePropFallback,
    node.validation?.key,
    node.formValidationKeys,
    node.image,
    node.link,
    node.sourceId,
    requestState.overriddenAttrs,
    node.formValidationMountedOnly,
    node.validationScopeMarker,
    devMode
  )
  const baseAttrsStr = joinAttrs(
    standardAttrs,
    formResetAttribute(node),
    requestState.attrs,
    prototypeAttrs(node),
    motionSceneOwnerAttrs(node),
    motionDriverAttrs(node),
    generatedEffectAttrs(node)
  )
  const displayMapping = node.displayKind ? uiKit?.mapDisplay?.(node.displayKind) : undefined
  const attrsStr = displayMapping ? displayAttrs(baseAttrsStr, node) : baseAttrsStr
  return { attrsStr, tagName: kitTagName(node, uiKit, displayMapping) }
}

/** Phase 4 §23: emit a validated named lucide-react icon. It is a leaf SVG
 *  component, but className/events/dev ids still ride the authored node so it
 *  behaves like the other compiled primitives. */
function emitLucideIconElement(node: IRElement, indent: number, devMode: boolean): string {
  const icon = node.icon
  if (!icon) return emitTagElementCore(node, indent, devMode, null)
  const pad = '  '.repeat(indent)
  const attrsStr = formatAttrs(
    node.className,
    node.attrs,
    node.events,
    devMode || node.motion ? node.sourceId : undefined,
    node.motion ? motionToken(node.motion) : undefined,
    undefined,
    undefined,
    node.classNameProp,
    node.classNamePropFallback,
    node.styleProp,
    node.stylePropFallback,
    undefined,
    undefined,
    undefined,
    undefined,
    node.sourceId
  )
  const iconAttrs = lucideIconAttrParts(icon)
  const allAttrs = [attrsStr, prototypeAttrs(node), ...iconAttrs]
    .filter((part) => part !== '')
    .join(' ')
  return allAttrs ? `${pad}<${icon.name} ${allAttrs} />` : `${pad}<${icon.name} />`
}

function lucideIconAttrParts(icon: IRLucideIcon): string[] {
  const parts: string[] = []
  if (icon.size !== undefined) parts.push(`size={${icon.size}}`)
  if (icon.color !== undefined) parts.push(`color="${escapeAttr(icon.color)}"`)
  if (icon.strokeWidth !== undefined) parts.push(`strokeWidth={${icon.strokeWidth}}`)
  if (icon.ariaLabel !== undefined) {
    parts.push(`role="img"`)
    parts.push(`aria-label="${escapeAttr(icon.ariaLabel)}"`)
  } else {
    parts.push(`aria-hidden="true"`)
  }
  return parts
}

const OVERLAY_SHELL_CLASS: Record<IROverlay['kind'], string> = {
  modal: 'fixed inset-0 z-50 flex items-center justify-center',
  drawer: 'fixed inset-0 z-50 flex justify-end',
  popover: 'fixed inset-0 z-50 flex items-center justify-center',
  tooltip: 'fixed inset-0 z-50 flex items-center justify-center pointer-events-none'
}

const OVERLAY_PANEL_CLASS: Record<IROverlay['kind'], string> = {
  modal: 'relative z-10',
  drawer: 'relative z-10 h-full',
  popover: 'relative z-10',
  tooltip: 'relative z-10 pointer-events-auto'
}

const OVERLAY_BACKDROP_CLASS = 'absolute inset-0 bg-foreground/50'

export const OVERLAY_RUNTIME_CLASSES: readonly string[] = [
  ...Object.values(OVERLAY_SHELL_CLASS).flatMap((s) => s.split(/\s+/)),
  ...Object.values(OVERLAY_PANEL_CLASS).flatMap((s) => s.split(/\s+/)),
  ...OVERLAY_BACKDROP_CLASS.split(/\s+/)
]

/** Phase 4 §21: render a FRAME overlay as a conditional fixed shell. The IR
 *  element is the panel; this wrapper supplies backdrop/positioning and keeps
 *  the normal element emitter responsible for the panel's attrs/children. */
function emitOverlayElement(
  node: IRElement,
  indent: number,
  devMode: boolean,
  uiKit: UIKitAdapter | null
): string {
  const overlay = node.overlay
  if (!overlay) return emitTagElementCore(node, indent, devMode, uiKit)
  const pad = '  '.repeat(indent)
  const shellPad = '  '.repeat(indent + 1)
  const backdropPad = '  '.repeat(indent + 2)
  const panel = emitTagElementCore(
    {
      ...node,
      overlay: undefined,
      className: joinClass(node.className, OVERLAY_PANEL_CLASS[overlay.kind])
    },
    indent + 2,
    devMode,
    uiKit
  )
  const backdrop = overlay.closeOnBackdrop
    ? `${backdropPad}<button type="button" aria-label="Close overlay" className="${OVERLAY_BACKDROP_CLASS}" onClick={() => setDocState(${JSON.stringify(overlay.openRef)}, false)} />`
    : `${backdropPad}<div aria-hidden="true" className="${OVERLAY_BACKDROP_CLASS}" />`
  return [
    `${pad}{${overlay.openRef} && (`,
    `${shellPad}<div className="${OVERLAY_SHELL_CLASS[overlay.kind]}" role="presentation">`,
    backdrop,
    panel,
    `${shellPad}</div>`,
    `${pad})}`
  ].join('\n')
}

/** Phase 3 §15 Phase B — emit a marked form control as a composed UI-kit
 *  component, or null to fall back to the plain-HTML path. Extracted from
 *  `emitElement` to keep it under the complexity gate. */
function tryEmitKitControl(
  node: IRElement,
  indent: number,
  devMode: boolean,
  uiKit: UIKitAdapter | null
): string | null {
  if (!uiKit?.emitControl || !node.controlKind) return null
  return uiKit.emitControl(node, {
    indent,
    devMode,
    emitChild: (child, childIndent) => emitElement(child, childIndent, devMode, uiKit),
    escapeAttr
  })
}

function tryEmitKitDisplay(
  node: IRElement,
  indent: number,
  devMode: boolean,
  uiKit: UIKitAdapter | null
): string | null {
  if (!uiKit?.emitDisplay || !node.displayKind) return null
  return uiKit.emitDisplay(node, {
    indent,
    devMode,
    emitChild: (child, childIndent) => emitElement(child, childIndent, devMode, uiKit),
    escapeAttr
  })
}
