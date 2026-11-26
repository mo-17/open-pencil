<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  BACKEND_LIMITS,
  type AuthAccessOperation,
  type AuthOwnershipIR,
  type AuthPrincipalIntent,
  type AuthRoleIR,
  type AuthRowAccessIntentIR,
  type AuthTenantIR,
  type BackendApplicationSpecV1,
  type DataFieldIR
} from '@open-pencil/lowcode/backend'
import { useLocale, useMessages } from '@open-pencil/vue/i18n'

import {
  BackendDraftOperationError,
  addBackendOwnership,
  addBackendRole,
  addBackendRowAccess,
  addBackendTenant,
  removeBackendOwnership,
  removeBackendRole,
  removeBackendRowAccess,
  removeBackendTenant,
  setBackendOwnershipEntity,
  setBackendOwnershipField,
  setBackendRowAccessEntity,
  setBackendTenantEntity,
  setBackendTenantField,
  setBackendTenantMembershipEntity,
  setBackendTenantMembershipField
} from '../draft'
import { backendPolicyNeedsAdvancedEditor } from '../draft/references'
import { nestJSUICopy } from './nestjs-ui-copy'

const { application, nestjs = false } = defineProps<{
  application: BackendApplicationSpecV1
  nestjs?: boolean
}>()
const panels = useMessages('panels')
const { locale } = useLocale()
const nestJSText = computed(() => nestJSUICopy(locale.value))
const operationError = ref('')
const operations = Object.freeze([
  'select',
  'insert',
  'update',
  'delete'
] as const satisfies readonly AuthAccessOperation[])
const entityOptions = computed(() =>
  application.dataModel.entities.filter(
    (entity) => entity.management === 'managed' && entity.fields.length > 0
  )
)
const ownershipCandidate = computed(() =>
  entityOptions.value
    .flatMap((entity) => entity.fields.map((field) => ({ entity, field })))
    .find(
      ({ entity, field }) =>
        !application.auth.ownership.some(
          (entry) => entry.entityId === entity.id && entry.identityFieldId === field.id
        )
    )
)
const tenantCandidate = computed(() =>
  entityOptions.value
    .flatMap((entity) => entity.fields.map((field) => ({ entity, field })))
    .find(
      ({ entity, field }) =>
        !application.auth.tenants.some(
          (entry) => entry.entityId === entity.id && entry.tenantFieldId === field.id
        )
    )
)

function fieldsForEntity(entityId: string): DataFieldIR[] {
  return application.dataModel.entities.find((entity) => entity.id === entityId)?.fields ?? []
}

function entityName(entityId: string): string {
  return application.dataModel.entities.find((entity) => entity.id === entityId)?.name ?? entityId
}

function run(operation: () => void): void {
  operationError.value = ''
  try {
    operation()
  } catch (cause) {
    operationError.value =
      cause instanceof BackendDraftOperationError
        ? cause.message
        : panels.value.lowcodeBackendOperationError
  }
}

function addOwnership(): void {
  const candidate = ownershipCandidate.value
  if (candidate) {
    run(() => addBackendOwnership(application, candidate.entity.id, candidate.field.id))
  }
}

function removeRole(role: AuthRoleIR): void {
  run(() => removeBackendRole(application, role.id))
}

function changeOwnershipEntity(rule: AuthOwnershipIR, entityId: string): void {
  run(() => setBackendOwnershipEntity(application, rule, entityId))
}

function changeOwnershipField(rule: AuthOwnershipIR, fieldId: string): void {
  run(() => setBackendOwnershipField(application, rule, fieldId))
}

function removeOwnership(rule: AuthOwnershipIR): void {
  run(() => removeBackendOwnership(application, rule.id))
}

function addTenant(): void {
  const candidate = tenantCandidate.value
  if (candidate) {
    run(() => addBackendTenant(application, candidate.entity.id, candidate.field.id))
  }
}

function membershipFields(rule: AuthTenantIR): DataFieldIR[] {
  return rule.membershipEntityId ? fieldsForEntity(rule.membershipEntityId) : []
}

