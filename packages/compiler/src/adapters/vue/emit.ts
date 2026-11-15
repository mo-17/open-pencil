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
import type { ComponentDef, IRNode, IRTree } from '#compiler/ir/types'
import type { CompilerOptions } from '#compiler/types'
import { compact } from 'es-toolkit'

import { emitVueBackendPageRuntime } from '#compiler/adapters/backend-client/list/index'
import { nodesHaveBackHandler } from '../react/ir-walk'
import { vueStyleAssetImportLines } from './element-attributes'
import { referencedComponents, emitNodes } from './emit/nodes'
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
import { buildVueValidationGlue } from './lowcode/validation'
import { buildVueValidationImport } from './lowcode/validation/summary'
import { buildVueModuleImports } from './modules/registry'
import { componentRootAttrs, pageRootAttrs } from './root-attributes'
import { vueSelectImports } from './select/options'
import {
  componentPropAlias,
  componentRuntimeAlias,
  createContext,
  CURRENT_USER_FALLBACK,
  prepareVueDocumentAliases,
  vuePageNeedsWatch,
  currentUserBindingWarning,
  docStateTypeScript,
  escapeAttr,
  generatedAlias,
  identifierShadowWarning,
  SAFE_HREF_RUNTIME,
  scriptExpression,
  scriptJSON,
  serializeVueStateDefault,
  type VueEmitContext,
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
  for (const line of buildVueValidationGlue(validatedFields, context)) scriptLines.push(line)
  for (const line of context.templateBindings) scriptLines.push(line)
  if (context.safeHrefRequired) scriptLines.push(SAFE_HREF_RUNTIME)
  for (const line of context.eventFunctions) scriptLines.push(line)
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
  for (const line of vueControlImports(nodes, componentDirectory, libraryDirectory))
    scriptLines.push(line)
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
  for (const line of vueStyleAssetImportLines(context)) scriptLines.push(line)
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
    for (const line of buildVueRequestGateRuntime(requestDebounceActive)) scriptLines.push(line)
  }
  for (const query of ir.listQueries ?? []) {
    scriptLines.push(emitVueListQueryRuntime(query, context, ir.requiresAuth === true))
  }
  if (ir.requiresAuth && routerAvailable && currentUser && supabaseAvailable) {
    for (const line of buildVueAuthGuardRuntime(currentUser, ir.authRedirect ?? '/login'))
      scriptLines.push(line)
  }
  for (const line of emitVueBackendPageRuntime(ir, context, routerAvailable, currentUser))
    scriptLines.push(line)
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
  let scriptLines = [vueImports]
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
    for (const line of buildVueRequestGateRuntime(requestDebounceActive)) scriptLines.push(line)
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
  scriptLines = scriptLines
    .slice(0, 1)
    .concat(vueStyleAssetImportLines(context), scriptLines.slice(1))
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
