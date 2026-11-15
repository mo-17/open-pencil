import { vueAutocompleteImports } from '#compiler/adapters/autocomplete/emit'
import {
  vueInputControlImports,
  vueNumberInputImports,
  vueNumberParserImports
} from '#compiler/adapters/input-control/emit'
import {
  pageViewportNodes,
  pageViewportStyleOptions
} from '#compiler/adapters/page-viewport/project'
import type { ComponentDef, IRElement, IRNode, IRTree } from '#compiler/ir/types'
import type { CompilerOptions } from '#compiler/types'
import { compact } from 'es-toolkit'

import { appendAll, insertAll } from '@open-pencil/scene-graph/arrays'

import { emitVueBackendListStatus } from '../backend-client/list-status'
import { emitVueBackendPageRuntime } from '../backend-client/lists'
import { nodesHaveBackHandler } from '../react/ir-walk'
import {
  emitVueElementAttributes,
  emitVueStyleExpression,
  vueStyleAssetImportLines
} from './element-attributes'
import { emitEventAttributes } from './events'
import { safeVueTag, VUE_VOID_TAGS } from './html'
import { buildVueAuthGuardRuntime, wrapVueAuthGuard } from './lowcode/auth'
import {
  buildVueRequestGateRuntime,
  nodesUseVueRequestDebounce,
  nodesUseVueRequestGate
} from './lowcode/request-gate'
import { emitVueListQueryRuntime } from './lowcode/supabase'
import {
  collectVueComponentLowcodeUsage,
  collectVueTreeLowcodeUsage,
  type VueLowcodeUsage
} from './lowcode/usage'
import {
  buildVueValidationGlue,
  vueValidationErrorExpression,
  vueValidationKeyBinding
} from './lowcode/validation'
import { buildVueValidationImport, emitVueValidationSummary } from './lowcode/validation/summary'
import { emitVueModuleElement } from './modules/emit'
import { buildVueModuleImports, findVueModuleAdapter } from './modules/registry'
import { componentRootAttrs, pageRootAttrs } from './root-attributes'
import { vueSelectImports, vueSelectOptionsBinding } from './select/options'
import {
  componentPropAlias,
  componentRuntimeAlias,
  createContext,
  createLocalBinding,
  CURRENT_USER_FALLBACK,
  prepareVueDocumentAliases,
  vuePageNeedsWatch,
  currentUserBindingWarning,
  docStateTypeScript,
  escapeAttr,
  escapeStaticText,
  generatedAlias,
  identifierShadowWarning,
  SAFE_HREF_RUNTIME,
  scopedIdentifier,
  scriptExpression,
  scriptJSON,
  serializeVueStateDefault,
  templateExpression,
  withLocalAliases,
  type VueEmitContext,
  type VueLocalBinding,
  type VueSourceEmission
} from './shared'

export { sanitizeVueHrefLiteral } from './shared'

const ROUTE_PARAMS_IDENT = '$params'
const QUERY_PARAMS_IDENT = '$query'

function appendVueContextRuntime(
  scriptLines: string[],
  validatedFields: Parameters<typeof buildVueValidationGlue>[0],
  context: VueEmitContext
): void {
  appendAll(scriptLines, buildVueValidationGlue(validatedFields, context))
  appendAll(scriptLines, context.templateBindings)
  if (context.safeHrefRequired) scriptLines.push(SAFE_HREF_RUNTIME)
  appendAll(scriptLines, context.eventFunctions)
}

function vueControlImports(
  nodes: readonly IRNode[],
  componentDirectory: string,
  libraryDirectory: string
): string[] {
  return [
    ...vueSelectImports(nodes, componentDirectory),
    ...vueAutocompleteImports(nodes, componentDirectory),
    ...vueInputControlImports(nodes, componentDirectory),
    ...vueNumberInputImports(nodes, componentDirectory),
    ...vueNumberParserImports(nodes, libraryDirectory)
  ]
}