function changeTenantEntity(rule: AuthTenantIR, entityId: string): void {
  run(() => setBackendTenantEntity(application, rule, entityId))
}

function changeTenantField(rule: AuthTenantIR, fieldId: string): void {
  run(() => setBackendTenantField(application, rule, fieldId))
}

function changeMembershipEntity(rule: AuthTenantIR, entityId: string): void {
  run(() => setBackendTenantMembershipEntity(application, rule, entityId || undefined))
}

function changeMembershipField(
  rule: AuthTenantIR,
  fieldKind: 'identity' | 'tenant',
  fieldId: string
): void {
  run(() => setBackendTenantMembershipField(application, rule, fieldKind, fieldId))
}

function removeTenant(rule: AuthTenantIR): void {
  run(() => removeBackendTenant(application, rule.id))
}

function addRowAccess(): void {
  const entity = entityOptions.value[0]
  if (entity) {
    const intent = addBackendRowAccess(application, entity.id)
    if (nestjs) setPrincipalKind(intent, 'owner')
  }
}

function compoundPolicy(intent: AuthRowAccessIntentIR): boolean {
  return backendPolicyNeedsAdvancedEditor(application, intent)
}

function policyDetails(intent: AuthRowAccessIntentIR): string[] {
  const details = (intent.conditions ?? []).map(
    (condition) => `${condition.fieldId} = ${JSON.stringify(condition.value)}`
  )
  const principal = intent.principal
  if (principal.kind === 'related-member') {
    details.unshift(
      `${entityName(intent.entityId)}.${principal.entityFieldId} → ${entityName(principal.membershipEntityId)}.${principal.membershipFieldId}`,
      `${principal.identityFieldId} = ${nestJSText.value.verifiedIdentity}`
    )
    for (const condition of principal.conditions ?? []) {
      details.push(
        `${entityName(principal.membershipEntityId)}.${condition.fieldId} = ${JSON.stringify(condition.value)}`
      )
    }
    if (principal.roleId) details.push(`${nestJSText.value.roleId}: ${principal.roleId}`)
  }
  return details
}

function setPrincipalKind(intent: AuthRowAccessIntentIR, kind: AuthPrincipalIntent['kind']): void {
  if (compoundPolicy(intent) || kind === 'related-member') return
  if (nestjs && kind === 'anonymous') {
    intent.effect = 'allow'
    intent.operations = ['select']
  }
  if (kind === 'owner') {
    const rule = application.auth.ownership.find((entry) => entry.entityId === intent.entityId)
    intent.principal = rule ? { kind, ownershipId: rule.id } : { kind: 'authenticated' }
  } else if (kind === 'tenant-member') {
    const rule = application.auth.tenants.find((entry) => entry.entityId === intent.entityId)
    const roleId =
      intent.principal.kind === 'role' || intent.principal.kind === 'tenant-member'
        ? intent.principal.roleId
        : undefined
    intent.principal = rule
      ? { kind, tenantId: rule.id, ...(roleId ? { roleId } : {}) }
      : { kind: 'authenticated' }
  } else if (kind === 'role') {
    const role = application.auth.roles[0]
    intent.principal = role ? { kind, roleId: role.id } : { kind: 'authenticated' }
  } else intent.principal = { kind }
}

function principalReference(intent: AuthRowAccessIntentIR): string {
  if (intent.principal.kind === 'owner') return intent.principal.ownershipId
  if (intent.principal.kind === 'tenant-member') return intent.principal.tenantId
  if (intent.principal.kind === 'role') return intent.principal.roleId
  return ''
}

function setPrincipalReference(intent: AuthRowAccessIntentIR, value: string): void {
  if (compoundPolicy(intent)) return
  if (intent.principal.kind === 'owner') intent.principal = { kind: 'owner', ownershipId: value }
  if (intent.principal.kind === 'tenant-member') {
    intent.principal = { ...intent.principal, tenantId: value }
  }
  if (intent.principal.kind === 'role') intent.principal = { kind: 'role', roleId: value }
}

