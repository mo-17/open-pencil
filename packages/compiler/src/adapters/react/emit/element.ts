import { emitReactBackendListStatus } from '#compiler/adapters/backend-client/list-status'
import { reactFormResetAttribute } from '#compiler/adapters/form-reset'
import {
  nodeHasFieldValidation,
  validationErrorExpression
} from '#compiler/adapters/form-validation'
import { reactModuleDataBinding } from '#compiler/adapters/module-data'
import { reactModuleValueBindings } from '#compiler/adapters/module-values'
import { reactStepperBindings } from '#compiler/adapters/navigation/stepper/bindings'
import { reactPaginationBindings } from '#compiler/adapters/pagination/bindings'
import { previewDebugStep } from '#compiler/adapters/preview-debug/instrument'
import type {
  IRAttrValue,
  IRControlledInput,
  IRElement,
  IREventHandler,
  IREventName,
  IRExpression,
  IRImage,
  IRLink,
  IRLucideIcon,
  IRNode,
  IROverlay,
  IRPrototypeDecoration,
  IRText,
  IRUpload
} from '#compiler/ir/types'
import { moduleContentNodes } from '#compiler/modules/content-slots'
import { compact } from 'es-toolkit'

import { collectReferences, emitExpression } from '@open-pencil/lowcode'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { VALIDATION_ERROR_CLASS, VALIDATION_INVALID_FIELD_CLASS } from '../lowcode/validation'
import { requireReactModuleAdapter } from '../modules/registry'
import type { ReactModuleAdapter } from '../modules/types'
import { motionDriverToken } from '../motion/drivers'
import { motionToken } from '../motion/key'
import { instrumentVectorMotionHTML } from '../motion/target'
import { eventUsesRequestDebounce, eventUsesRequestGate } from '../request-timing'
import { emitEnhancedSelect } from '../select/emit'
import type { UIKitAdapter } from '../ui-kit/types'
import { emitEventHandler, emitFormSubmitHandler } from './event'
import { setterName } from './state'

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

/** §19 follow-up: opt-in FORM-level aggregate over the same field errors used
 *  by the per-field messages. The individual fields remain the source of truth;
 *  this only improves submit-time scanability. */