function appendVueFeatureImports(
  scriptLines: string[],
  nodes: readonly IRNode[],
  componentDirectory: string,
  libraryDirectory: string,
  moduleImports: string,
  lowcode: VueLowcodeUsage
): void {
  appendAll(scriptLines, vueControlImports(nodes, componentDirectory, libraryDirectory))
  if (moduleImports) scriptLines.push(moduleImports)
  if (lowcode.toast) scriptLines.push(`import { __opToast } from '../lowcode-toast'`)
  if (lowcode.confirm) scriptLines.push(`import { __opConfirm } from '../lowcode-confirm'`)
  if (lowcode.validation) scriptLines.push(buildVueValidationImport(nodes))
}

// oxlint-disable-next-line complexity -- Page emission assembles independent router, state, asset, and event capabilities.
export function buildVuePageModule(
  ir: IRTree,
  options: CompilerOptions,
  routerAvailable: boolean,
  runtime: {
    supabase?: boolean
    serverWorkflow?: boolean
    backend?: boolean
    applicationGuards?: boolean
  } = {}
): VueSourceEmission {
  const backendAvailable = ir.backendClient !== undefined
  const lowcode = collectVueTreeLowcodeUsage(ir)
  const supabaseAvailable =
    runtime.supabase === true || (runtime.supabase === undefined && ir.supabaseConfig !== undefined)
  const serverWorkflowAvailable =
    supabaseAvailable &&
    (runtime.serverWorkflow === true ||
      (runtime.serverWorkflow === undefined && (ir.serverWorkflows?.length ?? 0) > 0))
  const requestRuntime = {
    backend: backendAvailable,
    supabase: supabaseAvailable,
    serverWorkflow: serverWorkflowAvailable
  }
  const requestGateActive = nodesUseVueRequestGate(ir.children, requestRuntime)
  const requestDebounceActive = nodesUseVueRequestDebounce(ir.children, requestRuntime)
  const validatedFields = ir.validatedFields ?? []
  const identAliases = new Map<string, string>()
  const listAliases = new Map<string, string>()
  for (const state of ir.states) identAliases.set(state.name, generatedAlias('State', state.name))
  const pageStateNames = new Set(ir.states.map((state) => state.name))
  const docStateTypes = new Map(ir.docStates.map((state) => [state.name, state.type]))
  const componentNames = referencedComponents(ir.children)
  const componentAliases = new Map(
    componentNames.map((name) => [name, componentRuntimeAlias(name)])
  )
  const { currentUserFallback, docStateReads } = prepareVueDocumentAliases(
    ir,
    identAliases,
    listAliases,
    supabaseAvailable || backendAvailable
  )
  const refNames = new Set([...identAliases.values(), ...listAliases.values()])
  if (routerAvailable) {
    refNames.add(ROUTE_PARAMS_IDENT)
    refNames.add(QUERY_PARAMS_IDENT)
  }
  const context = createContext(
    options.devMode,
    routerAvailable,
    refNames,
    ir.states,
    identAliases,
    listAliases,
    docStateTypes,
    componentAliases,
    requestRuntime
  )
  if (currentUserFallback) context.warnings.push(currentUserBindingWarning())
  for (const name of docStateReads) {
    if (pageStateNames.has(name)) {
      context.warnings.push(identifierShadowWarning(name, 'document state', 'page state'))
    }
  }
  for (const query of ir.listQueries ?? []) {
    if (identAliases.get(query.rowsName) !== listAliases.get(query.rowsName)) {
      context.warnings.push(identifierShadowWarning(query.rowsName, 'list rows', 'page state'))
    }
  }
  context.applicationGuards = ir.applicationGuardsEnabled
  context.hoistStyles = ir.pageViewport?.mode === 'responsive'
  const body = emitNodes(pageViewportNodes(ir), context, ir.requiresAuth ? 3 : 1, [])
  const currentUser = identAliases.get('$currentUser')
  const template = wrapVueAuthGuard(body, ir.requiresAuth === true, currentUser)
  const vueNames = ['computed as __vueComputed', 'ref as __vueRef']
  if (lowcode.validation) vueNames.push('useId as __vueUseId')
  if (vuePageNeedsWatch(ir, routerAvailable)) {
    vueNames.push('watch as __vueWatch')
  }
  if (requestDebounceActive) vueNames.push('onBeforeUnmount as __vueOnBeforeUnmount')
  const vueImports = `import { ${vueNames.join(', ')} } from 'vue'`
  const routerImports = routerAvailable
    ? `\nimport { useRoute as __useRoute, useRouter as __useRouter } from 'vue-router'`
    : ''
  const componentImports = componentNames
    .map((name) => `import ${componentAliases.get(name)} from '../components/${name}.vue'`)
    .join('\n')
  const moduleImports = buildVueModuleImports(ir.children)
  const docStateActive =
    ir.docStates.length > 0 || docStateReads.length > 0 || ir.docStateWrites.length > 0
  const docImport = docStateActive
    ? `import { getDocState as __getDocState, setDocState as __setDocState, useDocState as __useDocState } from '../lowcode-state'`
    : ''
  const scriptLines: string[] = [vueImports + routerImports]
  if (ir.applicationGuardsEnabled)
    scriptLines.push(
      "import { useApplicationGuardNavigationOwner as __opUseNavigationOwner } from '../lib/open-pencil-application-guards-vue'",
      'const __opCanNavigate = __opUseNavigationOwner()'
    )
  if (routerAvailable && nodesHaveBackHandler(ir.children))
    scriptLines.push(
      "import { createApplicationBack as __opCreateApplicationBack } from '../_application_navigation'"
    )
  if (ir.applicationStateRetention !== undefined)
    scriptLines.push(
      "import { useApplicationPageState as __opUseApplicationPageState, useApplicationPageScroll as __opUseApplicationPageScroll } from '../lib/open-pencil-application-session-vue'"
    )
  if (ir.applicationLeaveConfirm)
    scriptLines.push(
      "import { useApplicationLeave as __opUseApplicationLeave } from '../lib/open-pencil-application-guards-vue'"
    )
  const pageViewport = ir.pageViewport?.mode !== 'fixed' ? ir.pageViewport : undefined
  if (pageViewport) {
    scriptLines.push("import OPPageViewport from '../components/_open-pencil-page-viewport.vue'")
  }
  if (backendAvailable) scriptLines.push("import * as __opBackend from '../lowcode-backend'")
  if (componentImports) scriptLines.push(componentImports)
  appendVueFeatureImports(
    scriptLines,
    ir.children,
    '../components',
    '../lib',
    moduleImports,
    lowcode
  )
  if ((lowcode.supabase || currentUser) && supabaseAvailable) {
    scriptLines.push(
      `import { getSupabaseClient as __opGetSupabaseClient } from '../lowcode-supabase'`
    )
  }
  if (lowcode.serverWorkflow && serverWorkflowAvailable) {
    scriptLines.push(
      `import { invokeServerWorkflow as __opInvokeServerWorkflow } from '../lowcode-server'`
    )
  }
  appendAll(scriptLines, vueStyleAssetImportLines(context))
  if (docImport) scriptLines.push(docImport)
  if (routerAvailable) {
    scriptLines.push('const __opRouter = __useRouter()', 'const __opRoute = __useRoute()')
    if (nodesHaveBackHandler(ir.children))
      scriptLines.push('const __opBack = __opCreateApplicationBack(__opRouter)')
    scriptLines.push(
      'const $params = __vueComputed(() => __opRoute.params)',
      'const $query = __vueComputed(() => __opRoute.query)'
    )
  } else if (ir.usesRouteParams || ir.usesQueryParams) {
    scriptLines.push('const $params: Record<string, string> = {}')
    scriptLines.push('const $query: Record<string, string> = {}')
  }
  if (currentUserFallback) scriptLines.push(CURRENT_USER_FALLBACK)
  for (const query of ir.listQueries ?? []) {
    scriptLines.push(`const ${listAliases.get(query.rowsName)} = __vueRef<unknown[]>([])`)
  }
  for (const state of ir.states)
    scriptLines.push(
      emitState(state, context, ir.applicationStateRetention === 'preserve' ? ir.pageId : undefined)
    )
  if (ir.applicationStateRetention !== undefined)
    scriptLines.push(
      `__opUseApplicationPageScroll(${scriptJSON(ir.pageId)}, ${scriptJSON(ir.applicationStateRetention)})`
    )
  for (const name of docStateReads) {
    if (pageStateNames.has(name)) continue
    scriptLines.push(
      `const ${identAliases.get(name)} = __useDocState<${docStateTypeScript(docStateTypes.get(name))}>(${scriptJSON(name)})`
    )
  }
  if (ir.applicationLeaveConfirm)
    scriptLines.push(
      `__opUseApplicationLeave(${scriptJSON(ir.pageId)}, () => ({ ${ir.states.map((state) => `${scriptJSON(state.name)}: ${identAliases.get(state.name)}.value`).join(', ')} }))`
    )
  if (requestGateActive) {
    appendAll(scriptLines, buildVueRequestGateRuntime(requestDebounceActive))
  }
  for (const query of ir.listQueries ?? []) {
    scriptLines.push(emitVueListQueryRuntime(query, context, ir.requiresAuth === true))
  }
  if (ir.requiresAuth && routerAvailable && currentUser && supabaseAvailable) {
    appendAll(scriptLines, buildVueAuthGuardRuntime(currentUser, ir.authRedirect ?? '/login'))
  }
  appendAll(scriptLines, emitVueBackendPageRuntime(ir, context, routerAvailable, currentUser))
  appendVueContextRuntime(scriptLines, validatedFields, context)
  if (pageViewport)
    scriptLines.push(`const __opPageViewport = ${scriptJSON(pageViewport)} as const`)
  if (pageViewport)
    scriptLines.push(
      `const __opPageViewportStyles = ${scriptJSON(pageViewportStyleOptions(ir))} as const`
    )
  const wrapperTag = pageViewport ? 'OPPageViewport' : 'main'
  const viewportAttr = pageViewport
    ? ' :config="__opPageViewport" v-bind="__opPageViewportStyles"'
    : ''
  return {
    source: `<script setup lang="ts">
${compact(scriptLines).join('\n')}
</script>

<template>
  <${wrapperTag}${viewportAttr}${pageRootAttrs(ir, options.devMode, requestGateActive)}>
${template}  </${wrapperTag}>
</template>
`,
    warnings: context.warnings
  }
}

