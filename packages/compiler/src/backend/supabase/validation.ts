import type {
  AuthAccessOperation,
  AuthPrincipalIntent,
  AuthRowAccessIntentIR,
  BackendCapability,
  BackendDiagnostic,
  BackendWorkflowStepIR,
  DataFieldIR
} from '@open-pencil/lowcode/backend'
import { appendAll } from '@open-pencil/scene-graph/arrays'

import type { BackendProviderAdapterContext } from '../contracts'
import { backendDiagnostic } from '../diagnostics'
import { isSupabaseAllowPolicyEmittable, requiredSupabasePolicyOperations } from './policy'
import { visitSupabaseWorkflowSteps } from './policy/helpers'
import { unsupportedSupabaseTenantSemantics } from './tenant-semantics'
import { validateSecretBoundary } from './validate-secrets'

function hasRequirement(context: BackendProviderAdapterContext, capability: BackendCapability) {
  return context.application.capabilities.some((entry) => entry.capability === capability)
}

function principalKey(principal: AuthPrincipalIntent): string {
  switch (principal.kind) {
    case 'anonymous':
    case 'authenticated':
      return principal.kind
    case 'owner':
      return `owner:${principal.ownershipId}`
    case 'role':
      return `role:${principal.roleId}`
    case 'tenant-member':
      return `tenant-member:${principal.tenantId}`
    default:
      throw new TypeError('Unsupported auth principal.')
  }
}

function stepsContainHttp(steps: readonly BackendWorkflowStepIR[]): boolean {
  return steps.some(
    (step) =>
      step.kind === 'http.request' ||
      (step.kind === 'branch' &&
        (stepsContainHttp(step.consequent) || stepsContainHttp(step.alternate)))
  )
}

function policyCoverage(context: BackendProviderAdapterContext) {
  const coverage = new Map<string, Map<string, Set<AuthAccessOperation>>>()
  for (const entry of context.application.auth.rowAccess) {
    if (!isSupabaseAllowPolicyEmittable(context.application, entry)) continue
    let entity = coverage.get(entry.entityId)
    if (!entity) {
      entity = new Map()
      coverage.set(entry.entityId, entity)
    }
    const key = principalKey(entry.principal)
    let operations = entity.get(key)
    if (!operations) {
      operations = new Set()
      entity.set(key, operations)
    }
    for (const operation of entry.operations) operations.add(operation)
  }
  return coverage
}

function validateWorkflowPolicyCoverage(
  context: BackendProviderAdapterContext,
  diagnostics: BackendDiagnostic[]
): void {
  const coverage = policyCoverage(context)
  for (const workflow of context.application.workflows.workflows) {
    visitSupabaseWorkflowSteps(workflow.steps, (step) => {
      if (step.kind !== 'data.read' && step.kind !== 'data.mutate') return
      const required = requiredSupabasePolicyOperations(step)
      const policies = coverage.get(step.entityId)
      const covered = [...(policies?.values() ?? [])].some((operations) =>
        required.every((operation) => operations.has(operation))
      )
      if (!covered) {
        diagnostics.push(
          backendDiagnostic(
            'supabase-workflow-policy-coverage-required',
            'error',
            `$.workflows.${workflow.id}.${step.id}`,
            'Supabase user-scoped workflow data access requires one explicit principal policy covering every required operation.'
          )
        )
      }
    })
  }
}

function validateCapabilities(
  context: BackendProviderAdapterContext,
  diagnostics: BackendDiagnostic[]
): void {
  const data = hasRequirement(context, 'data.read') || hasRequirement(context, 'data.write')
  const storage = hasRequirement(context, 'storage.objects')
  if ((data || storage) && !hasRequirement(context, 'policy.row-level')) {
    diagnostics.push(
      backendDiagnostic(
        'supabase-row-level-capability-required',
        'error',
        '$.capabilities.policy.row-level',
        'Supabase data and storage access requires explicit row-level policy intent.'
      )
    )
  }
  if (storage && !hasRequirement(context, 'auth.identity')) {
    diagnostics.push(
      backendDiagnostic(
        'supabase-storage-auth-capability-required',
        'error',
        '$.capabilities.auth.identity',
        'Owner and tenant Storage paths require the auth.identity capability.'
      )
    )
  }
  if (context.application.workflows.workflows.length > 0) {
    if (!hasRequirement(context, 'server.functions')) {
      diagnostics.push(
        backendDiagnostic(
          'supabase-server-functions-capability-required',
          'error',
          '$.capabilities.server.functions',
          'Supabase Backend workflows require the server.functions capability.'
        )
      )
    }
    if (!hasRequirement(context, 'auth.identity')) {
      diagnostics.push(
        backendDiagnostic(
          'supabase-workflow-auth-capability-required',
          'error',
          '$.capabilities.auth.identity',
          'Authenticated Supabase Backend workflows require auth.identity.'
        )
      )
    }
  }
  const hasHttp = context.application.workflows.workflows.some((workflow) =>
    stepsContainHttp(workflow.steps)
  )
  if (hasHttp && !hasRequirement(context, 'server.http')) {
    diagnostics.push(
      backendDiagnostic(
        'supabase-server-http-capability-required',
        'error',
        '$.capabilities.server.http',
        'Supabase Backend HTTP workflow steps require server.http.'
      )
    )
  }
}