function emitValidationSummary(
  keys: readonly string[],
  title: string,
  indent: number,
  mountedOnly = false
): string {
  const pad = '  '.repeat(indent)
  const innerPad = '  '.repeat(indent + 1)
  const itemPad = '  '.repeat(indent + 2)
  const ids = keys.map((k) => JSON.stringify(k)).join(', ')
  if (mountedOnly) {
    return `${pad}<__OpenPencilMountedValidationSummary fieldKeys={[${ids}]} errors={__fieldErrors} title={${JSON.stringify(title)}} />`
  }
  return [
    `${pad}{[${ids}].some((id) => __fieldErrors[id]) && (`,
    `${innerPad}<div className="${VALIDATION_ERROR_CLASS}" role="alert">`,
    `${itemPad}<p>${escapeJSXText(title)}</p>`,
    `${itemPad}<ul>`,
    `${itemPad}  {[${ids}].filter((id) => __fieldErrors[id]).map((id) => (`,
    `${itemPad}    <li key={id}>{__fieldErrors[id]}</li>`,
    `${itemPad}  ))}`,
    `${itemPad}</ul>`,
    `${innerPad}</div>`,
    `${pad})}`
  ].join('\n')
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

function formResetAttribute(node: IRElement): string {
  if (node.tag !== 'form') return ''
  const fields = node.formResetFields ?? []
  const validationKeys = node.formValidationKeys ?? []
  if (fields.length === 0 && validationKeys.length === 0) return ''
  return reactFormResetAttribute(fields, validationKeys)
}

function motionSceneOwnerAttrs(node: IRElement): string {
  return node.motionScene ? `data-op-motion-scene-owner="${escapeAttr(node.sourceId)}"` : ''
}

function motionDriverAttrs(node: IRElement): string {
  return node.motionDrivers
    ? `data-op-motion-drivers="${motionDriverToken(node.motionDrivers)}" data-op-motion-scope`
    : ''
}

function generatedEffectAttrs(node: IRElement): string {
  if (!node.generatedEffect) return ''
  return [
    `data-op-generated-effect="${escapeAttr(JSON.stringify(node.generatedEffect))}"`,
    `data-op-generated-effect-node="${escapeAttr(node.sourceId)}"`
  ].join(' ')
}

function prototypeAttrs(node: IRElement): string {
  const runtimeNode =
    node.prototype || node.transitionKey || node.prototypeTarget || node.prototypeOverlayTarget
  if (!runtimeNode) return ''
  const attrs = [prototypeValueAttr('data-op-prototype-node', node.sourceId, node.prototypeScope)]
  if (node.prototype) attrs.push('data-op-prototype-source')
  if (hasClickPrototype(node.prototype) && !NATIVE_CLICK_TAGS.has(node.tag)) {
    attrs.push('data-op-prototype-keyboard')
    if (!Object.hasOwn(node.attrs, 'role')) attrs.push('role="button"')
    if (!Object.hasOwn(node.attrs, 'tabIndex') && !Object.hasOwn(node.attrs, 'tabindex')) {
      attrs.push('tabIndex={0}')
    }
  }
  if (node.transitionKey) {
    attrs.push(
      prototypeValueAttr('data-op-transition-key', node.transitionKey, node.prototypeScope)
    )
  }
  if (node.prototypeOverlayTarget) {
    attrs.push('data-op-prototype-overlay-target', 'hidden')
  }
  return attrs.join(' ')
}

function prototypeValueAttr(name: string, value: string, scoped: true | undefined): string {
  return scoped
    ? `${name}={${scopedPrototypeValueExpression(value)}}`
    : `${name}="${escapeAttr(value)}"`
}

function scopedPrototypeValueExpression(value: string): string {
  return `JSON.stringify([__opPrototypeScope, ${JSON.stringify(value)}])`
}

const NATIVE_CLICK_TAGS: ReadonlySet<string> = new Set([
  'a',
  'button',
  'input',
  'select',
  'summary',
  'textarea'
])

function hasClickPrototype(prototype: IRPrototypeDecoration['prototype']): boolean {
  return prototype?.connections.some(({ trigger }) => trigger.kind === 'click') ?? false
}

function joinAttrs(...parts: readonly string[]): string {
  return compact(parts).join(' ')
}

/**
 * Phase 4 §15.1 with §6 follow-up: card-like rounded FRAMEs should keep child
 * overflow clipped at compile/runtime even when node.clipsContent is not set.
 * Add overflow-hidden via IR-emitted className so UI-kit wrappers (`<Card>`) and
 * plain `<div>` frames both inherit the expected corner clipping.
 */
function ensureCardClipClass(node: IRElement): string {
  if (node.containerKind !== 'card') return node.className
  if (node.className.includes('overflow-hidden')) return node.className
  return joinClass(node.className, 'overflow-hidden')
}

function kitTagName(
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

function displayAttrs(attrsStr: string, node: IRElement): string {
  const parts: string[] = []
  if (attrsStr !== '') parts.push(attrsStr)
  if (node.display?.variant !== undefined)
    parts.push(`variant="${escapeAttr(node.display.variant)}"`)
  if (node.displayKind === 'progress' && node.display?.value !== undefined) {
    parts.push(`value={${node.display.value}}`)
  }
  return parts.join(' ')
}

/** Compact a single text/expression child onto the element's own line
 *  (`<p>{count}</p>`). Returns undefined when the children don't qualify, so
 *  the caller falls back to the multi-line form. Phase 3 §8 v5: an expression
 *  child keeps its per-variant `?? fallback`. */
function tryInlineSingleChild(
  children: IRNode[],
  opening: string,
  pad: string,
  tag: string
): string | undefined {
  if (children.length !== 1) return undefined
  const only = children[0]
  if (only.kind === 'text') {
    // §9: a translatable text always inlines (`<FormattedMessage/>` is one
    // tag); a plain literal inlines only when single-line.
    if (only.messageId !== undefined || !only.value.includes('\n')) {
      return `${pad}${opening}>${emitText(only)}</${tag}>`
    }
    return undefined
  }
  if (only.kind === 'expression') {
    return `${pad}${opening}>{${emitExpressionWithFallback(only)}}</${tag}>`
  }
  return undefined
}

/** Phase 3 §9 — render a text node: a `<FormattedMessage>` when i18n tagged it
 *  with a `messageId`, otherwise the escaped literal. `defaultMessage` uses the
 *  JS-expression form so newlines/quotes in the source string stay valid.
 *  §9 v4 — when the message carries interpolation `values`, append a
 *  `values={{ name: <expr> }}` prop so ICU placeholders resolve at runtime. */
function emitText(node: IRText): string {
  if (node.messageId !== undefined) {
    const valuesAttr =
      node.values && node.values.length > 0
        ? ` values={{ ${node.values.map((v) => `${v.name}: ${emitExpression(v.ast)}`).join(', ')} }}`
        : ''
    return `<FormattedMessage id="${node.messageId}" defaultMessage={${JSON.stringify(node.value)}}${valuesAttr} />`
  }
  return escapeJSXText(node.value)
}

/** Phase 3 §8 v5: an expression's JS source, with a `?? "literal"` tail when it
 *  carries a per-variant default (COMPONENT_SET text prop). */
function emitExpressionWithFallback(node: IRExpression): string {
  const expr = emitExpression(node.ast)
  return node.fallback !== undefined ? `${expr} ?? ${JSON.stringify(node.fallback)}` : expr
}

function formatAttrs(
  className: string,
  attrs: Record<string, IRAttrValue>,
  events: Partial<Record<IREventName, IREventHandler[]>> | undefined,
  nodeId: string | undefined,
  motionKey: string | undefined,
  controlled: IRControlledInput | undefined,
  upload: IRUpload | undefined,
  classNameProp?: string,
  classNamePropFallback?: boolean,
  styleProp?: string,
  stylePropFallback?: boolean,
  validationKey?: string,
  formValidationKeys?: readonly string[],
  image?: IRImage,
  link?: IRLink,
  requestSourceId?: string,
  overriddenAttrs: ReadonlySet<string> = new Set(),
  formValidationMountedOnly = false,
  validationScopeMarker = false,
  previewDebug = false
): string {
  const parts: string[] = []
  const classAttr = classNameAttr(className, classNameProp, classNamePropFallback)
  if (classAttr) parts.push(validationClassAttr(classAttr, className, validationKey))
  const styleAttr = stylePropAttr(attrs.style, styleProp, stylePropFallback)
  if (styleAttr) parts.push(styleAttr)
  if (nodeId !== undefined) parts.push(`data-node-id="${escapeAttr(nodeId)}"`)
  if (motionKey !== undefined) parts.push(`data-op-motion="${motionKey}"`)
  for (const [key, value] of Object.entries(attrs)) {
    if (overriddenAttrs.has(key)) continue
    if (key === 'style' && styleAttr) continue
    parts.push(formatAttr(key, value))
  }
  // §18: a file-upload INPUT emits `type="file"` + an onChange that uploads to
  // Supabase Storage and preserves the bucket's private/public-read result
  // semantics. It's uncontrolled, so collect leaves `controlled` undefined here.
  if (upload) appendAll(parts, uploadAttrParts(upload))
  // §24.1: an image node emits `src` (literal URL or a bound expression) + alt.
  if (image) appendAll(parts, imageAttrParts(image))
  // §25: a linked element emits `<a href target rel>` attrs.
  if (link) appendAll(parts, linkAttrParts(link))
  if (controlled)
    appendAll(
      parts,
      controlledAttrParts(
        controlled,
        attrs,
        events?.onChange,
        validationKey,
        requestSourceId,
        previewDebug
      )
    )
  // §19: a validated field gets `aria-invalid` + an `onBlur` that validates it.
  if (validationKey !== undefined)
    appendAll(
      parts,
      validationFieldParts(validationKey, events?.onBlur, controlled, validationScopeMarker)
    )
  appendAll(
    parts,
    eventAttrParts(events, formValidationKeys, {
      skip: eventSkipSet(controlled, validationKey),
      requestSourceId,
      mountedOnly: formValidationMountedOnly,
      previewDebug
    })
  )
  return parts.join(' ')
}

function validationClassAttr(
  classAttr: string,
  className: string,
  validationKey: string | undefined
): string {
  if (validationKey === undefined) return classAttr
  const k = JSON.stringify(validationKey)
  if (classAttr.startsWith('className="') && classAttr.endsWith('"')) {
    // JSX attributes decode HTML entities; JavaScript expressions do not.
    // Keep the original classes when adding validation state to the expression.
    return `className={${JSON.stringify(className)} + (__fieldErrors[${k}] ? " ${VALIDATION_INVALID_FIELD_CLASS}" : "")}`
  }
  if (classAttr.startsWith('className={') && classAttr.endsWith('}')) {
    const expression = classAttr.slice('className={'.length, -1)
    return `className={(${expression}) + (__fieldErrors[${k}] ? " ${VALIDATION_INVALID_FIELD_CLASS}" : "")}`
  }
  return classAttr
}

function classNameAttr(
  className: string,
  classNameProp: string | undefined,
  classNamePropFallback: boolean | undefined
): string | undefined {
  // Phase 3 §8 v3: a component-body child whose className is parameterized
  // emits `className={prop}`; otherwise the static class string. Phase 3 §8 v5:
  // inside a COMPONENT_SET variant subtree the prop spans variants with
  // different static defaults → `className={prop ?? "thisVariantsClasses"}`.
  if (classNameProp && classNamePropFallback) {
    return `className={${classNameProp} ?? ${JSON.stringify(className)}}`
  }
  if (classNameProp) return `className={${classNameProp}}`
  if (className) return `className="${escapeAttr(className)}"`
  return undefined
}

function stylePropAttr(
  style: IRAttrValue | undefined,
  styleProp: string | undefined,
  stylePropFallback: boolean | undefined
): string | undefined {
  const fallback = styleExpr(style)
  if (styleProp && stylePropFallback && fallback) return `style={${styleProp} ?? ${fallback}}`
  if (styleProp) return `style={${styleProp}}`
  return fallback ? `style={${fallback}}` : undefined
}

function styleExpr(style: IRAttrValue | undefined): string | undefined {
  return typeof style === 'object' && style.kind === 'styleAttr'
    ? formatStyleAttr(style.declarations)
    : undefined
}

function eventSkipSet(
  controlled: IRControlledInput | undefined,
  validationKey: string | undefined
): ReadonlySet<IREventName> {
  const skip = new Set<IREventName>()
  if (controlled) skip.add('onChange')
  if (validationKey !== undefined) skip.add('onBlur')
  return skip
}

function controlledAttrParts(
  controlled: IRControlledInput,
  attrs: Record<string, IRAttrValue>,
  onChangeHandlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string[] {
  // §3.v4 dispatch:
  //  - type="radio" → per-option `checked={read === <opt>}`.
  //  - type="checkbox" + targetType=array → group/multi-select.
  //  - targetType=boolean → `checked={read}` + e.target.checked.
  //  - text-like → `value={read}` + e.target.value.
  if (attrs.type === 'radio') {
    return controlledOptionAttrParts(
      controlled,
      attrs,
      'radio',
      onChangeHandlers,
      validationKey,
      requestSourceId,
      previewDebug
    )
  }
  if (attrs.type === 'checkbox' && controlled.write.targetType === 'array') {
    return controlledOptionAttrParts(
      controlled,
      attrs,
      'checkbox-group',
      onChangeHandlers,
      validationKey,
      requestSourceId,
      previewDebug
    )
  }
  if (controlled.write.targetType === 'boolean') {
    return [
      `checked={${controlled.read}}`,
      controlledOnChangeAttr(
        controlled,
        controlledEventValue(controlled.write.targetType),
        onChangeHandlers,
        validationKey,
        requestSourceId,
        previewDebug
      )
    ]
  }
  return controlledValueAttrParts(
    controlled,
    attrs,
    onChangeHandlers,
    validationKey,
    requestSourceId,
    previewDebug
  )
}

function controlledOptionAttrParts(
  controlled: IRControlledInput,
  attrs: Record<string, IRAttrValue>,
  mode: 'radio' | 'checkbox-group',
  onChangeHandlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string[] {
  const optValue = optionValueExpression(attrs.value)
  const checked =
    mode === 'radio'
      ? `${controlled.read} === ${optValue}`
      : `${controlled.read}.includes(${optValue})`
  const value =
    mode === 'radio'
      ? controlledEventValue(controlled.write.targetType)
      : `e.target.checked ? [...${controlled.read}, ${optValue}] : ${controlled.read}.filter((v) => v !== ${optValue})`
  return controlledCheckedParts(
    controlled,
    checked,
    value,
    onChangeHandlers,
    validationKey,
    requestSourceId,
    previewDebug
  )
}

function controlledCheckedParts(
  controlled: IRControlledInput,
  checkedExpr: string,
  valueExpr: string,
  onChangeHandlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string[] {
  return [
    `checked={${checkedExpr}}`,
    controlledOnChangeAttr(
      controlled,
      valueExpr,
      onChangeHandlers,
      validationKey,
      requestSourceId,
      previewDebug
    )
  ]
}

function optionValueExpression(value: IRAttrValue | undefined): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'object' && value.kind === 'exprAttr') return emitExpression(value.ast)
  return JSON.stringify('')
}

function controlledValueAttrParts(
  controlled: IRControlledInput,
  attrs: Record<string, IRAttrValue>,
  onChangeHandlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string[] {
  const parts: string[] = []
  if (controlled.write.targetType === 'number' && !('type' in attrs)) {
    parts.push('type="number"')
  }
  parts.push(`value={${controlled.read}}`)
  parts.push(
    controlledOnChangeAttr(
      controlled,
      controlledEventValue(controlled.write.targetType),
      onChangeHandlers,
      validationKey,
      requestSourceId,
      previewDebug
    )
  )
  return parts
}

/** Phase 4 §19: a validated field's `aria-invalid` + validate-on-blur attrs. */
function validationFieldParts(
  key: string,
  handlers: IREventHandler[] | undefined,
  controlled: IRControlledInput | undefined,
  scopeMarker: boolean
): string[] {
  const k = JSON.stringify(key)
  // RADIO / CHECKBOX-group validation belongs to their div wrapper while the
  // controlled writers live on option leaves. A bubbled blur target's `value`
  // is only one option, not the group's current state, so read the bound state.
  let eventValue: string | undefined
  if (controlled?.write.targetType === 'boolean') {
    eventValue = '(e.target as HTMLInputElement).checked'
  } else if (controlled?.write.targetType === 'array') {
    eventValue =
      'Array.from((e.target as HTMLSelectElement).selectedOptions, option => option.value)'
  } else if (controlled) {
    eventValue = '(e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value'
  }
  let validate = eventValue
    ? `await __validateFieldValue(${k}, ${eventValue}, true)`
    : `await __validateField(${k})`
  if (controlled?.write.targetType === 'number') validate = numericDraftValidation(k, true)
  const onBlur =
    handlers && handlers.length > 0
      ? `onBlur={${emitEventHandler(handlers, { eventLocals: true, prelude: [validate], forceAsync: true })}}`
      : `onBlur={async (e) => { ${validate}; }}`
  return [
    ...(scopeMarker ? [`data-openpencil-validation-key={${k}}`] : []),
    `data-openpencil-validation-field-key={${k}}`,
    `aria-invalid={__fieldErrors[${k}] != null}`,
    `aria-describedby={__fieldErrors[${k}] ? ${validationErrorExpression(key)} : undefined}`,
    onBlur
  ]
}

function numericDraftValidation(key: string, includeAsync: boolean): string {
  const input = '(e.target as HTMLInputElement)'
  return `if (${input}.validity.badInput || ${input}.validity.customError) { __resetFieldValidation(${key}); __setFieldErrors((prev) => ({ ...prev, [${key}]: ${input}.validationMessage || 'Invalid number' })); } else { await __validateFieldValue(${key}, ${input}.value${includeAsync ? ', true' : ''}); }`
}

/** The event-handler attrs. Phase 4 §19: when `formValidationKeys` is set (a
 *  `<form>` with validated fields), the onSubmit is emitted last as a wrapped
 *  handler (preventDefault + validate-then-abort), even if the form had no user
 *  onSubmit. Other events pass through unchanged. */
function eventAttrParts(
  events: Partial<Record<IREventName, IREventHandler[]>> | undefined,
  formValidationKeys: readonly string[] | undefined,
  options: {
    skip?: ReadonlySet<IREventName>
    requestSourceId?: string
    mountedOnly?: boolean
    previewDebug?: boolean
  } = {}
): string[] {
  const parts: string[] = []
  if (events) {
    for (const [name, handlers] of Object.entries(events) as [IREventName, IREventHandler[]][]) {
      if (handlers.length === 0) continue
      if (options.skip?.has(name)) continue
      // The wrapped onSubmit is emitted below from the same handlers.
      if (name === 'onSubmit' && formValidationKeys) continue
      parts.push(
        `${name}={${emitEventHandler(handlers, {
          ...eventHandlerOptions(name, eventRequestTiming(options.requestSourceId, name, handlers)),
          ...(options.previewDebug && options.requestSourceId
            ? { debug: { nodeId: options.requestSourceId, event: name } }
            : {})
        })}}`
      )
    }
  }
  if (formValidationKeys) {
    const submitHandlers = events?.onSubmit ?? []
    parts.push(
      `onSubmit={${emitFormSubmitHandler(
        submitHandlers,
        formValidationKeys,
        eventRequestTiming(options.requestSourceId, 'onSubmit', submitHandlers)?.requestKey,
        options.mountedOnly,
        options.previewDebug && options.requestSourceId
          ? { nodeId: options.requestSourceId, event: 'onSubmit' }
          : undefined
      )}}`
    )
  }
  return parts
}

function eventHandlerOptions(
  name: IREventName,
  request?: RequestTimingOptions
): {
  eventLocals?: boolean
  preventDefault?: boolean
  requestKey?: string
  debounceRequest?: boolean
} {
  const eventLocals = name === 'onChange' || name === 'onFocus' || name === 'onBlur'
  return {
    ...(eventLocals ? { eventLocals: true } : {}),
    ...(name === 'onSubmit' ? { preventDefault: true } : {}),
    ...request
  }
}

interface RequestTimingOptions {
  requestKey: string
  debounceRequest?: boolean
}

function eventRequestTiming(
  sourceId: string | undefined,
  name: IREventName,
  handlers: readonly IREventHandler[]
): RequestTimingOptions | undefined {
  if (sourceId === undefined) return undefined
  const requestKey = `${sourceId}:${name}`
  if (eventUsesRequestGate(name, handlers)) return { requestKey }
  if (eventUsesRequestDebounce(name, handlers)) return { requestKey, debounceRequest: true }
  return undefined
}

const DISABLEABLE_REQUEST_TAGS: ReadonlySet<string> = new Set([
  'button',
  'fieldset',
  'input',
  'optgroup',
  'option',
  'select',
  'textarea'
])

/** Pending UI for a network-bearing event. The ref-backed handler is still the
 * authority; these reactive attrs make the state visible and disable native
 * controls after React commits it. Authored accessibility/disabled attrs are
 * OR-merged with the pending state rather than duplicated in JSX. */
function requestStateAttrs(node: IRElement): {
  attrs: string
  overriddenAttrs: ReadonlySet<string>
} {
  const keys = requestKeys(node.events, node.sourceId)
  if (keys.length === 0) return { attrs: '', overriddenAttrs: new Set() }
  const pending = keys.map((key) => `__opPendingRequests.has(${JSON.stringify(key)})`).join(' || ')
  const parts: string[] = []
  const overriddenAttrs = new Set<string>(['data-op-request-pending', 'aria-busy'])
  parts.push(`data-op-request-pending={(${pending}) ? "true" : undefined}`)
  parts.push(`aria-busy={${pending}${authoredBooleanTail(node.attrs['aria-busy'], true)}}`)
  if (DISABLEABLE_REQUEST_TAGS.has(node.tag)) {
    overriddenAttrs.add('disabled')
    parts.push(`disabled={${pending}${authoredBooleanTail(node.attrs.disabled, false)}}`)
  } else {
    overriddenAttrs.add('aria-disabled')
    const authored = authoredBooleanTail(node.attrs['aria-disabled'], true)
    parts.push(`aria-disabled={(${pending}${authored}) || undefined}`)
  }
  return { attrs: parts.join(' '), overriddenAttrs }
}

function authoredBooleanTail(value: IRAttrValue | undefined, aria: boolean): string {
  if (value === undefined) return ''
  if (typeof value === 'boolean') return value ? ' || true' : ''
  if (typeof value === 'number') return value === 0 ? '' : ' || true'
  if (typeof value === 'string') {
    const truthy = aria ? value.toLowerCase() === 'true' : value.length > 0
    return truthy ? ' || true' : ''
  }
  if (value.kind === 'exprAttr') return ` || Boolean(${emitExpression(value.ast)})`
  if (value.kind === 'intlMessage') {
    return ` || Boolean(intl.formatMessage({ id: ${JSON.stringify(value.messageId)}, defaultMessage: ${JSON.stringify(value.defaultMessage)} }))`
  }
  return ' || true'
}

function requestKeys(
  events: Partial<Record<IREventName, IREventHandler[]>> | undefined,
  sourceId: string
): string[] {
  if (!events) return []
  const keys: string[] = []
  for (const [name, handlers] of Object.entries(events) as [IREventName, IREventHandler[]][]) {
    if (eventUsesRequestGate(name, handlers)) keys.push(`${sourceId}:${name}`)
  }
  return keys
}

/** Phase 4 §24.1: the JSX attrs for an image node — `src` (a literal URL or a
 *  bound expression) + `alt`. object-fit / aspect-ratio ride `className`. */
function imageAttrParts(image: IRImage): string[] {
  const src =
    image.srcExpr !== undefined
      ? `src={${emitExpression(image.srcExpr)}}`
      : `src="${escapeAttr(image.srcLiteral ?? '')}"`
  const parts = [src, `alt="${escapeAttr(image.alt)}"`]
  if (image.loading !== undefined) parts.push(`loading="${image.loading}"`)
  return parts
}

function emitPictureElement(opening: string, image: IRImage, indent: number): string {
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
function linkAttrParts(link: IRLink): string[] {
  const href =
    link.hrefExpr !== undefined
      ? `href={${emitExpression(link.hrefExpr)}}`
      : `href="${escapeAttr(link.hrefLiteral ?? '')}"`
  const parts = [href, `target="${link.target}"`]
  if (link.target === '_blank') parts.push('rel="noopener noreferrer"')
  return parts
}

/** Join two class strings, skipping empties (no leading/trailing space). */
function joinClass(base: string, extra: string): string {
  if (extra === '') return base
  return base === '' ? extra : `${base} ${extra}`
}

/** Phase 4 §18: the JSX attrs for a file-upload INPUT — `type="file"`, an
 *  optional `accept`, and the upload onChange. Split out to keep `formatAttrs`
 *  under the complexity gate. */
function uploadAttrParts(upload: IRUpload): string[] {
  const parts = ['type="file"']
  if (upload.accept) parts.push(`accept="${escapeAttr(upload.accept)}"`)
  parts.push(`onChange={${emitUploadHandler(upload)}}`)
  return parts
}

/** Phase 4 §18: the async onChange for a file-upload INPUT. Reads the chosen
 *  file, uploads it to `storage.from(bucket).upload(path, file, { upsert: true })`
 *  (path = `<pathExpr>/<filename>` when a prefix is set, else the bare file
 *  name), then writes either the private object path or the public bucket URL
 *  into the result doc-state. Legacy uploads without authoritative bucket
 *  metadata retain their historical public-URL behavior. */
function emitUploadHandler(u: IRUpload): string {
  const bucket = JSON.stringify(u.bucket)
  const target = JSON.stringify(u.resultTarget)
  const path = u.pathAst ? '`${' + emitExpression(u.pathAst) + '}/${__file.name}`' : '__file.name'
  const result =
    u.resultAccess === 'private'
      ? '__path'
      : `getSupabaseClient().storage.from(${bucket}).getPublicUrl(__path).data.publicUrl`
  return (
    'async (e) => { ' +
    'const __file = e.target.files?.[0]; if (!__file) return; ' +
    `const __path = ${path}; ` +
    `const { error: __err } = await getSupabaseClient().storage.from(${bucket}).upload(__path, __file, { upsert: true }); ` +
    `if (!__err) setDocState(${target}, ${result}); ` +
    '}'
  )
}

/** Phase 3 §3.x: emit body for a controlled INPUT's onChange — calls the
 *  matching writer with `e.target.value` (string targets) or
 *  `Number(e.target.value)` (number targets). docState writes go through
 *  the lowcode runtime `setDocState('name', value)`; page-state writes go
 *  through the `useState` setter `setName(value)`. */
function controlledOnChangeAttr(
  c: IRControlledInput,
  valueExpr: string,
  handlers: IREventHandler[] | undefined,
  validationKey: string | undefined,
  requestSourceId: string | undefined,
  previewDebug = false
): string {
  const numeric = c.write.targetType === 'number'
  const write = controlledWriteCall(c, numeric ? '__opNextNumber' : valueExpr)
  const debug =
    previewDebug && requestSourceId ? { nodeId: requestSourceId, event: 'onChange' } : undefined
  const changed = previewDebugStep(debug !== undefined, 'state', c.write.name, 'changed')
  const prelude = numeric
    ? [
        `const __opNextNumber = ${valueExpr}`,
        debug
          ? `if (__opNextNumber !== undefined) { ${write}; ${changed} }`
          : `if (__opNextNumber !== undefined) ${write}`
      ]
    : [write, ...(changed ? [changed] : [])]
  const changeValidationKey = validationKey ?? c.validationKey
  if (changeValidationKey !== undefined) {
    prelude.push(
      numeric
        ? numericDraftValidation(JSON.stringify(changeValidationKey), false)
        : `await __validateFieldValue(${JSON.stringify(changeValidationKey)}, ${valueExpr})`
    )
  }
  if (!handlers || handlers.length === 0) {
    if (!debug && prelude.length === 1) return `onChange={(e) => ${write}}`
    return `onChange={${emitEventHandler([], { debug, prelude, forceAsync: changeValidationKey !== undefined })}}`
  }
  return `onChange={${emitEventHandler(handlers, {
    debug,
    ...eventHandlerOptions('onChange', eventRequestTiming(requestSourceId, 'onChange', handlers)),
    prelude,
    forceAsync: changeValidationKey !== undefined
  })}}`
}

/** Phase 3 §3.x / §15 Phase B — the writer call for a controlled input: a
 *  docState write goes through the runtime `setDocState('name', <value>)`, a
 *  page-state write through the `useState` setter `setName(<value>)`. Shared by
 *  the plain-HTML onChange emit (formatAttrs) and the UI-kit composed-control
 *  emit (shadcn `onValueChange`/`onCheckedChange`). */
export function controlledWriteCall(c: IRControlledInput, valueExpr: string): string {
  if (c.write.kind === 'docState') {
    return `setDocState(${JSON.stringify(c.write.name)}, ${valueExpr})`
  }
  return `${setterName(c.write.name)}(${valueExpr})`
}

function controlledEventValue(targetType: IRControlledInput['write']['targetType']): string {
  if (targetType === 'boolean') return 'e.target.checked'
  if (targetType === 'number')
    return '__opParseNumericDraft(e.target.value, e.target, e.nativeEvent)'
  if (targetType === 'array')
    return 'Array.from(e.currentTarget.selectedOptions, option => option.value)'
  return 'e.target.value'
}

function formatAttr(key: string, value: IRAttrValue): string {
  if (typeof value === 'string') return `${key}="${escapeAttr(value)}"`
  if (typeof value === 'number') return `${key}={${value}}`
  // Phase 3 §9 v3: an i18n-externalized attribute (e.g. placeholder) →
  // `attr={intl.formatMessage({ id, defaultMessage })}`. The enclosing function
  // gets a `const intl = useIntl()` hook from the scaffold (driven by hasIntlAttr).
  if (typeof value === 'object') {
    if (value.kind === 'exprAttr') return `${key}={${emitExpression(value.ast)}}`
    if (value.kind === 'styleAttr') return `${key}={${formatStyleAttr(value.declarations)}}`
    return `${key}={intl.formatMessage({ id: "${value.messageId}", defaultMessage: ${JSON.stringify(value.defaultMessage)} })}`
  }
  return value ? key : `${key}={false}`
}

function componentRefAttrs(
  node: Extract<IRNode, { kind: 'componentRef' }>,
  devMode: boolean
): string {
  const attrs: string[] = []
  if (node.className) attrs.push(`className="${escapeAttr(node.className)}"`)
  if (node.styleAttr) attrs.push(`style={${formatStyleAttr(node.styleAttr.declarations)}}`)
  appendAll(attrs, node.props.map(componentRefPropAttr))
  const rootEvents = componentRefRootEventsAttr(node.events, node.sourceId, devMode)
  if (rootEvents) attrs.push(rootEvents)
  if (node.motion) {
    attrs.push(`__opMotionKey="${motionToken(node.motion)}"`)
  }
  if (node.motionDrivers) {
    attrs.push(`__opMotionDriversKey="${motionDriverToken(node.motionDrivers)}"`)
  }
  if (node.motion || node.motionDrivers || node.motionDriverMarker) {
    attrs.push(`__opNodeId="${escapeAttr(node.sourceId)}"`)
  }
  if (node.prototypeBody) {
    attrs.push(
      node.componentScope
        ? `__opPrototypeScope={${scopedPrototypeValueExpression(node.sourceId)}}`
        : `__opPrototypeScope="${escapeAttr(node.sourceId)}"`
    )
  }
  appendAll(attrs, componentRefPrototypeAttrs(node))
  if (devMode) attrs.push(`data-node-id="${node.sourceId}"`)
  return attrs.length > 0 ? ` ${attrs.join(' ')}` : ''
}

function componentRefPrototypeAttrs(node: IRPrototypeDecoration & { sourceId: string }): string[] {
  const runtimeNode =
    node.prototype || node.transitionKey || node.prototypeTarget || node.prototypeOverlayTarget
  if (!runtimeNode) return []
  return [
    componentPrototypeProp('__opPrototypeNode', node.sourceId, node.prototypeScope),
    ...(node.prototype ? ['__opPrototypeSource'] : []),
    ...(hasClickPrototype(node.prototype) ? ['__opPrototypeKeyboard'] : []),
    ...(node.transitionKey
      ? [componentPrototypeProp('__opTransitionKey', node.transitionKey, node.prototypeScope)]
      : []),
    ...(node.prototypeOverlayTarget ? ['__opPrototypeOverlayTarget'] : [])
  ]
}

function componentPrototypeProp(name: string, value: string, scoped: true | undefined): string {
  return scoped
    ? `${name}={${scopedPrototypeValueExpression(value)}}`
    : `${name}="${escapeAttr(value)}"`
}

function componentRefRootEventsAttr(
  events: Extract<IRNode, { kind: 'componentRef' }>['events'],
  sourceId: string,
  previewDebug = false
): string | undefined {
  if (!events) return undefined
  const entries: string[] = []
  for (const [name, handlers] of Object.entries(events) as [IREventName, IREventHandler[]][]) {
    if (handlers.length === 0) continue
    entries.push(
      `${name}: ${emitEventHandler(handlers, {
        ...eventHandlerOptions(name, eventRequestTiming(sourceId, name, handlers)),
        ...(previewDebug ? { debug: { nodeId: sourceId, event: name } } : {})
      })}`
    )
  }
  return entries.length > 0 ? `__opRootEvents={{ ${entries.join(', ')} }}` : undefined
}

function componentRefPropAttr(
  prop: Extract<IRNode, { kind: 'componentRef' }>['props'][number]
): string {
  if (prop.kind === 'style' && typeof prop.value === 'object') {
    return `${prop.name}={${formatStyleAttr(prop.value)}}`
  }
  const value = typeof prop.value === 'string' ? prop.value : JSON.stringify(prop.value)
  return `${prop.name}="${escapeAttr(value)}"`
}

function formatStyleAttr(declarations: Record<string, string>): string {
  const props = Object.keys(declarations).sort((a, b) => a.localeCompare(b))
  const body = props.reduce<string[]>((parts, prop) => {
    parts.push(`${prop}: ${JSON.stringify(declarations[prop])}`)
    return parts
  }, [])
  return `{ ${body.join(', ')} }`
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

const JSX_ENTITY: Record<string, string> = {
  '{': '&#123;',
  '}': '&#125;',
  '<': '&lt;',
  '>': '&gt;',
  '&': '&amp;'
}

function escapeJSXText(text: string): string {
  return text.replace(/[{}<>&]/g, (c) => JSX_ENTITY[c])
}

/**
 * Phase 2 §9 LIST emit: insert `key={<expr>}` right after the tag name of the
 * first JSX opening element in `emitted`. Matches `<tag ` or `<tag>` or
 * `<tag/>`. No-ops if no JSX tag is found (e.g. the template emits to an
 * expression block only).
 */
function injectKey(emitted: string, indexExpr: string): string {
  return emitted.replace(/<([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])/, `<$1 key={${indexExpr}}`)
}