// oxlint-disable-next-line complexity -- Component emission handles props, variants, state, and fallback rendering in one SFC.
export function buildVueComponentModule(
  definition: ComponentDef,
  options: CompilerOptions,
  routerAvailable: boolean,
  docStateTypes: ReadonlyMap<string, IRTree['docStates'][number]['type']> = new Map(),
  runtime: {
    supabase?: boolean
    serverWorkflow?: boolean
    backend?: boolean
    applicationGuards?: boolean
  } = {}
): VueSourceEmission {
  const backendAvailable = definition.backendClient !== undefined
  const lowcode = collectVueComponentLowcodeUsage(definition)
  const validatedFields = definition.validatedFields ?? []
  const rawDocStateReads = definition.docStateReads ?? []
  const supabaseAvailable = runtime.supabase === true
  const serverWorkflowAvailable = runtime.serverWorkflow === true && supabaseAvailable
  const currentUserUnsupported =
    rawDocStateReads.includes('$currentUser') && !supabaseAvailable && !backendAvailable
  const usesRouteParams = rawDocStateReads.includes(ROUTE_PARAMS_IDENT)
  const usesQueryParams = rawDocStateReads.includes(QUERY_PARAMS_IDENT)
  const docStateReads = rawDocStateReads.filter(
    (name) =>
      (name !== '$currentUser' || supabaseAvailable || backendAvailable) &&
      name !== ROUTE_PARAMS_IDENT &&
      name !== QUERY_PARAMS_IDENT
  )
  const propDefs = [
    ...definition.props,
    ...(definition.variantAxes ?? []).map((axis) => ({
      name: axis.name,
      kind: 'variant' as const,
      defaultValue: axis.defaultValue
    }))
  ]
  const propNames = new Set(propDefs.map((prop) => prop.name))
  const identAliases = new Map(propDefs.map((prop) => [prop.name, componentPropAlias(prop.name)]))
  const bodyNodes = definition.variants
    ? definition.variants.flatMap((variant) => variant.children)
    : definition.children
  const requestRuntime = {
    backend: backendAvailable,
    supabase: supabaseAvailable,
    serverWorkflow: serverWorkflowAvailable
  }
  const requestGateActive = nodesUseVueRequestGate(bodyNodes, requestRuntime)
  const requestDebounceActive = nodesUseVueRequestDebounce(bodyNodes, requestRuntime)
  const componentNames = referencedComponents(bodyNodes).filter((name) => name !== definition.name)
  const componentAliases = new Map(
    componentNames.map((name) => [name, componentRuntimeAlias(name)])
  )
  const moduleImports = buildVueModuleImports(bodyNodes)
  for (const name of docStateReads) {
    if (!identAliases.has(name)) identAliases.set(name, generatedAlias('Doc', name))
  }
  const refNames = new Set(identAliases.values())
  if (routerAvailable) {
    if (usesRouteParams) refNames.add(ROUTE_PARAMS_IDENT)
    if (usesQueryParams) refNames.add(QUERY_PARAMS_IDENT)
  }
  const context = createContext(
    options.devMode,
    routerAvailable,
    refNames,
    [],
    identAliases,
    new Map(),
    docStateTypes,
    componentAliases,
    requestRuntime
  )
  context.applicationGuards = runtime.applicationGuards
  if (currentUserUnsupported) context.warnings.push(currentUserBindingWarning())
  for (const name of docStateReads) {
    if (propNames.has(name)) {
      context.warnings.push(identifierShadowWarning(name, 'document state', 'component prop'))
    }
  }
  const vueNames = ['computed as __vueComputed']
  if (lowcode.validation || requestGateActive) vueNames.push('ref as __vueRef')
  if (lowcode.validation) vueNames.push('useId as __vueUseId')
  if (requestDebounceActive) vueNames.push('onBeforeUnmount as __vueOnBeforeUnmount')
  const vueImports = `import { ${vueNames.join(', ')} } from 'vue'`
  const scriptLines = [vueImports]
  if (runtime.applicationGuards)
    scriptLines.push(
      "import { useApplicationGuardNavigationOwner as __opUseNavigationOwner } from '../lib/open-pencil-application-guards-vue'",
      'const __opCanNavigate = __opUseNavigationOwner()'
    )
  if (routerAvailable && nodesHaveBackHandler(bodyNodes))
    scriptLines.push(
      "import { createApplicationBack as __opCreateApplicationBack } from '../_application_navigation'"
    )
  if (backendAvailable) scriptLines.push("import * as __opBackend from '../lowcode-backend'")
  if (routerAvailable) {
    const imports = [
      ...(usesRouteParams || usesQueryParams ? ['useRoute as __useRoute'] : []),
      'useRouter as __useRouter'
    ]
    scriptLines.push(
      `import { ${imports.join(', ')} } from 'vue-router'`,
      'const __opRouter = __useRouter()'
    )
    if (nodesHaveBackHandler(bodyNodes))
      scriptLines.push('const __opBack = __opCreateApplicationBack(__opRouter)')
    if (usesRouteParams || usesQueryParams) {
      scriptLines.push('const __opRoute = __useRoute()')
      if (usesRouteParams) {
        scriptLines.push('const $params = __vueComputed(() => __opRoute.params)')
      }
      if (usesQueryParams) scriptLines.push('const $query = __vueComputed(() => __opRoute.query)')
    }
  } else {
    if (usesRouteParams) scriptLines.push('const $params: Record<string, string> = {}')
    if (usesQueryParams) scriptLines.push('const $query: Record<string, string> = {}')
  }
  for (const name of componentNames) {
    scriptLines.push(`import ${componentAliases.get(name)} from './${name}.vue'`)
  }
  appendVueFeatureImports(scriptLines, bodyNodes, '.', '../lib', moduleImports, lowcode)
  if ((lowcode.supabase || rawDocStateReads.includes('$currentUser')) && supabaseAvailable) {
    scriptLines.push(
      `import { getSupabaseClient as __opGetSupabaseClient } from '../lowcode-supabase'`
    )
  }
  if (lowcode.serverWorkflow && serverWorkflowAvailable) {
    scriptLines.push(
      `import { invokeServerWorkflow as __opInvokeServerWorkflow } from '../lowcode-server'`
    )
  }
  if (docStateReads.length > 0 || (definition.docStateWrites?.length ?? 0) > 0) {
    scriptLines.push(
      `import { getDocState as __getDocState, setDocState as __setDocState, useDocState as __useDocState } from '../lowcode-state'`
    )
  }
  if (currentUserUnsupported) scriptLines.push(CURRENT_USER_FALLBACK)
  if (propDefs.length > 0) {
    const fields = propDefs
      .map((prop) => {
        const type = prop.kind === 'style' ? 'Record<string, string>' : 'string'
        return `  ${identAliases.get(prop.name)}?: ${type}`
      })
      .join('\n')
    scriptLines.push(`const __opProps = defineProps<{\n${fields}\n}>()`)
    for (const prop of propDefs) {
      const alias = identAliases.get(prop.name) as string
      if (prop.kind === 'style') {
        scriptLines.push(`const ${alias} = __vueComputed(() => __opProps.${alias})`)
      } else {
        scriptLines.push(
          `const ${alias} = __vueComputed(() => __opProps.${alias} ?? ${scriptJSON(prop.defaultValue)})`
        )
      }
    }
  }
  for (const name of docStateReads) {
    if (propNames.has(name)) continue
    scriptLines.push(
      `const ${identAliases.get(name)} = __useDocState<${docStateTypeScript(docStateTypes.get(name))}>(${scriptJSON(name)})`
    )
  }
  if (requestGateActive) {
    appendAll(scriptLines, buildVueRequestGateRuntime(requestDebounceActive))
  }

  let template: string
  if (definition.variants && definition.variantAxes) {
    const key = definition.variantAxes
      .map((axis) => `${identAliases.get(axis.name)}.value`)
      .join(', ')
    scriptLines.push(`const __variantKey = __vueComputed(() => [${key}].join('|'))`)
    const defaultKey = definition.variantAxes.map((axis) => axis.defaultValue).join('|')
    const fallback =
      definition.variants.find((variant) => variant.key === defaultKey) ?? definition.variants[0]
    const guarded = definition.variants.filter((variant) => variant !== fallback)
    if (guarded.length === 0) {
      template = emitNodes(fallback.children, context, 2, [])
    } else {
      template = [
        ...guarded.map((variant, index) => {
          const directive = index === 0 ? 'v-if' : 'v-else-if'
          const nodes = emitNodes(variant.children, context, 2, [])
          return `    <template ${directive}="__variantKey === ${escapeAttr(scriptJSON(variant.key))}">\n${nodes}    </template>\n`
        }),
        `    <template v-else>\n${emitNodes(fallback.children, context, 2, [])}    </template>\n`
      ].join('')
    }
  } else {
    template = emitNodes(definition.children, context, 2, [])
  }
  insertAll(scriptLines, 1, vueStyleAssetImportLines(context))
  appendVueContextRuntime(scriptLines, validatedFields, context)
  return {
    source: `<script setup lang="ts">
${scriptLines.join('\n')}
</script>

<template>
  <div${componentRootAttrs(definition.componentId, options.devMode, requestGateActive)}>
${template}  </div>
</template>
`,
    warnings: context.warnings
  }
}