function modelField(
  context: BackendProviderAdapterContext,
  entityId: string,
  fieldId: string
): DataFieldIR | undefined {
  return context.application.dataModel.entities
    .find((entry) => entry.id === entityId)
    ?.fields.find((entry) => entry.id === fieldId)
}

function sameSupabaseFieldType(
  target: DataFieldIR | undefined,
  membership: DataFieldIR | undefined
): boolean {
  if (!target || !membership) return false
  return target.type === membership.type && target.enumId === membership.enumId
}

function validateAuthFieldTypes(
  context: BackendProviderAdapterContext,
  diagnostics: BackendDiagnostic[]
): void {
  for (const ownership of context.application.auth.ownership) {
    const identity = modelField(context, ownership.entityId, ownership.identityFieldId)
    if (identity && identity.type !== 'uuid') {
      diagnostics.push(
        backendDiagnostic(
          'supabase-owner-identity-type-unsupported',
          'error',
          `$.auth.ownership.${ownership.id}.identityFieldId`,
          'Supabase owner identity fields must be UUID-compatible with auth.uid().'
        )
      )
    }
  }
  for (const tenant of context.application.auth.tenants) {
    if (
      !tenant.membershipEntityId ||
      !tenant.membershipIdentityFieldId ||
      !tenant.membershipTenantFieldId
    ) {
      continue
    }
    const membershipIdentity = modelField(
      context,
      tenant.membershipEntityId,
      tenant.membershipIdentityFieldId
    )
    if (membershipIdentity && membershipIdentity.type !== 'uuid') {
      diagnostics.push(
        backendDiagnostic(
          'supabase-tenant-identity-type-unsupported',
          'error',
          `$.auth.tenants.${tenant.id}.membershipIdentityFieldId`,
          'Supabase membership identity fields must be UUID-compatible with auth.uid().'
        )
      )
    }
    const targetTenant = modelField(context, tenant.entityId, tenant.tenantFieldId)
    const membershipTenant = modelField(
      context,
      tenant.membershipEntityId,
      tenant.membershipTenantFieldId
    )
    if (!sameSupabaseFieldType(targetTenant, membershipTenant)) {
      diagnostics.push(
        backendDiagnostic(
          'supabase-tenant-field-type-mismatch',
          'error',
          `$.auth.tenants.${tenant.id}.membershipTenantFieldId`,
          'Supabase target and membership tenant fields must have the same database type.'
        )
      )
    }
  }
}

function tenantAuthoritiesInUse(context: BackendProviderAdapterContext): ReadonlySet<string> {
  const tenantIds = new Set<string>()
  for (const policy of context.application.auth.rowAccess) {
    if (policy.principal.kind === 'tenant-member') tenantIds.add(policy.principal.tenantId)
  }
  for (const bucket of context.application.storage?.buckets ?? []) {
    for (const rule of bucket.pathRules) {
      if (rule.principal.kind === 'tenant-member') tenantIds.add(rule.principal.tenantId)
    }
  }
  return tenantIds
}

/**
 * Tenant predicates query the membership table in the caller's RLS session. Managed Supabase
 * tables are emitted with FORCE ROW LEVEL SECURITY, so an explicit owner SELECT policy is the
 * minimum non-recursive authority that lets the membership subquery see the current user's rows.
 */
