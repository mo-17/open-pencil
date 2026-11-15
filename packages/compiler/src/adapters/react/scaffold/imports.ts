import { nodesUseMountedValidationSummary } from '#compiler/adapters/validation-summary'
import type { IRNode, IRTree } from '#compiler/ir/types'

import {
  pageHasDocumentStateMotionDriver,
  pageUsesAnalytics,
  pageUsesConfirm,
  pageUsesServerWorkflow,
  pageUsesSupabase,
  pageUsesToast
} from '../ir-walk'
import { validationUsesDocStateSnapshot, validationUsesRemote } from '../lowcode/validation'
import { collectKitImports, kitImportLine } from '../ui-kit/registry'
import type { UIKitAdapter } from '../ui-kit/types'

/**
 * Phase 2 §2: build the `import { useDocState, setDocState } from '<path>'`
 * line. `useDocState` is included only if the page reads at least one
 * doc-state; `setDocState` only if it writes at least one. When neither is
 * needed the function returns an empty string and the page omits the import.
 */
/** Phase 3 §2 / §10 v2 / v3 + §19: the lowcode runtime imports a page pulls in
 *  on demand — the Supabase client, the toast / confirm prompters, and the
 *  validation helper. Extracted from `buildPageFile` to keep it under the
 *  cyclomatic-complexity gate (each gate is its own branch). */
export function buildLowcodeRuntimeImports(
  ir: IRTree,
  paths: {
    supabase: string
    server: string
    toast: string
    confirm: string
    validation: string
    analytics: string
  }
): string {
  const supabase = pageUsesSupabase(ir)
    ? `import { getSupabaseClient } from '${paths.supabase}'\n`
    : ''
  const toast = pageUsesToast(ir) ? `import { __opToast } from '${paths.toast}'\n` : ''
  const server = pageUsesServerWorkflow(ir)
    ? `import { invokeServerWorkflow } from '${paths.server}'\n`
    : ''
  const confirm = pageUsesConfirm(ir) ? `import { __opConfirm } from '${paths.confirm}'\n` : ''
  const validation =
    (ir.validatedFields?.length ?? 0) > 0
      ? `import { ${validationImportNames(ir.validatedFields ?? [], ir.children).join(', ')} } from '${paths.validation}'\n`
      : ''
  const analytics = pageUsesAnalytics(ir)
    ? `import { __opTrackEvent } from '${paths.analytics}'\n`
    : ''
  return supabase + server + toast + confirm + validation + analytics
}

function validationImportNames(
  fields: readonly NonNullable<IRTree['validatedFields']>[number][],
  nodes: readonly IRNode[]
): string[] {
  const names = ['validateValue']
  if (validationUsesRemote(fields)) names.push('validateRemote')
  if (nodesUseMountedValidationSummary(nodes)) names.push('__OpenPencilMountedValidationSummary')
  return names.sort()
}

export function buildLowcodeStateImport(ir: IRTree, path: string): string {
  const names: string[] = []
  if (ir.docStateReads.length > 0) names.push('useDocState')
  if (ir.docStateWrites.length > 0) names.push('setDocState')
  // Phase 4 §19: a doc-state-bound validated field reads its value fresh at
  // validate time via `getDocStateSnapshot` (dodging the render-snapshot).
  if (validationUsesDocStateSnapshot(ir.validatedFields ?? [])) names.push('getDocStateSnapshot')
  if (names.length === 0) {
    return pageHasDocumentStateMotionDriver(ir) ? `import '${path}'\n` : ''
  }
  return `import { ${names.join(', ')} } from '${path}'\n`
}

/**
 * Phase 3 §15: the `import { <Component> } from '@/components/ui/<name>'` lines
 * for every kit component the subtree renders. Returns '' (→ byte-identical)
 * when no kit is active or no interactive node maps.
 */
export function buildKitImports(nodes: readonly IRNode[], uiKit: UIKitAdapter | null): string {
  if (!uiKit) return ''
  const mappings = collectKitImports(nodes, uiKit)
  if (mappings.length === 0) return ''
  return mappings.map(kitImportLine).join('\n') + '\n'
}
