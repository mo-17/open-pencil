import type { IREventHandler } from '#compiler/ir/types'

import { objectLiteral } from './literals'

type IRMotionControlHandler = Extract<
  IREventHandler,
  { kind: 'playMotion' | 'stopMotion' | 'toggleMotion' | 'awaitMotion' }
>

export function isMotionControlHandler(h: IREventHandler): h is IRMotionControlHandler {
  return (
    h.kind === 'playMotion' ||
    h.kind === 'stopMotion' ||
    h.kind === 'toggleMotion' ||
    h.kind === 'awaitMotion'
  )
}

export function emitMotionControlHandler(h: IRMotionControlHandler, motionScope?: string): string {
  if (h.kind === 'awaitMotion') {
    const options = objectLiteral([
      ['timeoutMs', h.timeoutMs === undefined ? undefined : String(h.timeoutMs)],
      ['stopOnTimeout', h.stopOnTimeout ? 'true' : undefined]
    ])
    return `await ${emitMotionRuntimeCall('wait', h.targetNodeId, h.trackId, motionScope, options)}`
  }
  let method: 'play' | 'stop' | 'toggle' = 'toggle'
  if (h.kind === 'playMotion') method = 'play'
  else if (h.kind === 'stopMotion') method = 'stop'
  return emitMotionRuntimeCall(method, h.targetNodeId, h.trackId, motionScope)
}

function emitMotionRuntimeCall(
  method: 'play' | 'stop' | 'toggle' | 'wait',
  targetNodeId: string,
  trackId?: string,
  motionScope?: string,
  options = ''
): string {
  const args = [JSON.stringify(targetNodeId)]
  if (trackId) args.push(JSON.stringify(trackId))
  else if (motionScope || options) args.push('undefined')
  if (motionScope) args.push(motionScope)
  else if (options) args.push('undefined')
  if (options) args.push(options)
  return `window.__OPENPENCIL_MOTION_RUNTIME__?.${method}(${args.join(', ')})`
}
