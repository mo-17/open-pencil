import {
  emitMountedValidationCapture,
  MOUNTED_VALIDATION_COMPLETION_GUARD
} from '#compiler/adapters/form-validation'
import {
  previewDebugAction,
  previewDebugBegin,
  previewDebugExpression,
  previewDebugStep
} from '#compiler/adapters/preview-debug/instrument'
import type { IRElement, IREventHandler, IREventName, IRUpload } from '#compiler/ir/types'
import { compact, uniq } from 'es-toolkit'

import { inspectLowcodeRouteParameters, lowcodeNavigationPathname } from '@open-pencil/lowcode'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import { emitBackendClientEvent } from '../backend-client/events'
import { SUPPORTED_EVENT_KINDS } from './event-kinds'
import { vueControlledEventValue, vueFieldEventLocals } from './html'
import { emitVueBackendHandler } from './lowcode/backend-actions'
import {
  eventUsesRequestDebounce,
  eventUsesRequestGate,
  handlersHaveVueExecutableRequest,
  vueRequestKey
} from './lowcode/request-gate'
import { vueValidationErrorExpression, vueValidationKeyBinding } from './lowcode/validation'
import {
  docStateTypeScript,
  escapeAttr,
  safeScript,
  sanitizeVueRouteTarget,
  scriptExpression,
  scriptJSON,
  withLocalAliases,
  type VueEmitContext,
  type VueLocalBinding
} from './shared'
import { emitVueStateHandler } from './state-values'

const EVENT_DIRECTIVES: Record<IREventName, string> = {
  onClick: 'click',
  onChange: 'change',
  onSubmit: 'submit',
  onFocus: 'focus',
  onBlur: 'blur'
}

export function emitControlledAttribute(
  node: IRElement,
  context: VueEmitContext,
  locals: readonly VueLocalBinding[]
): { attrs: string[]; skip: IREventName } | null {
  const controlled = node.controlled
  if (!controlled) return null
  const read = context.identAliases.get(controlled.read) ?? controlled.read
  const scriptRead = context.refNames.has(read) ? `${read}.value` : read
  const option = controlledOptionValue(node, context, locals)
  const radio = node.attrs.type === 'radio'
  const checkboxGroup = node.attrs.type === 'checkbox' && controlled.write.targetType === 'array'
  const booleanLike = controlled.write.targetType === 'boolean'
  let binding = `:value="${escapeAttr(read)}"`
  if (booleanLike) binding = `:checked="${escapeAttr(read)}"`
  if (checkboxGroup) {
    binding = `:checked="${escapeAttr(`${read}.includes(${option.template})`)}"`
  }
  if (radio) binding = `:checked="${escapeAttr(`${read} === ${option.template}`)}"`
  const directive =
    radio || checkboxGroup || booleanLike || node.tag === 'select' ? 'change' : 'input'
  const functionName = eventFunctionName(context, node.sourceId, directive)
  let raw = vueControlledEventValue(controlled.write.targetType)
  if (checkboxGroup) {
    raw = `(__opEvent.target as HTMLInputElement).checked ? [...${scriptRead}, ${option.script}] : ${scriptRead}.filter((__opValue) => __opValue !== ${option.script})`
  }
  if (node.tag === 'select' && node.attrs.multiple === true)
    raw =
      'Array.from((__opEvent.target as HTMLSelectElement).selectedOptions, option => option.value)'
  if (radio) raw = option.script
  const authored = node.events?.onChange ?? []
  const prelude = controlledWritePrelude(controlled, raw, node.validation?.key, context)
  registerEventFunction(context, functionName, authored, locals, prelude, {
    eventName: 'onChange',
    requestKey: vueRequestKey(node.sourceId, 'onChange'),
    targetTag: node.tag
  })
  const args = ['$event', ...locals.map((local) => local.alias)].join(', ')
  return {
    attrs: [binding, `@${directive}="${functionName}(${escapeAttr(args)})"`],
    skip: 'onChange'
  }
}

