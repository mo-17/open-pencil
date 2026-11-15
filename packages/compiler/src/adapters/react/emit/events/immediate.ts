import { previewDebugExpression } from '#compiler/adapters/preview-debug/instrument'
import { stateValueTypeGuard } from '#compiler/ir/state-values'
import type {
  IREventHandler,
  IRNavigateHandler,
  IRTrackEventHandler,
  IRToastHandler
} from '#compiler/ir/types'

import { emitExpression, lowcodeNavigationPathname } from '@open-pencil/lowcode'

import { setterName } from '../state'
import { objectLiteral } from './literals'

/** Phase 3 §10 v2 / v5: emit a `toast` handler. The `variant` arg is omitted for
 *  the default `info` UNLESS an options object (position / durationMs, §10 v5) is
 *  present — then the variant must be explicit so the options land in the third
 *  arg. A plain toast (no options) stays byte-identical to the §10 v2 output. */
function emitToast(h: IRToastHandler): string {
  const message = emitExpression(h.ast)
  const opts = objectLiteral([
    ['position', h.position === undefined ? undefined : JSON.stringify(h.position)],
    ['durationMs', h.durationMs === undefined ? undefined : String(h.durationMs)]
  ])
  if (opts === '') {
    return h.variant === 'info'
      ? `__opToast(${message})`
      : `__opToast(${message}, ${JSON.stringify(h.variant)})`
  }
  return `__opToast(${message}, ${JSON.stringify(h.variant)}, ${opts})`
}

function emitTrackEvent(h: IRTrackEventHandler): string {
  const eventName = emitExpression(h.eventAst)
  if (!h.properties || h.properties.length === 0) return `__opTrackEvent(${eventName})`
  const props = h.properties
    .map((prop) => `${JSON.stringify(prop.key)}: ${emitExpression(prop.ast)}`)
    .join(', ')
  return `__opTrackEvent(${eventName}, { ${props} })`
}

/** Phase 4 §16.2: a `navigate` call. Generated navigation first asks the
 *  optional Motion runtime to play every mounted `pageExit` track. The runtime
 *  owns the bounded wait, so a missing runtime resolves immediately and cannot
 *  block routing. Without route params the destination stays a literal
 *  `navigate("/about")`; with params it uses react-router's `generatePath`. */
function emitNavigate(h: IRNavigateHandler): string {
  const to = JSON.stringify(h.to)
  const pathname = lowcodeNavigationPathname(h.to)
  const suffix = h.to.slice(pathname.length)
  const destination =
    !h.params || h.params.length === 0
      ? to
      : `generatePath(${JSON.stringify(pathname)}, { ${h.params
          .map((p) => `${p.name}: ${emitExpression(p.ast)}`)
          .join(', ')} })${suffix ? ` + ${JSON.stringify(suffix)}` : ''}`
  return `await (window as Window & { __OPENPENCIL_MOTION_RUNTIME__?: { pageExit?: () => Promise<void> } }).__OPENPENCIL_MOTION_RUNTIME__?.pageExit?.(); navigate(${destination}${h.history === 'replace' ? ', { replace: true }' : ''})`
}

type IRImmediateHandler = Extract<
  IREventHandler,
  { kind: 'setState' | 'navigate' | 'back' | 'setVariable' | 'toast' | 'clipboard' | 'trackEvent' }
>

const IMMEDIATE_HANDLER_KINDS = new Set<IREventHandler['kind']>([
  'setState',
  'navigate',
  'back',
  'setVariable',
  'toast',
  'clipboard',
  'trackEvent'
])

export function isImmediateHandler(h: IREventHandler): h is IRImmediateHandler {
  return IMMEDIATE_HANDLER_KINDS.has(h.kind)
}

export function emitImmediateHandler(h: IRImmediateHandler, trace = false): string {
  switch (h.kind) {
    case 'setState': {
      let inner = previewDebugExpression(emitExpression(h.ast), trace)
      if (h.validatedType) {
        const value = '__opNextState'
        const valid = stateValueTypeGuard(h.validatedType, value)
        const narrowed =
          h.validatedType === 'object' ? `${value} as Record<string, unknown>` : value
        inner = `(() => { const ${value}: unknown = ${inner}; if (!(${valid})) throw new TypeError('State value does not match its declared type.'); return ${narrowed} })()`
      }
      return h.mode === 'functional'
        ? `${setterName(h.stateName)}((prev) => ${inner})`
        : `${setterName(h.stateName)}(${inner})`
    }
    case 'navigate':
      return emitNavigate(h)
    case 'back':
      return `await __opBack(${JSON.stringify(h.fallback)})`
    case 'setVariable': {
      const inner = previewDebugExpression(emitExpression(h.ast), trace)
      return h.mode === 'functional'
        ? `setDocState(${JSON.stringify(h.docStateName)}, (prev) => ${inner})`
        : `setDocState(${JSON.stringify(h.docStateName)}, ${inner})`
    }
    case 'toast':
      return emitToast(h)
    case 'clipboard':
      return `navigator.clipboard.writeText(${emitExpression(h.ast)})`
    case 'trackEvent':
      return emitTrackEvent(h)
  }
  const exhaustive: never = h
  throw new Error(`unhandled immediate handler kind: ${JSON.stringify(exhaustive)}`)
}