function emitState(
  state: IRTree['states'][number],
  context: VueEmitContext,
  applicationPageId?: string
): string {
  const name = context.identAliases.get(state.name) ?? state.name
  const value = serializeVueStateDefault(state.defaultValue, state.type)
  const type = docStateTypeScript(state.type)
  if (state.computed) {
    return `const ${name} = __vueComputed<${type}>(() => ${scriptExpression(state.computed.ast, context.refNames, context.identAliases)})`
  }
  if (state.computedInvalid) return `const ${name} = __vueComputed<${type}>(() => ${value})`
  if (applicationPageId !== undefined)
    return `const ${name} = __opUseApplicationPageState<${type}>(${scriptJSON(applicationPageId)}, ${scriptJSON(state.name)}, ${value})`
  return `const ${name} = __vueRef<${type}>(${value})`
}

function emitNodes(
  nodes: readonly IRNode[],
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  return nodes.map((node) => emitNode(node, context, indent, locals)).join('')
}

function emitNode(
  node: IRNode,
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  const pad = '  '.repeat(indent)
  switch (node.kind) {
    case 'text':
      return `${pad}${escapeStaticText(node.value)}\n`
    case 'expression': {
      context.expressionIndex += 1
      const name = `__opTextExpr_${context.expressionIndex}`
      const fallback = node.fallback === undefined ? '' : ` ?? ${scriptJSON(node.fallback)}`
      const aliases = withLocalAliases(context.identAliases, locals)
      const expression = scriptExpression(node.ast, context.refNames, aliases)
      if (locals.length === 0) {
        context.templateBindings.push(
          `const ${name} = __vueComputed(() => ${expression}${fallback})`
        )
        return `${pad}{{ ${name} }}\n`
      }
      const params = locals.map((local) => `${local.alias}: any`).join(', ')
      const args = locals.map((local) => local.alias).join(', ')
      context.templateBindings.push(`const ${name} = (${params}) => ${expression}${fallback}`)
      return `${pad}{{ ${name}(${args}) }}\n`
    }
    case 'conditional':
      return `${pad}<template v-if="${escapeAttr(templateExpression(node.ast, context.identAliases, locals))}">\n${emitNode(
        node.consequent,
        context,
        indent + 1,
        locals
      )}${pad}</template>\n`
    case 'list': {
      const item = createLocalBinding(node.itemName, locals.length)
      const index = createLocalBinding(node.indexName, locals.length + 1)
      index.iterationIndex = true
      const nextLocals = [...locals, item, index]
      const arrayName =
        context.listAliases.get(node.arrayName) ??
        scopedIdentifier(node.arrayName, context.identAliases, locals)
      const expression = `(${arrayName} ?? [])`
      return (
        emitVueBackendListStatus(node, arrayName, indent) +
        `${pad}<template v-for="(${item.alias}, ${index.alias}) in ${escapeAttr(expression)}" :key="${escapeAttr(index.alias)}">\n${emitNode(
          node.template,
          context,
          indent + 1,
          nextLocals
        )}${pad}</template>\n`
      )
    }
    case 'componentRef': {
      const attrs: string[] = []
      if (node.className) attrs.push(`class="${escapeAttr(node.className)}"`)
      if (node.styleAttr)
        attrs.push(`:style="${escapeAttr(emitVueStyleExpression(node.styleAttr, context))}"`)
      if (context.devMode) attrs.push(`data-node-id="${escapeAttr(node.sourceId)}"`)
      for (const prop of node.props) {
        const propName = componentPropAlias(prop.name)
        if (typeof prop.value === 'string') {
          attrs.push(`${propName}="${escapeAttr(prop.value)}"`)
        } else if (prop.kind === 'style') {
          attrs.push(
            `:${propName}="${escapeAttr(
              emitVueStyleExpression({ kind: 'styleAttr', declarations: prop.value }, context)
            )}"`
          )
        } else {
          attrs.push(`:${propName}="${escapeAttr(scriptJSON(prop.value))}"`)
        }
      }
      appendAll(attrs, emitEventAttributes(node.events, context, node.sourceId, locals))
      const component = context.componentAliases.get(node.name) ?? node.name
      return `${pad}<${component}${attrs.length ? ` ${attrs.join(' ')}` : ''} />\n`
    }
    case 'element':
      return emitElement(node, context, indent, locals)
  }
  throw new Error('Unsupported Vue IR node')
}