function controlledWritePrelude(
  controlled: NonNullable<IRElement['controlled']>,
  raw: string,
  fieldValidationKey: string | undefined,
  context: VueEmitContext
): string[] {
  const validationKey = fieldValidationKey ?? controlled.validationKey
  const numeric = controlled.write.targetType === 'number'
  // Group toggles read the current array; evaluate before the synchronous Vue
  // write so validation does not append/remove the option a second time.
  let nextValue = raw
  const prelude: string[] = []
  if (numeric) {
    nextValue = '__opNextNumber'
    prelude.push(`const __opNextNumber = ${raw}`)
  } else if (controlled.validationKey) {
    nextValue = '__opNextValue'
    prelude.push(`const __opNextValue = ${raw}`)
  }
  const write = controlledWriteStatement(controlled, context, nextValue)
  const changed = previewDebugStep(context.devMode, 'state', controlled.write.name, 'changed')
  if (numeric) {
    prelude.push(
      context.devMode
        ? `if (__opNextNumber !== undefined) { ${write}; ${changed} }`
        : `if (__opNextNumber !== undefined) ${write}`
    )
  } else prelude.push(context.devMode ? `${write}; ${changed}` : write)
  if (validationKey) {
    const key = vueValidationKeyBinding(context, validationKey)
    prelude.push(
      numeric ? vueNumericDraftValidation(key) : `__validateFieldValue(${key}, ${nextValue})`
    )
  }
  return prelude
}

function vueNumericDraftValidation(key: string): string {
  const input = '(__opEvent.target as HTMLInputElement)'
  return `if (${input}.validity.badInput || ${input}.validity.customError) { __fieldErrors.value = { ...__fieldErrors.value, [${key}]: ${input}.validationMessage || 'Invalid number' } } else { __validateFieldValue(${key}, ${input}.value) }`
}

function controlledWriteStatement(
  controlled: NonNullable<IRElement['controlled']>,
  context: VueEmitContext,
  raw: string
): string {
  if (controlled.write.kind === 'docState') {
    return `__setDocState(${scriptJSON(controlled.write.name)}, ${raw})`
  }
  if (!context.writableStateNames.has(controlled.write.name)) {
    context.warnings.push({
      code: 'vue-state-write-unavailable',
      message: `Vue output omitted a write to unavailable page state '${controlled.write.name}'.`
    })
    return 'void 0'
  }
  return `${context.writableStateNames.get(controlled.write.name)}.value = ${raw}`
}

function controlledOptionValue(
  node: IRElement,
  context: VueEmitContext,
  locals: readonly VueLocalBinding[]
): { template: string; script: string } {
  const value = node.attrs.value
  context.expressionIndex += 1
  const name = `__opOption_${context.expressionIndex}`
  if (typeof value === 'object' && value.kind === 'exprAttr') {
    const aliases = withLocalAliases(context.identAliases, locals)
    const script = scriptExpression(value.ast, context.refNames, aliases)
    if (locals.length === 0) {
      context.templateBindings.push(`const ${name} = __vueComputed(() => ${script})`)
      return { template: name, script }
    }
    const params = locals.map((local) => `${local.alias}: any`).join(', ')
    const args = locals.map((local) => local.alias).join(', ')
    context.templateBindings.push(`const ${name} = (${params}) => ${script}`)
    return {
      template: `${name}(${args})`,
      script
    }
  }
  let literal: string | number | boolean = ''
  if (typeof value === 'object' && value.kind === 'intlMessage') literal = value.defaultMessage
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    literal = value
  }
  const source = scriptJSON(literal)
  context.templateBindings.push(`const ${name} = ${source}`)
  return { template: name, script: source }
}

export function emitEventAttributes(
  events: IRElement['events'],
  context: VueEmitContext,
  sourceId: string,
  locals: readonly VueLocalBinding[],
  skip?: string | ReadonlySet<string>,
  targetTag?: IRElement['tag'],
  changeEvent?: 'stepschange' | 'rowselect'
): string[] {
  const attrs: string[] = []
  for (const [eventName, rawHandlers] of Object.entries(events ?? {}) as [
    IREventName,
    IREventHandler[] | undefined
  ][]) {
    if (eventSkipped(eventName, skip) || !rawHandlers) continue
    const handlers = supportedHandlers(rawHandlers, context)
    const directive =
      eventName === 'onChange' && changeEvent ? changeEvent : EVENT_DIRECTIVES[eventName]
    if (handlers.length === 0) {
      if (eventName === 'onSubmit') attrs.push('@submit.prevent')
      continue
    }
    const functionName = eventFunctionName(context, sourceId, directive)
    registerEventFunction(context, functionName, handlers, locals, [], {
      eventName,
      requestKey: vueRequestKey(sourceId, eventName),
      targetTag,
      stepperChange: directive === 'stepschange',
      gridChange: directive === 'rowselect'
    })
    const args = ['$event', ...locals.map((local) => local.alias)].join(', ')
    const modifier = eventName === 'onSubmit' ? '.prevent' : ''
    attrs.push(`@${directive}${modifier}="${functionName}(${escapeAttr(args)})"`)
  }
  return attrs
}

