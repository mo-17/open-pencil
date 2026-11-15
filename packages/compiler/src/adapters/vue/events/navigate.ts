import type { IREventHandler } from '#compiler/ir/types'
import { uniq } from 'es-toolkit'

import { inspectLowcodeRouteParameters, lowcodeNavigationPathname } from '@open-pencil/lowcode'

import {
  sanitizeVueRouteTarget,
  scriptExpression,
  scriptJSON,
  type VueEmitContext
} from '../shared'

export function emitNavigate(
  handler: Extract<IREventHandler, { kind: 'navigate' }>,
  context: VueEmitContext,
  aliases: ReadonlyMap<string, string>
): string[] {
  if (!context.routerAvailable) return []
  const route = sanitizeVueRouteTarget(handler.to)
  if (!route) {
    context.warnings.push({
      code: 'vue-navigate-target-unsafe',
      message: `Vue v1 omitted an unsafe navigation target '${handler.to}'.`
    })
    return []
  }
  const pathname = lowcodeNavigationPathname(route)
  const suffix = route.slice(pathname.length)
  const inspected = inspectLowcodeRouteParameters(pathname)
  const malformed = inspected.issues.filter(
    (issue) => !issue.startsWith('duplicate route parameter ')
  )
  if (malformed.length > 0) {
    context.warnings.push({
      code: 'vue-navigate-route-invalid',
      message: `Vue v1 omitted navigation to '${handler.to}' because its route pattern is invalid: ${malformed.join('; ')}.`
    })
    return []
  }
  const params = new Map((handler.params ?? []).map((param) => [param.name, param]))
  const missing = uniq(
    inspected.parameters.filter((parameter) => !parameter.optional).map(({ name }) => name)
  ).filter((name) => !params.has(name))
  if (missing.length > 0) {
    context.warnings.push({
      code: 'vue-navigate-param-missing',
      message: `Vue v1 omitted navigation to '${handler.to}' because route parameter(s) ${missing.join(', ')} have no value.`
    })
    return []
  }
  if (inspected.parameters.length === 0)
    return [
      ...(context.applicationGuards ? ['if (!__opCanNavigate(__opNavigationOrigin)) return'] : []),
      `await __opRouter.${handler.history === 'replace' ? 'replace' : 'push'}(${scriptJSON(route)})`
    ]
  const values = uniq(inspected.parameters.map(({ name }) => name))
    .filter((name) => params.has(name))
    .map((name) => {
      const param = params.get(name) as NonNullable<typeof handler.params>[number]
      const value = scriptExpression(param.ast, context.refNames, aliases)
      return `${scriptJSON(name)}: encodeURIComponent(String(${value}))`
    })
    .join(', ')
  return [
    ...(context.applicationGuards ? ['if (!__opCanNavigate(__opNavigationOrigin)) return'] : []),
    `{ const __opRouteValues: Record<string, string> = { ${values} }; const __opPath = ${scriptJSON(pathname)}.split('/').flatMap((__opSegment) => { const __opMatch = /^:([A-Za-z_][A-Za-z0-9_]*)(\\?)?$/.exec(__opSegment); if (!__opMatch) return [__opSegment]; if (Object.prototype.hasOwnProperty.call(__opRouteValues, __opMatch[1])) return [__opRouteValues[__opMatch[1]]]; return __opMatch[2] ? [] : [__opSegment] }).join('/'); await __opRouter.${handler.history === 'replace' ? 'replace' : 'push'}(__opPath + ${scriptJSON(suffix)}) }`
  ]
}
