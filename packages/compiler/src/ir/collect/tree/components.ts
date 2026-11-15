import { type CompilerStyleOptions } from '#compiler/ir/style'
import type {
  ComponentDef,
  ComponentProp,
  VariantCase,
  IRAsset,
  IRFieldValidation,
  IRServerWorkflow,
  IRWarning
} from '#compiler/ir/types'

import type { BackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'
import { type SceneGraph } from '@open-pencil/scene-graph'

import { backendClientConfig, attachBackendClient } from '../backend-client'
import {
  COMPONENT_FIXED_PROP_NAMES,
  type ComponentMeta,
  type ComponentRegistry,
  type ComponentSlot
} from '../components'
import { collectMotionDriverNodeIds } from '../drivers'
import { type MotionLoweringCache } from '../motion'
import { buildPrototypeCollectIndex } from '../prototype'
import { collectServerWorkflows } from '../server-workflows'
import type { WalkCtx } from './context'
import {
  indexDocStatesByName,
  collectDocStates,
  hasValidSupabaseConfig,
  liftWorkflows,
  backendStorageBucketAccess
} from './document'
import { collectChildSubtree } from './walk'

/**
 * Phase 3 §8 — collect a ComponentDef for every registered COMPONENT master.
 * Each master's visible children are walked with the same `nodeToIR` pipeline
 * (so they reuse all element/text/binding emit logic, and nested instances
 * become refs), producing the shared subtree the adapter wraps in a component
 * function. Page-state is out of scope for reusable components (empty `states`);
 * doc-state is global so its index is shared.
 */
export function collectComponents(
  graph: SceneGraph,
  components: ComponentRegistry,
  i18n = false,
  styleOptions: CompilerStyleOptions = {},
  motionCache: MotionLoweringCache = new Map(),
  prevalidatedServerWorkflows?: readonly IRServerWorkflow[] | null,
  backendApplication?: BackendApplicationSpecV1
): { defs: ComponentDef[]; warnings: IRWarning[] } {
  const warnings: IRWarning[] = []
  // Discard doc-state warnings here — they're already surfaced per page.
  const root = graph.getNode(graph.rootId)
  const liftedServerWorkflows =
    prevalidatedServerWorkflows === undefined
      ? collectServerWorkflows(root?.lowcodeServerWorkflows, warnings)
      : (prevalidatedServerWorkflows ?? undefined)
  const serverWorkflows = liftedServerWorkflows ? [...liftedServerWorkflows] : undefined
  const serverWorkflowsById = new Map(
    (serverWorkflows ?? []).map((workflow) => [workflow.id, workflow])
  )
  const globalDocStates = indexDocStatesByName(
    collectDocStates(
      graph,
      [],
      Boolean(
        hasValidSupabaseConfig(root?.lowcodeSupabaseConfig) ||
        backendClientConfig(backendApplication)
      )
    )
  )
  const workflows = liftWorkflows(graph)
  const prototypeIndex = buildPrototypeCollectIndex(graph)
  const motionDriverNodeIds = collectMotionDriverNodeIds(graph)
  const defs: ComponentDef[] = []
  for (const [componentId, meta] of components) {
    const master = graph.getNode(componentId)
    if (!master) continue
    const assets = new Map<string, IRAsset>()
    const docStateReads = new Set<string>()
    const docStateWrites = new Set<string>()
    const validatedFields: IRFieldValidation[] = []
    const componentLocalNames = componentGeneratedLocalNames(meta)
    const docStates = new Map(globalDocStates)
    for (const name of componentLocalNames) {
      if (!docStates.delete(name)) continue
      warnings.push({
        code: 'component-docstate-identifier-collision',
        message: `component ${JSON.stringify(meta.name)} document state ${JSON.stringify(name)} collides with a generated prop/local binding and is unavailable in this component`,
        nodeId: componentId
      })
    }
    const baseCtx: WalkCtx = {
      graph,
      states: new Map(),
      docStates,
      docStateReads,
      docStateWrites,
      warnings,
      inScope: new Set(),
      inForm: false,
      components,
      workflows,
      serverWorkflows: serverWorkflowsById,
      storageBucketAccess: backendStorageBucketAccess(backendApplication),
      backendApplication,
      i18n,
      styleOptions,
      assets,
      validatedFields,
      motionCache,
      motionDriverNodeIds,
      prototypeContext: {
        graph,
        pageId: '',
        warnings,
        index: prototypeIndex,
        components,
        componentBody: true,
        componentRootId: componentId
      }
    }
    const variantMeta = meta.variants
    if (variantMeta) {
      // Phase 3 §8 v4: a COMPONENT_SET — one ComponentDef with per-axis variant
      // props. Phase 3 §8 v5: variant subtrees are now also collected with the
      // SET's `propSlots`, so a `:text` / `:fills` override on a variant
      // instance parameterizes the matching node in every variant subtree (each
      // emitting `{prop ?? ownLiteral}` — see `variantBody`).
      const variants: VariantCase[] = variantMeta.cases.map((c) => ({
        key: variantMeta.axes.map((a) => c.values[a.rawName] ?? '').join('|'),
        children: collectChildSubtree(graph, c.childId, {
          ...baseCtx,
          componentPropSlots: meta.propSlots,
          variantBody: true,
          prototypeContext: { ...baseCtx.prototypeContext, componentRootId: c.childId }
        })
      }))
      defs.push({
        componentId,
        name: meta.name,
        children: [],
        props: dedupeProps(meta.propSlots),
        variantAxes: variantMeta.axes,
        variants,
        ...componentBodyMetadata(
          meta.prototypeBody,
          assets,
          docStateReads,
          docStateWrites,
          validatedFields
        )
      })
      continue
    }
    // Phase 3 §8 v2/v3: parameterize the master's overridden TEXT/fill children.
    const ctx: WalkCtx = { ...baseCtx, componentPropSlots: meta.propSlots }
    const props = [...meta.propSlots.values()].flatMap(slotProps)
    defs.push({
      componentId,
      name: meta.name,
      children: collectChildSubtree(graph, componentId, ctx),
      props,
      ...componentBodyMetadata(
        meta.prototypeBody,
        assets,
        docStateReads,
        docStateWrites,
        validatedFields
      )
    })
  }
  attachBackendClient(defs, backendApplication)
  return { defs, warnings }
}

function componentGeneratedLocalNames(meta: ComponentMeta): Set<string> {
  const names = new Set<string>(COMPONENT_FIXED_PROP_NAMES)
  for (const slot of meta.propSlots.values()) {
    for (const prop of [slot.text, slot.className, slot.style]) {
      if (prop) names.add(prop.name)
    }
  }
  for (const axis of meta.variants?.axes ?? []) names.add(axis.name)
  return names
}

function componentBodyMetadata(
  prototypeBody: boolean,
  assets: ReadonlyMap<string, IRAsset>,
  docStateReads: ReadonlySet<string>,
  docStateWrites: ReadonlySet<string>,
  validatedFields: readonly IRFieldValidation[]
): Pick<
  ComponentDef,
  'prototypeBody' | 'assets' | 'docStateReads' | 'docStateWrites' | 'validatedFields'
> {
  return {
    ...(prototypeBody ? { prototypeBody: true } : {}),
    ...(assets.size > 0 ? { assets: [...assets.values()] } : {}),
    ...(docStateReads.size > 0 ? { docStateReads: [...docStateReads] } : {}),
    ...(docStateWrites.size > 0 ? { docStateWrites: [...docStateWrites] } : {}),
    ...(validatedFields.length > 0 ? { validatedFields: [...validatedFields] } : {})
  }
}

/** Phase 3 §8 v5 — flatten a propSlots map to the component's prop list,
 *  de-duplicated by prop name. A COMPONENT_SET name-merges slots (many variant
 *  descendant ids → one shared slot object), so the same prop appears under
 *  several keys; dedupe so the emitted signature declares it once. */
function dedupeProps(propSlots: Map<string, ComponentSlot>): ComponentProp[] {
  const byName = new Map<string, ComponentProp>()
  for (const slot of propSlots.values()) {
    for (const prop of slotProps(slot)) {
      if (!byName.has(prop.name)) byName.set(prop.name, prop)
    }
  }
  return [...byName.values()]
}

function slotProps(slot: ComponentSlot): ComponentProp[] {
  return [slot.text, slot.className, slot.style].filter((p): p is ComponentProp => p !== undefined)
}