function eventSkipped(eventName: string, skip: string | ReadonlySet<string> | undefined): boolean {
  if (typeof skip === 'string') return eventName === skip
  return skip?.has(eventName) ?? false
}

export function emitValidationEventAttributes(
  node: IRElement,
  context: VueEmitContext,
  locals: readonly VueLocalBinding[]
): string[] {
  const validation = node.validation
  if (!validation) return []
  const key = vueValidationKeyBinding(context, validation.key)
  const errorId = vueValidationErrorExpression(validation.key, locals)
  let validationCall = `__validateField(${key})`
  if (node.controlled?.write.targetType === 'boolean') {
    validationCall = `__validateFieldValue(${key}, (__opEvent.target as HTMLInputElement).checked)`
  } else if (node.controlled?.write.targetType === 'array') {
    validationCall = `__validateFieldValue(${key}, Array.from((__opEvent.target as HTMLSelectElement).selectedOptions, option => option.value))`
  } else if (node.controlled) {
    validationCall =
      node.controlled.write.targetType === 'number'
        ? vueNumericDraftValidation(key)
        : `__validateFieldValue(${key}, (__opEvent.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value)`
  }
  const functionName = eventFunctionName(context, node.sourceId, 'blur')
  registerEventFunction(
    context,
    functionName,
    node.events?.onBlur ?? [],
    locals,
    [validationCall],
    {
      eventName: 'onBlur',
      requestKey: vueRequestKey(node.sourceId, 'onBlur'),
      targetTag: node.tag
    }
  )
  const args = ['$event', ...locals.map((local) => local.alias)].join(', ')
  return [
    ...(node.validationScopeMarker ? [`:data-openpencil-validation-key="${key}"`] : []),
    `:data-openpencil-validation-field-key="${key}"`,
    `:aria-invalid="__fieldErrors[${key}] != null"`,
    `:aria-describedby="__fieldErrors[${key}] ? ${errorId} : undefined"`,
    'data-openpencil-validation-field',
    `:data-openpencil-validation-invalid="__fieldErrors[${key}] ? 'true' : undefined"`,
    `@${node.controlled ? 'blur' : 'focusout'}="${functionName}(${escapeAttr(args)})"`
  ]
}

export function emitValidatedSubmitAttribute(
  node: IRElement,
  context: VueEmitContext,
  locals: readonly VueLocalBinding[]
): string {
  const keys = node.formValidationKeys ?? []
  const handlers = supportedHandlers(node.events?.onSubmit ?? [], context)
  const functionName = eventFunctionName(context, node.sourceId, 'submit')
  const keySource = keys.map((key) => scriptJSON(key)).join(', ')
  const mountedOnly = node.formValidationMountedOnly === true
  const gated =
    handlersHaveVueExecutableRequest(handlers, {
      backend: context.backendAvailable,
      supabase: context.supabaseAvailable,
      serverWorkflow: context.serverWorkflowAvailable
    }) && eventUsesRequestGate('onSubmit', handlers)
  const rejected = gated ? 'return false' : 'return'
  registerEventFunction(
    context,
    functionName,
    handlers,
    locals,
    [
      ...(mountedOnly
        ? [
            `if (!(__opSubmitForm instanceof HTMLFormElement) || !__opSubmitForm.checkValidity()) ${rejected}`
          ]
        : []),
      ...(keys.length > 0
        ? [
            `if (!__validateFields(${mountedOnly ? '__opValidationKeys' : `[${keySource}]`}, __opSubmitForm)) ${rejected}`
          ]
        : []),
      ...(mountedOnly ? [MOUNTED_VALIDATION_COMPLETION_GUARD] : [])
    ],
    {
      eventName: 'onSubmit',
      requestKey: vueRequestKey(node.sourceId, 'onSubmit')
    },
    [
      'const __opSubmitForm = __opEvent.currentTarget',
      ...(mountedOnly ? emitMountedValidationCapture('__opEvent', `[${keySource}]`) : [])
    ]
  )
  const args = ['$event', ...locals.map((local) => local.alias)].join(', ')
  return `@submit.prevent="${functionName}(${escapeAttr(args)})"`
}

