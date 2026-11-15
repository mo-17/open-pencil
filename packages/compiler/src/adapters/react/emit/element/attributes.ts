import { emitEventHandler } from '#compiler/adapters/react/emit/event'
import { VALIDATION_INVALID_FIELD_CLASS } from '#compiler/adapters/react/lowcode/validation'
import { motionDriverToken } from '#compiler/adapters/react/motion/drivers'
import { motionToken } from '#compiler/adapters/react/motion/key'
import type {
  IRAttrValue,
  IRControlledInput,
  IREventHandler,
  IREventName,
  IRImage,
  IRLink,
  IRNode,
  IRUpload
} from '#compiler/ir/types'

import { uploadAttrParts, controlledAttrParts, validationFieldParts } from './controls'
import { scopedPrototypeValueExpression, componentRefPrototypeAttrs } from './decoration'
import { eventAttrParts, eventHandlerOptions, eventRequestTiming } from './events'
import { escapeAttr, formatAttr, formatStyleAttr } from './literals'
import { imageAttrParts, linkAttrParts } from './media'

export function formatAttrs(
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
  const controlledParts = controlled
    ? controlledAttrParts(
        controlled,
        attrs,
        events?.onChange,
        validationKey,
        requestSourceId,
        previewDebug
      )
    : []
  const validationParts =
    validationKey !== undefined
      ? validationFieldParts(validationKey, events?.onBlur, controlled, validationScopeMarker)
      : []
  const eventParts = eventAttrParts(events, formValidationKeys, {
    skip: eventSkipSet(controlled, validationKey),
    requestSourceId,
    mountedOnly: formValidationMountedOnly,
    previewDebug
  })
  return parts
    .concat(
      upload ? uploadAttrParts(upload) : [],
      image ? imageAttrParts(image) : [],
      link ? linkAttrParts(link) : [],
      controlledParts,
      validationParts,
      eventParts
    )
    .join(' ')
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

export function componentRefAttrs(
  node: Extract<IRNode, { kind: 'componentRef' }>,
  devMode: boolean
): string {
  const attrs: string[] = []
  if (node.className) attrs.push(`className="${escapeAttr(node.className)}"`)
  if (node.styleAttr) attrs.push(`style={${formatStyleAttr(node.styleAttr.declarations)}}`)
  for (const attribute of node.props.map(componentRefPropAttr)) attrs.push(attribute)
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
  for (const attribute of componentRefPrototypeAttrs(node)) attrs.push(attribute)
  if (devMode) attrs.push(`data-node-id="${node.sourceId}"`)
  return attrs.length > 0 ? ` ${attrs.join(' ')}` : ''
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