function emitElement(
  node: IRElement,
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  const element = emitElementCore(node, context, indent, locals)
  if (!node.validation) return element
  return `${element}${emitValidationError(node.validation.key, context, indent, locals)}`
}

function emitElementCore(
  node: IRElement,
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  const moduleAdapter = node.module ? findVueModuleAdapter(node.module) : null
  if (moduleAdapter) {
    return emitVueModuleElement(node, moduleAdapter, context, indent, {
      locals,
      attrs: emitVueElementAttributes(node, context, locals),
      renderChildren: (nodes, childIndent) => emitNodes(nodes, context, childIndent, locals)
    })
  }
  const pad = '  '.repeat(indent)
  let tagName = node.tag
  if (node.image) tagName = 'img'
  if (node.link) tagName = 'a'
  const tag = safeVueTag(tagName)
  const attrs = emitVueElementAttributes(node, context, locals)
  const enhancedInput = emitVueEnhancedInput(node, context, pad, attrs)
  if (enhancedInput !== null) return enhancedInput
  if (node.tag === 'select' && node.selectFeatures) {
    attrs.push(
      `:options="${escapeAttr(vueSelectOptionsBinding(node, context, locals))}"`,
      `:show-search="${node.selectFeatures.showSearch}"`,
      `:virtual="${node.selectFeatures.virtual}"`
    )
    return `${pad}<OpEnhancedSelect${attrs.length ? ` ${attrs.join(' ')}` : ''} />\n`
  }
  const open = `${pad}<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}`
  if (VUE_VOID_TAGS.has(tag)) return `${open} />\n`
  if (node.rawHtml !== undefined) return `${open}></${tag}>\n`
  const children = emitNodes(node.children, context, indent + 1, locals)
  const summary =
    node.formValidationSummary && node.formValidationKeys
      ? emitVueValidationSummary(
          node.formValidationKeys,
          node.formValidationSummary.title,
          context,
          indent + 1,
          node.formValidationMountedOnly
        )
      : ''
  return `${open}>\n${summary}${children}${pad}</${tag}>\n`
}