function setTenantRole(intent: AuthRowAccessIntentIR, roleId: string): void {
  if (compoundPolicy(intent) || intent.principal.kind !== 'tenant-member') return
  const { tenantId } = intent.principal
  intent.principal = { kind: 'tenant-member', tenantId, ...(roleId ? { roleId } : {}) }
}

function principalReferences(
  intent: AuthRowAccessIntentIR
): readonly { id: string; label: string }[] {
  if (intent.principal.kind === 'owner') {
    return application.auth.ownership
      .filter((entry) => entry.entityId === intent.entityId)
      .map((entry) => ({ id: entry.id, label: entityName(entry.entityId) }))
  }
  if (intent.principal.kind === 'tenant-member') {
    return application.auth.tenants
      .filter((entry) => entry.entityId === intent.entityId)
      .map((entry) => ({ id: entry.id, label: entityName(entry.entityId) }))
  }
  if (intent.principal.kind === 'role') {
    return application.auth.roles.map((entry) => ({ id: entry.id, label: entry.name }))
  }
  return []
}

function setOperation(
  intent: AuthRowAccessIntentIR,
  operation: AuthAccessOperation,
  enabled: boolean
): void {
  if (compoundPolicy(intent)) return
  const selected = new Set(intent.operations)
  if (enabled) {
    selected.add(operation)
    if (operation === 'update') selected.add('select')
  } else selected.delete(operation)
  intent.operations = operations.filter((candidate) => selected.has(candidate))
}

function operationLocked(intent: AuthRowAccessIntentIR, operation: AuthAccessOperation): boolean {
  if (compoundPolicy(intent) || (nestjs && intent.principal.kind === 'anonymous')) return true
  if (!intent.operations.includes(operation)) return false
  if (intent.operations.length === 1) return true
  return operation === 'select' && intent.operations.includes('update')
}

function changeRowAccessEntity(intent: AuthRowAccessIntentIR, entityId: string): void {
  run(() => setBackendRowAccessEntity(application, intent, entityId))
}
</script>