interface VueEventRequestOptions {
  eventName: IREventName
  requestKey: string
  targetTag?: IRElement['tag']
  stepperChange?: boolean
  gridChange?: boolean
}

function moduleEventLocals(request: VueEventRequestOptions | undefined): string[] {
  if (request?.gridChange)
    return [
      'const $event = __opEvent as CustomEvent<{row:{id:string|null;values:Record<string,string|number|boolean|null>}}>',
      'const $value = $event.detail.row'
    ]
  if (request?.stepperChange)
    return [
      'const $event = __opEvent as CustomEvent<{currentIndex:number;previousIndex:number}>',
      'const $value = $event.detail.currentIndex'
    ]
  return [
    ...vueFieldEventLocals(request?.targetTag),
    `const $value = (__opEvent.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null)?.value ?? ''`
  ]
}

function registerEventFunction(
  context: VueEmitContext,
  name: string,
  handlers: readonly IREventHandler[],
  locals: readonly VueLocalBinding[],
  prelude: readonly string[] = [],
  request?: VueEventRequestOptions,
  capture: readonly string[] = []
): void {
  const handlerAliases = new Map(context.identAliases)
  const localParams = locals.map((local) => {
    handlerAliases.set(local.name, local.alias)
    return `${local.alias}: any`
  })
  const params = ['__opEvent: Event', ...localParams].join(', ')
  const statements = emitHandlerList(handlers, context, handlerAliases)
  const eventLocals = [
    ...(context.devMode && request
      ? [
          previewDebugBegin({
            nodeId: request.requestKey.slice(0, request.requestKey.lastIndexOf(':')),
            event: request.eventName
          })
        ]
      : []),
    ...(context.applicationGuards
      ? ['const __opNavigationOrigin = __opRouter.currentRoute.value.fullPath']
      : []),
    ...moduleEventLocals(request),
    ...capture
  ]
  let body = [...eventLocals, ...prelude, ...statements]
  const executableRequest = handlersHaveVueExecutableRequest(handlers, {
    backend: context.backendAvailable,
    supabase: context.supabaseAvailable,
    serverWorkflow: context.serverWorkflowAvailable
  })
  if (
    request &&
    !request.gridChange &&
    executableRequest &&
    eventUsesRequestDebounce(request.eventName, handlers)
  ) {
    body = [
      ...eventLocals,
      ...prelude,
      `__opDebounceChange(__opEvent.currentTarget, ${scriptJSON(request.requestKey)}, async () => { ${statements.join(
        '; '
      )} })`
    ]
  } else if (request && executableRequest && eventUsesRequestGate(request.eventName, handlers)) {
    body = [
      ...eventLocals,
      `await __opRunRequest(${scriptJSON(request.requestKey)}, async () => { ${[
        ...prelude,
        ...statements
      ].join('; ')} })`
    ]
  }
  const source = compact(body)
    .map((line) => `  ${line}`)
    .join('\n')
  context.eventFunctions.push(`async function ${name}(${params}): Promise<void> {\n${source}\n}`)
}

function emitHandlerList(
  handlers: readonly IREventHandler[],
  context: VueEmitContext,
  aliases: ReadonlyMap<string, string>
): string[] {
  const lines: string[] = []
  for (const handler of handlers) {
    const body = emitHandler(handler, context, aliases)
    if (!body.length) continue
    let state: string | undefined
    if (handler.kind === 'setState') state = handler.stateName
    else if (handler.kind === 'setVariable') state = handler.docStateName
    const statement =
      body.join('; ') +
      ';' +
      (state ? previewDebugStep(context.devMode, 'state', state, 'changed') : '')
    if (context.devMode) lines.push(previewDebugAction(statement, handler.kind, true))
    else appendAll(lines, body)
  }
  return lines
}

