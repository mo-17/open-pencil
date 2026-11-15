import { isValid, decode } from 'js-base64'
import * as v from 'valibot'

import type {
  BackendDiagnostic,
  BackendValueSource,
  BackendWorkflowStepIR
} from '@open-pencil/lowcode/backend'

import type { BackendProviderAdapterContext } from '../contracts'
import { backendDiagnostic } from '../diagnostics'
import { visitSupabaseWorkflowSteps } from './policy/helpers'

const jwtClaimsSchema = v.looseObject({ role: v.optional(v.unknown()) })

const JWT_CANDIDATE = /[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gu

function serviceRoleJWT(value: string): boolean {
  const parts = value.split('.')
  if (parts.length !== 3) return false
  try {
    const payload = parts[1].replaceAll('-', '+').replaceAll('_', '/')
    if (!isValid(payload)) return false
    const decoded = decode(payload)
    const parsed = v.parse(v.pipe(v.string(), v.parseJson(), jwtClaimsSchema), decoded)
    return parsed.role === 'service_role'
  } catch {
    return false
  }
}

function containsPrivilegedMaterial(value: string): boolean {
  const upper = value.toUpperCase()
  const compact = upper.replaceAll(/[^A-Z0-9]/gu, '')
  if (
    upper.includes('SB_SECRET_') ||
    compact.includes('SERVICEROLE') ||
    compact.includes('SUPABASESECRET') ||
    compact.includes('SUPABASEADMIN') ||
    compact.includes('ADMINKEY') ||
    compact.includes('ROOTKEY')
  ) {
    return true
  }
  return [...value.matchAll(JWT_CANDIDATE)].some((match) => serviceRoleJWT(match[0]))
}

function isSensitiveHttpHeaderName(value: string): boolean {
  const compact = value.toLowerCase().replaceAll(/[^a-z0-9]/gu, '')
  return (
    ['authorization', 'proxyauthorization', 'cookie', 'setcookie', 'apikey', 'xapikey'].includes(
      compact
    ) || /(credential|password|privatekey|secret|token)/u.test(compact)
  )
}

function stepValueSources(step: BackendWorkflowStepIR): readonly BackendValueSource[] {
  if (step.kind === 'data.read') return (step.filters ?? []).map((entry) => entry.value)
  if (step.kind === 'data.mutate') {
    return [
      ...(step.values?.map((entry) => entry.value) ?? []),
      ...(step.filters?.map((entry) => entry.value) ?? [])
    ]
  }
  if (step.kind === 'http.request') {
    return [
      step.url,
      ...(step.body ? [step.body] : []),
      ...(step.headers ?? []).map((entry) => entry.value)
    ]
  }
  return []
}

function privilegedDiagnostic(path: string, kind: 'credential' | 'literal'): BackendDiagnostic {
  return backendDiagnostic(
    kind === 'credential'
      ? 'supabase-privileged-credential-forbidden'
      : 'supabase-privileged-literal-forbidden',
    'error',
    path,
    kind === 'credential'
      ? 'Supabase service-role, secret, admin, and root credentials cannot enter compiler plans or generated artifacts.'
      : 'Privileged Supabase credential material cannot be embedded in generated artifacts.'
  )
}

function validateWorkflowSecretBoundary(
  context: BackendProviderAdapterContext,
  diagnostics: BackendDiagnostic[]
): void {
  const declaredEnvironment = new Map(
    context.application.secrets
      .filter((entry) => entry.kind === 'environment')
      .map((entry) => [entry.name, entry] as const)
  )
  for (const workflow of context.application.workflows.workflows) {
    visitSupabaseWorkflowSteps(workflow.steps, (step) => {
      const path = `$.workflows.${workflow.id}.${step.id}`
      if (step.kind === 'http.request') {
        for (const header of step.headers ?? []) {
          if (isSensitiveHttpHeaderName(header.name) && header.value.kind !== 'environment') {
            diagnostics.push(
              backendDiagnostic(
                'supabase-workflow-sensitive-header-reference-required',
                'error',
                path,
                'Sensitive HTTP request headers must reference a declared server environment requirement.'
              )
            )
          }
        }
      }
      for (const source of stepValueSources(step)) {
        if (source.kind === 'environment') {
          const declared = declaredEnvironment.get(source.name)
          if (!declared) {
            diagnostics.push(
              backendDiagnostic(
                'supabase-workflow-environment-undeclared',
                'error',
                path,
                'Supabase workflow environment references must be declared as explicit secret requirements.'
              )
            )
          } else {
            if (declared.exposure !== 'server') {
              diagnostics.push(
                backendDiagnostic(
                  'supabase-workflow-server-environment-required',
                  'error',
                  path,
                  'Supabase Edge workflow environment references must use server exposure so the release host can verify them.'
                )
              )
            }
            if (!declared.required) {
              diagnostics.push(
                backendDiagnostic(
                  'supabase-workflow-required-environment-required',
                  'error',
                  path,
                  'Supabase Edge workflow environment references must be required because the generated runtime has no optional fallback.'
                )
              )
            }
          }
          if (containsPrivilegedMaterial(source.name)) {
            diagnostics.push(privilegedDiagnostic(path, 'credential'))
          }
        } else if (containsPrivilegedMaterial(source.expression)) {
          diagnostics.push(privilegedDiagnostic(path, 'literal'))
        }
      }
      let expression: string | undefined
      if (step.kind === 'branch') expression = step.condition
      else if (step.kind === 'respond') expression = step.value
      if (expression && containsPrivilegedMaterial(expression)) {
        diagnostics.push(privilegedDiagnostic(path, 'literal'))
      }
    })
  }
}

export function validateSecretBoundary(
  context: BackendProviderAdapterContext,
  diagnostics: BackendDiagnostic[]
): void {
  for (const [index, entry] of context.application.secrets.entries()) {
    const authority =
      entry.kind === 'credential' ? `${entry.name}_${entry.credentialRef}` : entry.name
    if (containsPrivilegedMaterial(authority)) {
      diagnostics.push(privilegedDiagnostic(`$.secrets[${index}]`, 'credential'))
    }
  }
  for (const [entityIndex, entity] of context.application.dataModel.entities.entries()) {
    for (const [fieldIndex, field] of entity.fields.entries()) {
      const literal = field.default?.kind === 'literal' ? field.default.value : undefined
      if (typeof literal === 'string' && containsPrivilegedMaterial(literal)) {
        diagnostics.push(
          privilegedDiagnostic(
            `$.dataModel.entities[${entityIndex}].fields[${fieldIndex}].default`,
            'literal'
          )
        )
      }
    }
  }
  validateWorkflowSecretBoundary(context, diagnostics)
}