function validateTenantMembershipReadAuthority(
  context: BackendProviderAdapterContext,
  diagnostics: BackendDiagnostic[]
): void {
  const inUse = tenantAuthoritiesInUse(context)
  for (const tenant of context.application.auth.tenants) {
    if (!inUse.has(tenant.id)) continue
    const ownership = context.application.auth.ownership.find(
      (entry) =>
        entry.entityId === tenant.membershipEntityId &&
        entry.identityFieldId === tenant.membershipIdentityFieldId
    )
    const readable = Boolean(
      ownership &&
      context.application.auth.rowAccess.some(
        (entry) =>
          entry.entityId === tenant.membershipEntityId &&
          entry.effect === 'allow' &&
          entry.operations.includes('select') &&
          entry.principal.kind === 'owner' &&
          entry.principal.ownershipId === ownership.id
      )
    )
    if (readable) continue
    diagnostics.push(
      backendDiagnostic(
        'supabase-tenant-membership-select-policy-required',
        'error',
        `$.auth.tenants.${tenant.id}.membershipEntityId`,
        'Supabase tenant predicates require an owner SELECT policy on the membership entity so the current user can read their membership rows under RLS.'
      )
    )
  }
}

function validateStorageOperationDependencies(
  context: BackendProviderAdapterContext,
  diagnostics: BackendDiagnostic[]
): void {
  for (const bucket of context.application.storage?.buckets ?? []) {
    for (const rule of bucket.pathRules) {
      const operations = new Set(rule.operations)
      const missing = new Set<string>()
      if (operations.has('update') || operations.has('delete')) {
        if (!operations.has('read')) missing.add('read')
      }
      if (operations.has('upsert')) {
        for (const operation of ['read', 'create', 'update'] as const) {
          if (!operations.has(operation)) missing.add(operation)
        }
      }
      if (missing.size === 0) continue
      diagnostics.push(
        backendDiagnostic(
          'supabase-storage-operation-dependency-required',
          'error',
          `$.storage.buckets.${bucket.id}.pathRules.${rule.id}.operations`,
          `Supabase Storage requires explicit ${[...missing].sort().join(', ')} permission intent for the selected update, delete, or upsert operations.`
        )
      )
    }
  }
}

function validatePolicyIntents(
  context: BackendProviderAdapterContext,
  diagnostics: BackendDiagnostic[]
): void {
  const external = new Set(
    context.application.dataModel.entities
      .filter((entry) => entry.management === 'external')
      .map((entry) => entry.id)
  )
  for (const entry of context.application.auth.rowAccess) {
    const path = `$.auth.rowAccess.${entry.id}`
    validateConditionalDeny(context, entry, path, diagnostics)
    if (
      entry.effect === 'allow' &&
      (entry.principal.kind === 'anonymous' || entry.principal.kind === 'authenticated')
    ) {
      diagnostics.push(
        backendDiagnostic(
          'supabase-broad-row-policy-blocked',
          context.mode === 'production' ? 'error' : 'warning',
          `${path}.principal`,
          'Broad anonymous or authenticated row access is not emitted as SQL and cannot enter a production emission.'
        )
      )
    }
    if (entry.effect === 'allow' && entry.operations.includes('update')) {
      if (!entry.operations.includes('select')) {
        diagnostics.push(
          backendDiagnostic(
            'supabase-update-select-policy-required',
            'error',
            `${path}.operations`,
            'Supabase UPDATE policy intent must also include SELECT and emits both USING and WITH CHECK.'
          )
        )
      }
    }
    if (entry.effect === 'allow' && entry.operations.includes('delete')) {
      if (!entry.operations.includes('select')) {
        diagnostics.push(
          backendDiagnostic(
            'supabase-delete-select-policy-required',
            'error',
            `${path}.operations`,
            'Supabase DELETE policy intent must also include SELECT for filtered user-scoped mutations.'
          )
        )
      }
    }
    if (entry.principal.kind === 'tenant-member') {
      const tenantId = entry.principal.tenantId
      const tenant = context.application.auth.tenants.find((candidate) => candidate.id === tenantId)
      if (
        !tenant?.membershipEntityId ||
        !tenant.membershipIdentityFieldId ||
        !tenant.membershipTenantFieldId
      ) {
        diagnostics.push(
          backendDiagnostic(
            'supabase-tenant-membership-incomplete',
            'error',
            `${path}.principal`,
            'Tenant-member policy intent requires an explicit membership entity and identity/tenant fields.'
          )
        )
      }
    }
    if (external.has(entry.entityId)) {
      diagnostics.push(
        backendDiagnostic(
          'supabase-external-rls-live-review-required',
          'warning',
          path,
          'External tables are never altered; their live RLS policies remain a release prerequisite.'
        )
      )
    }
  }
}