// oxlint-disable-next-line complexity -- The switch is deliberately exhaustive over the Vue v1 event contract.
function emitHandler(
  handler: IREventHandler,
  context: VueEmitContext,
  aliases: ReadonlyMap<string, string>
): string[] {
  if (
    (handler.kind === 'supabaseQuery' ||
      handler.kind === 'supabaseMutation' ||
      handler.kind === 'supabaseAuth') &&
    !context.supabaseAvailable
  ) {
    return []
  }
  if (handler.kind === 'invokeServerWorkflow' && !context.serverWorkflowAvailable) return []
  switch (handler.kind) {
    case 'setState':
      return emitVueStateHandler(handler, context, aliases)
    case 'setVariable': {
      const expressionAliases = new Map(aliases)
      if (handler.mode === 'functional') {
        expressionAliases.set('prev', '__opPrevious')
        const expression = previewDebugExpression(
          scriptExpression(handler.ast, context.refNames, expressionAliases),
          context.devMode
        )
        return [
          `{ const __opPrevious = __getDocState<${docStateTypeScript(context.docStateTypes.get(handler.docStateName))}>(${scriptJSON(handler.docStateName)}); __setDocState(${scriptJSON(handler.docStateName)}, ${expression}) }`
        ]
      }
      const expression = previewDebugExpression(
        scriptExpression(handler.ast, context.refNames, expressionAliases),
        context.devMode
      )
      return [`__setDocState(${scriptJSON(handler.docStateName)}, ${expression})`]
    }
    case 'navigate':
      return emitNavigate(handler, context, aliases)
    case 'back':
      return [
        ...(context.applicationGuards
          ? ['if (!__opCanNavigate(__opNavigationOrigin)) return']
          : []),
        `await __opBack(${scriptJSON(handler.fallback)})`
      ]
    case 'apiCall': {
      const url = scriptExpression(handler.url, context.refNames, aliases)
      const init =
        handler.method === 'POST'
          ? `, { method: 'POST', headers: { 'Content-Type': 'application/json' }${
              handler.body === undefined
                ? ''
                : `, body: JSON.stringify(${safeScript(handler.body)})`
            } }`
          : ''
      const successAliases = new Map(aliases)
      successAliases.set('data', '__opData')
      const failureAliases = new Map(aliases)
      failureAliases.set('error', '__opError')
      failureAliases.set('err', '__opError')
      const success = emitHandlerList(handler.onSuccess ?? [], context, successAliases).join('; ')
      const failure = emitHandlerList(handler.onError ?? [], context, failureAliases).join('; ')
      const errorWrite = handler.errorTarget
        ? `__setDocState(${scriptJSON(handler.errorTarget)}, __opError); `
        : ''
      return [
        `try { const __opResponse = await fetch(${url}${init}); const __opData = await __opResponse.json(); if (!__opResponse.ok) throw __opData; __setDocState(${scriptJSON(handler.docStateName)}, __opData); ${success} } catch (__opError) { ${errorWrite}${failure || 'console.error(__opError)'} }`
      ]
    }
    case 'backendAuth':
    case 'backendCommand':
    case 'backendCommandRecovery':
    case 'backendRequest':
      if (!context.backendAvailable) throw new Error('Backend client runtime is unavailable.')
      return [
        emitBackendClientEvent(handler, {
          expression: (ast) => scriptExpression(ast, context.refNames, aliases),
          statements: (nested, extra) =>
            emitHandlerList(nested, context, new Map([...aliases, ...(extra ?? [])])).join('; '),
          request: '__opBackend.backendRequest',
          auth: '__opBackend'
        })
      ]
    case 'supabaseQuery':
    case 'supabaseMutation':
    case 'supabaseAuth':
    case 'invokeServerWorkflow':
      return [
        emitVueBackendHandler(handler, context, aliases, (nested, nestedAliases) =>
          emitHandlerList(nested, context, nestedAliases)
        )
      ]
    case 'condition': {
      const consequent = emitHandlerList(handler.consequent, context, aliases).join('; ')
      const alternate = emitHandlerList(handler.alternate ?? [], context, aliases).join('; ')
      const suffix = alternate ? ` else { ${alternate} }` : ''
      return [
        `if (${previewDebugExpression(scriptExpression(handler.condAst, context.refNames, aliases), context.devMode)}) { ${consequent} }${suffix}`
      ]
    }
    case 'toast':
      return [emitToast(handler, context, aliases)]
    case 'confirm':
      return [emitConfirm(handler, context, aliases)]
    case 'delay':
      return [`await new Promise<void>((resolve) => setTimeout(resolve, ${handler.ms}))`]
    case 'stop':
      return ['return']
    case 'clipboard':
      return [
        `await navigator.clipboard.writeText(String(${scriptExpression(handler.ast, context.refNames, aliases)}))`
      ]
    default:
      return []
  }
}