function emitVueEnhancedInput(
  node: IRElement,
  context: VueEmitContext,
  pad: string,
  attrs: string[]
): string | null {
  if (node.tag !== 'input') return null
  let component: string
  if (node.inputControl) {
    const binding = `__opInputControl_${++context.expressionIndex}`
    context.templateBindings.push(`const ${binding} = ${scriptJSON(node.inputControl)} as const`)
    attrs.push(`:config="${binding}"`)
    component = 'OpInputControl'
  } else if (node.inputSuggestions) {
    const binding = `__opSuggestions_${++context.expressionIndex}`
    context.templateBindings.push(`const ${binding} = ${scriptJSON(node.inputSuggestions)}`)
    attrs.push(`:suggestions="${binding}"`)
    component = 'OpAutocomplete'
  } else if (node.controlled?.write.targetType === 'number') {
    component = 'OpNumberInput'
  } else return null
  appendVueInputResetProps(node, attrs)
  return `${pad}<${component}${attrs.length ? ` ${attrs.join(' ')}` : ''} />\n`
}

function appendVueInputResetProps(node: IRElement, attrs: string[]): void {
  if (node.controlled)
    attrs.push(
      `form-reset-field-key="${escapeAttr(`${node.controlled.write.kind}:${node.controlled.write.name}`)}"`
    )
  if (node.validation)
    attrs.push(
      `@external-rebase="${escapeAttr(`__resetFieldValidation(${scriptJSON(node.validation.key)})`)}"`
    )
}

function emitValidationError(
  key: string,
  context: VueEmitContext,
  indent: number,
  locals: readonly VueLocalBinding[]
): string {
  const pad = '  '.repeat(indent)
  const binding = vueValidationKeyBinding(context, key)
  const id = vueValidationErrorExpression(key, locals)
  return `${pad}<p v-if="${binding} in __fieldErrors && __fieldErrors[${binding}]" :id="${id}" class="openpencil-validation-error" role="alert">{{ __fieldErrors[${binding}] }}</p>\n`
}

function referencedComponents(nodes: readonly IRNode[]): string[] {
  const names = new Set<string>()
  const visit = (node: IRNode): void => {
    if (node.kind === 'componentRef') {
      names.add(node.name)
      return
    }
    if (node.kind === 'conditional') return visit(node.consequent)
    if (node.kind === 'list') return visit(node.template)
    if (node.kind === 'element') node.children.forEach(visit)
  }
  nodes.forEach(visit)
  return [...names].sort((a, b) => a.localeCompare(b))
}
