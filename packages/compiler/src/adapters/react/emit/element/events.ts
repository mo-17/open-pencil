import { emitEventHandler, emitFormSubmitHandler } from '#compiler/adapters/react/emit/event'
import {
  eventUsesRequestDebounce,
  eventUsesRequestGate
} from '#compiler/adapters/react/request-timing'
import type { IRAttrValue, IRElement, IREventHandler, IREventName } from '#compiler/ir/types'

import { emitExpression } from '@open-pencil/lowcode'

/** The event-handler attrs. Phase 4 §19: when `formValidationKeys` is set (a
 *  `<form>` with validated fields), the onSubmit is emitted last as a wrapped
 *  handler (preventDefault + validate-then-abort), even if the form had no user
 *  onSubmit. Other events pass through unchanged. */
export function eventAttrParts(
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

export function eventHandlerOptions(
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

export function eventRequestTiming(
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
export function requestStateAttrs(node: IRElement): {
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