export function emitVueUploadAttribute(
  upload: IRUpload,
  context: VueEmitContext,
  sourceId: string,
  locals: readonly VueLocalBinding[]
): string {
  const name = eventFunctionName(context, sourceId, 'upload')
  const handlerAliases = withLocalAliases(context.identAliases, locals)
  const localParams = locals.map((local) => `${local.alias}: any`)
  const params = ['__opEvent: Event', ...localParams].join(', ')
  const path = upload.pathAst
    ? '`${' +
      scriptExpression(upload.pathAst, context.refNames, handlerAliases) +
      '}/${__opFile.name}`'
    : '__opFile.name'
  const result =
    upload.resultAccess === 'private'
      ? '__opPath'
      : '__opBucket.getPublicUrl(__opPath).data.publicUrl'
  const key = scriptJSON(vueRequestKey(sourceId, 'upload'))
  context.eventFunctions.push(`async function ${name}(${params}): Promise<void> {
  const __opInput = __opEvent.target as HTMLInputElement | null
  const __opFile = __opInput?.files?.[0]
  if (!__opFile) return
  await __opRunRequest(${key}, async () => {
    const __opPath = ${path}
    const __opBucket = __opGetSupabaseClient().storage.from(${scriptJSON(upload.bucket)})
    const { error: __opError } = await __opBucket.upload(__opPath, __opFile, { upsert: true })
    if (__opError) {
      console.error('Supabase Storage upload failed:', __opError)
      return
    }
    __setDocState(${scriptJSON(upload.resultTarget)}, ${result})
  })
}`)
  const args = ['$event', ...locals.map((local) => local.alias)].join(', ')
  return `@change="${name}(${escapeAttr(args)})"`
}

function emitToast(
  handler: Extract<IREventHandler, { kind: 'toast' }>,
  context: VueEmitContext,
  aliases: ReadonlyMap<string, string>
): string {
  const message = scriptExpression(handler.ast, context.refNames, aliases)
  const options = objectLiteral([
    ['position', handler.position === undefined ? undefined : scriptJSON(handler.position)],
    ['durationMs', handler.durationMs === undefined ? undefined : String(handler.durationMs)]
  ])
  if (!options) {
    return handler.variant === 'info'
      ? `__opToast(${message})`
      : `__opToast(${message}, ${scriptJSON(handler.variant)})`
  }
  return `__opToast(${message}, ${scriptJSON(handler.variant)}, ${options})`
}

function emitConfirm(
  handler: Extract<IREventHandler, { kind: 'confirm' }>,
  context: VueEmitContext,
  aliases: ReadonlyMap<string, string>
): string {
  const message = scriptExpression(handler.ast, context.refNames, aliases)
  const options = objectLiteral([
    [
      'confirmLabel',
      handler.confirmLabel === undefined ? undefined : scriptJSON(handler.confirmLabel)
    ],
    ['cancelLabel', handler.cancelLabel === undefined ? undefined : scriptJSON(handler.cancelLabel)]
  ])
  const call = options ? `__opConfirm(${message}, ${options})` : `__opConfirm(${message})`
  const consequent = emitHandlerList(handler.consequent, context, aliases).join('; ')
  const alternate = emitHandlerList(handler.alternate ?? [], context, aliases).join('; ')
  return `if (await ${call}) { ${consequent} }${alternate ? ` else { ${alternate} }` : ''}`
}

function objectLiteral(entries: readonly [string, string | undefined][]): string {
  const present = entries.filter((entry): entry is [string, string] => entry[1] !== undefined)
  if (present.length === 0) return ''
  return `{ ${present.map(([key, value]) => `${key}: ${value}`).join(', ')} }`
}

function emitNavigate(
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

function supportedHandlers(
  handlers: readonly IREventHandler[],
  context: VueEmitContext
): IREventHandler[] {
  return handlers.filter((handler) => {
    if (!SUPPORTED_EVENT_KINDS.has(handler.kind)) return false
    if (handler.kind === 'navigate' || handler.kind === 'back') return context.routerAvailable
    if (
      handler.kind === 'supabaseQuery' ||
      handler.kind === 'supabaseMutation' ||
      handler.kind === 'supabaseAuth'
    ) {
      return context.supabaseAvailable
    }
    if (handler.kind === 'invokeServerWorkflow') return context.serverWorkflowAvailable
    return true
  })
}

function eventFunctionName(context: VueEmitContext, sourceId: string, event: string): string {
  context.eventIndex += 1
  const stem = `${sourceId}_${event}`.replace(/[^A-Za-z0-9_$]/g, '_').slice(0, 48)
  return `__op_${stem || 'event'}_${context.eventIndex}`
}