function validateConditionalDeny(
  context: BackendProviderAdapterContext,
  entry: AuthRowAccessIntentIR,
  path: string,
  diagnostics: BackendDiagnostic[]
): void {
  if (
    entry.effect !== 'deny' ||
    entry.principal.kind === 'anonymous' ||
    entry.principal.kind === 'authenticated'
  ) {
    return
  }
  diagnostics.push(
    backendDiagnostic(
      'supabase-conditional-deny-unsupported',
      context.mode === 'production' ? 'error' : 'warning',
      `${path}.principal`,
      'Conditional deny intent requires a reviewed restrictive-policy translation and cannot enter a production emission.'
    )
  )
}

function addReviewDiagnostics(
  context: BackendProviderAdapterContext,
  diagnostics: BackendDiagnostic[]
): void {
  const secretNames = new Set(context.application.secrets.map((entry) => entry.name))
  const data = hasRequirement(context, 'data.read') || hasRequirement(context, 'data.write')
  if (data && (!secretNames.has('BACKEND_PUBLIC_URL') || !secretNames.has('BACKEND_PUBLIC_KEY'))) {
    diagnostics.push(
      backendDiagnostic(
        'supabase-public-environment-review-required',
        'warning',
        '$.secrets',
        'Supabase client data access normally requires explicit BACKEND_PUBLIC_URL and BACKEND_PUBLIC_KEY environment references.'
      )
    )
  }
  if (hasRequirement(context, 'storage.objects')) {
    if (!context.application.storage?.buckets.length) {
      diagnostics.push(
        backendDiagnostic(
          'supabase-storage-policy-review-required',
          'warning',
          '$.capabilities.storage.objects',
          'Storage capability has no first-class bucket/path policy; release requires explicit SELECT, INSERT, and UPDATE checks for upsert.'
        )
      )
    }
    for (const bucket of context.application.storage?.buckets ?? []) {
      if (bucket.access !== 'public-read') continue
      diagnostics.push(
        backendDiagnostic(
          'supabase-public-storage-production-review-required',
          context.mode === 'production' ? 'error' : 'warning',
          `$.storage.buckets.${bucket.id}.access`,
          'Public-read buckets require an explicit production review and are not emitted in production mode.'
        )
      )
    }
  }
  if (hasRequirement(context, 'server.http')) {
    diagnostics.push(
      backendDiagnostic(
        'supabase-outbound-http-review-required',
        'warning',
        '$.capabilities.server.http',
        'Outbound HTTP remains declarative until a reviewed host runtime enforces URL and response bounds.'
      )
    )
  }
  if (
    hasRequirement(context, 'migrations.schema') &&
    context.application.dataModel.entities.every((entry) => entry.management === 'external')
  ) {
    diagnostics.push(
      backendDiagnostic(
        'supabase-managed-schema-empty',
        'warning',
        '$.dataModel.entities',
        'No managed entity is eligible for a migration proposal; external schema remains inspect-only.'
      )
    )
  }
}

export function validateSupabaseBackendProvider(
  context: BackendProviderAdapterContext
): readonly BackendDiagnostic[] {
  const diagnostics: BackendDiagnostic[] = []
  appendAll(diagnostics, unsupportedSupabaseTenantSemantics(context.application))
  if (context.application.commerce)
    diagnostics.push(
      backendDiagnostic(
        'supabase-commerce-runtime-unsupported',
        'error',
        '$.application.commerce',
        'Commerce transactions and payment lifecycles require the trusted NestJS commerce runtime; this Supabase provider does not implement them.'
      )
    )
  validateCapabilities(context, diagnostics)
  validateAuthFieldTypes(context, diagnostics)
  validateTenantMembershipReadAuthority(context, diagnostics)
  validateStorageOperationDependencies(context, diagnostics)
  validatePolicyIntents(context, diagnostics)
  validateWorkflowPolicyCoverage(context, diagnostics)
  validateSecretBoundary(context, diagnostics)
  addReviewDiagnostics(context, diagnostics)
  return diagnostics
}