<template>
  <div class="mt-2 flex flex-col gap-2" data-test-id="lowcode-backend-security">
    <p v-if="nestjs" class="text-[0.625rem] leading-relaxed text-muted">
      {{ nestJSText.accessHint }}
    </p>
    <div data-test-id="lowcode-backend-roles">
      <p v-if="nestjs" class="mb-2 text-[0.625rem] leading-relaxed text-muted">
        {{ nestJSText.roleHint }}
      </p>
      <div class="flex items-center justify-between">
        <span class="text-[0.625rem] text-muted">{{ panels.lowcodeBackendRoles }}</span>
        <button
          type="button"
          data-test-id="lowcode-backend-add-role"
          :disabled="application.auth.roles.length >= 128"
          class="rounded px-1 text-[0.625rem] text-muted hover:bg-hover"
          @click="run(() => addBackendRole(application))"
        >
          {{ panels.lowcodeBackendAddRole }}
        </button>
      </div>
      <p v-if="application.auth.roles.length === 0" class="mt-1 text-[0.5625rem] text-muted">
        {{ panels.lowcodeBackendNoRoles }}
      </p>
      <div
        v-for="role in application.auth.roles"
        :key="role.id"
        data-test-id="lowcode-backend-role"
        class="mt-1 flex flex-wrap items-center gap-1"
      >
        <input
          v-model="role.name"
          maxlength="63"
          :aria-label="panels.lowcodeBackendRoleName"
          data-test-id="lowcode-backend-role-name"
          class="min-w-0 flex-1 rounded border border-border bg-input px-1.5 py-1 font-mono text-[0.625rem] text-surface"
        />
        <button
          type="button"
          :aria-label="panels.lowcodeBackendRemoveRole"
          class="px-1 text-muted hover:text-error"
          @click="removeRole(role)"
        >
          ×
        </button>
        <p v-if="nestjs" class="w-full select-text break-all font-mono text-[0.5625rem] text-muted">
          {{ nestJSText.roleId }}: {{ role.id }}
        </p>
      </div>
    </div>
    <div v-if="!nestjs" class="border-t border-border pt-2">
      <div class="flex items-center justify-between">
        <span class="text-[0.625rem] text-muted">{{ panels.lowcodeBackendOwnership }}</span
        ><button
          type="button"
          :disabled="
            !ownershipCandidate || application.auth.ownership.length >= BACKEND_LIMITS.maxPolicies
          "
          class="rounded px-1 text-[0.625rem] text-muted hover:bg-hover disabled:opacity-50"
          @click="addOwnership"
        >
          {{ panels.lowcodeBackendAddOwnership }}
        </button>
      </div>
      <p v-if="application.auth.ownership.length === 0" class="mt-1 text-[0.5625rem] text-muted">
        {{ panels.lowcodeBackendNoOwnership }}
      </p>
      <div
        v-for="rule in application.auth.ownership"
        :key="rule.id"
        class="mt-1 grid grid-cols-[1fr_1fr_auto] gap-1"
      >
        <select
          :value="rule.entityId"
          :aria-label="panels.lowcodeBackendEntity"
          class="min-w-0 rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
          @change="changeOwnershipEntity(rule, ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="entity in entityOptions" :key="entity.id" :value="entity.id">
            {{ entity.name }}
          </option></select
        ><select
          :value="rule.identityFieldId"
          :aria-label="panels.lowcodeBackendIdentityField"
          class="min-w-0 rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
          @change="changeOwnershipField(rule, ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="field in fieldsForEntity(rule.entityId)" :key="field.id" :value="field.id">
            {{ field.name }}
          </option></select
        ><button
          type="button"
          :aria-label="panels.lowcodeBackendRemoveRule"
          class="px-1 text-muted hover:text-error"
          @click="removeOwnership(rule)"
        >
          ×
        </button>
      </div>
    </div>
    <div class="border-t border-border pt-2">
      <div class="flex items-center justify-between">
        <span class="text-[0.625rem] text-muted">{{ panels.lowcodeBackendTenant }}</span
        ><button
          type="button"
          :disabled="
            !tenantCandidate || application.auth.tenants.length >= BACKEND_LIMITS.maxPolicies
          "
          class="rounded px-1 text-[0.625rem] text-muted hover:bg-hover disabled:opacity-50"
          @click="addTenant"
        >
          {{ panels.lowcodeBackendAddTenant }}
        </button>
      </div>
      <p v-if="nestjs" class="mt-1 text-[0.5625rem] leading-relaxed text-muted">
        {{ nestJSText.tenantHint }}
      </p>
      <p v-if="application.auth.tenants.length === 0" class="mt-1 text-[0.5625rem] text-muted">
        {{ panels.lowcodeBackendNoTenant }}
      </p>
      <div
        v-for="rule in application.auth.tenants"
        :key="rule.id"
        data-test-id="lowcode-backend-tenant-rule"
        class="mt-1.5 rounded border border-border p-1.5"
      >
        <div class="grid grid-cols-[1fr_1fr_auto] gap-1">
          <select
            :value="rule.entityId"
            :aria-label="panels.lowcodeBackendEntity"
            data-test-id="lowcode-backend-tenant-entity"
            class="min-w-0 rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
            @change="changeTenantEntity(rule, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="entity in entityOptions" :key="entity.id" :value="entity.id">
              {{ entity.name }}
            </option></select
          ><select
            :value="rule.tenantFieldId"
            :aria-label="panels.lowcodeBackendTenantField"
            data-test-id="lowcode-backend-tenant-field"
            class="min-w-0 rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
            @change="changeTenantField(rule, ($event.target as HTMLSelectElement).value)"
          >
            <option
              v-for="field in fieldsForEntity(rule.entityId)"
              :key="field.id"
              :value="field.id"
            >
              {{ field.name }}
            </option></select
          ><button
            type="button"
            :aria-label="panels.lowcodeBackendRemoveRule"
            class="px-1 text-muted hover:text-error"
            @click="removeTenant(rule)"
          >
            ×
          </button>
        </div>
        <div class="mt-1.5 border-t border-border/70 pt-1.5">
          <label class="block text-[0.5625rem] text-muted">
            <span class="mb-0.5 block">{{ panels.lowcodeBackendMembershipEntity }}</span>
            <select
              :value="rule.membershipEntityId ?? ''"
              data-test-id="lowcode-backend-membership-entity"
              class="w-full rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
              @change="changeMembershipEntity(rule, ($event.target as HTMLSelectElement).value)"
            >
              <option value="">{{ panels.lowcodeBackendNoMembership }}</option>
              <option v-for="entity in entityOptions" :key="entity.id" :value="entity.id">
                {{ entity.name }}
              </option>
            </select>
          </label>
          <div v-if="rule.membershipEntityId" class="mt-1 grid grid-cols-2 gap-1">
            <label class="min-w-0 text-[0.5625rem] text-muted">
              <span class="mb-0.5 block">{{ panels.lowcodeBackendMembershipIdentityField }}</span>
              <select
                :value="rule.membershipIdentityFieldId"
                data-test-id="lowcode-backend-membership-identity-field"
                class="w-full rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
                @change="
                  changeMembershipField(
                    rule,
                    'identity',
                    ($event.target as HTMLSelectElement).value
                  )
                "
              >
                <option v-for="field in membershipFields(rule)" :key="field.id" :value="field.id">
                  {{ field.name }}
                </option>
              </select>
            </label>
            <label class="min-w-0 text-[0.5625rem] text-muted">
              <span class="mb-0.5 block">{{ panels.lowcodeBackendMembershipTenantField }}</span>
              <select
                :value="rule.membershipTenantFieldId"
                data-test-id="lowcode-backend-membership-tenant-field"
                class="w-full rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
                @change="
                  changeMembershipField(rule, 'tenant', ($event.target as HTMLSelectElement).value)
                "
              >
                <option v-for="field in membershipFields(rule)" :key="field.id" :value="field.id">
                  {{ field.name }}
                </option>
              </select>
            </label>
          </div>
          <p class="mt-1 text-[0.5625rem] leading-relaxed text-muted">
            {{ panels.lowcodeBackendMembershipHint }}
          </p>
        </div>
      </div>
      <p
        v-if="operationError"
        role="alert"
        data-test-id="lowcode-backend-security-operation-error"
        class="mt-1 rounded border border-error/40 bg-error/10 px-2 py-1 text-[0.5625rem] text-error"
      >
        {{ operationError }}
      </p>
    </div>
    <div class="border-t border-border pt-2">
      <div class="flex items-center justify-between">
        <span class="text-[0.625rem] text-muted">{{ panels.lowcodeBackendRls }}</span
        ><button
          type="button"
          :disabled="
            entityOptions.length === 0 ||
            application.auth.rowAccess.length >= BACKEND_LIMITS.maxPolicies
          "
          class="rounded px-1 text-[0.625rem] text-muted hover:bg-hover disabled:opacity-50"
          @click="addRowAccess"
        >
          {{ panels.lowcodeBackendAddRls }}
        </button>
      </div>
      <p v-if="application.auth.rowAccess.length === 0" class="mt-1 text-[0.5625rem] text-muted">
        {{ panels.lowcodeBackendNoRls }}
      </p>
      <div
        v-for="intent in application.auth.rowAccess"
        :key="intent.id"
        data-test-id="lowcode-backend-rls-intent"
        class="mt-1.5 rounded border border-border p-1.5"
      >
        <p v-if="compoundPolicy(intent)" class="mb-1 text-[0.625rem] leading-relaxed text-muted">
          {{ nestJSText.compoundPolicyHint }}
        </p>
        <ul v-if="policyDetails(intent).length" class="mb-1 break-words text-[0.625rem] text-muted">
          <li v-for="detail in policyDetails(intent)" :key="detail">{{ detail }}</li>
        </ul>
        <div class="grid grid-cols-3 gap-1">
          <select
            :disabled="compoundPolicy(intent)"
            :value="intent.entityId"
            :aria-label="panels.lowcodeBackendEntity"
            class="min-w-0 rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
            @change="changeRowAccessEntity(intent, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="entity in entityOptions" :key="entity.id" :value="entity.id">
              {{ entity.name }}
            </option></select
          ><select
            v-model="intent.effect"
            :disabled="compoundPolicy(intent)"
            :aria-label="panels.lowcodeBackendEffect"
            class="min-w-0 rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
          >
            <option value="allow">{{ panels.lowcodeBackendAllow }}</option>
            <option v-if="!nestjs || intent.effect === 'deny'" value="deny" :disabled="nestjs">
              {{ panels.lowcodeBackendDeny }}
            </option></select
          ><select
            :value="intent.principal.kind"
            :disabled="compoundPolicy(intent)"
            :aria-label="panels.lowcodeBackendPrincipal"
            class="min-w-0 rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
            @change="
              setPrincipalKind(
                intent,
                ($event.target as HTMLSelectElement).value as AuthPrincipalIntent['kind']
              )
            "
          >
            <option v-if="intent.principal.kind === 'related-member'" value="related-member">
              {{ nestJSText.relatedMember }}
            </option>
            <option value="anonymous">{{ panels.lowcodeBackendPrincipalAnonymous }}</option>
            <option
              v-if="!nestjs || intent.principal.kind === 'authenticated'"
              value="authenticated"
              :disabled="nestjs"
            >
              {{ panels.lowcodeBackendPrincipalAuthenticated }}
            </option>
            <option
              v-if="application.auth.ownership.some((rule) => rule.entityId === intent.entityId)"
              value="owner"
            >
              {{ panels.lowcodeBackendPrincipalOwner }}
            </option>
            <option
              v-if="application.auth.tenants.some((rule) => rule.entityId === intent.entityId)"
              value="tenant-member"
            >
              {{ panels.lowcodeBackendPrincipalTenant }}
            </option>
            <option v-if="application.auth.roles.length" value="role">
              {{ panels.lowcodeBackendPrincipalRole }}
            </option>
          </select>
        </div>
        <select
          v-if="principalReferences(intent).length"
          :value="principalReference(intent)"
          :disabled="compoundPolicy(intent)"
          :aria-label="nestJSText.accessReference"
          class="mt-1 w-full rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
          @change="setPrincipalReference(intent, ($event.target as HTMLSelectElement).value)"
        >
          <option
            v-for="reference in principalReferences(intent)"
            :key="reference.id"
            :value="reference.id"
          >
            {{ reference.label }}
          </option>
        </select>
        <label
          v-if="intent.principal.kind === 'tenant-member'"
          class="mt-1 block text-[0.5625rem] text-muted"
        >
          {{ nestJSText.tenantRole }}
          <select
            :value="intent.principal.roleId ?? ''"
            :disabled="compoundPolicy(intent)"
            :aria-label="nestJSText.tenantRole"
            class="mt-0.5 w-full rounded border border-border bg-input px-1 py-1 text-[0.625rem] text-surface"
            @change="setTenantRole(intent, ($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ nestJSText.membershipOnly }}</option>
            <option v-for="role in application.auth.roles" :key="role.id" :value="role.id">
              {{ role.id }}
            </option>
          </select>
        </label>
        <div class="mt-1 flex flex-wrap items-center gap-2 text-[0.5625rem] text-muted">
          <label v-for="operation in operations" :key="operation" class="flex items-center gap-1"
            ><input
              type="checkbox"
              :checked="intent.operations.includes(operation)"
              :disabled="operationLocked(intent, operation)"
              @change="setOperation(intent, operation, ($event.target as HTMLInputElement).checked)"
            />{{ operation }}</label
          ><button
            type="button"
            :aria-label="panels.lowcodeBackendRemoveRule"
            class="ms-auto text-muted hover:text-error"
            @click="run(() => removeBackendRowAccess(application, intent.id))"
          >
            ×
          </button>
        </div>
      </div>
    </div>
    <p v-if="operationError" role="alert" class="text-[0.625rem] text-error">
      {{ operationError }}
    </p>
  </div>
</template>
