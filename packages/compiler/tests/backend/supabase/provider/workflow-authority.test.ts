import { describe, expect, test } from 'bun:test'

import {
  SUPABASE_ARTIFACT_PATHS,
  createBackendProviderPlan,
  createBuiltinBackendProviderRegistry,
  evaluateSupabaseRowAccess
} from '@open-pencil/compiler/backend'

import { supabaseApplication, selection, emitApplication, fileText } from './fixture'

describe('Supabase Backend Provider workflow policy', () => {
  test('requires Edge workflow environment references to be required server secrets', () => {
    const registry = createBuiltinBackendProviderRegistry()
    const clientEnvironment = supabaseApplication()
    clientEnvironment.workflows.workflows[0].steps.unshift({
      id: 'client-env-http',
      kind: 'http.request',
      method: 'GET',
      url: { kind: 'environment', name: 'BACKEND_PUBLIC_URL' }
    })
    const clientResult = createBackendProviderPlan(registry, {
      selection: selection(),
      application: clientEnvironment,
      target: 'react',
      mode: 'production'
    })
    expect(clientResult.ok).toBe(false)
    if (!clientResult.ok) {
      expect(clientResult.diagnostics.map((entry) => entry.code)).toContain(
        'supabase-workflow-server-environment-required'
      )
    }

    const optionalEnvironment = supabaseApplication()
    optionalEnvironment.secrets.push({
      kind: 'environment',
      name: 'OPTIONAL_WEBHOOK_URL',
      exposure: 'server',
      required: false
    })
    optionalEnvironment.workflows.workflows[0].steps.unshift({
      id: 'optional-env-http',
      kind: 'http.request',
      method: 'GET',
      url: { kind: 'environment', name: 'OPTIONAL_WEBHOOK_URL' }
    })
    const optionalResult = createBackendProviderPlan(registry, {
      selection: selection(),
      application: optionalEnvironment,
      target: 'react',
      mode: 'production'
    })
    expect(optionalResult.ok).toBe(false)
    if (!optionalResult.ok) {
      expect(optionalResult.diagnostics.map((entry) => entry.code)).toContain(
        'supabase-workflow-required-environment-required'
      )
    }
  })

  test('blocks broad authenticated intent before production emission', () => {
    const application = supabaseApplication()
    application.auth.rowAccess.push({
      id: 'unsafe-authenticated-read',
      entityId: 'notes',
      effect: 'allow',
      operations: ['select'],
      principal: { kind: 'authenticated' }
    })
    const plan = createBackendProviderPlan(createBuiltinBackendProviderRegistry(), {
      selection: selection(),
      application,
      target: 'react',
      mode: 'production'
    })
    expect(plan.ok).toBe(false)
    if (!plan.ok) {
      expect(plan.diagnostics).toContainEqual(
        expect.objectContaining({ code: 'supabase-broad-row-policy-blocked', severity: 'error' })
      )
    }
  })

  test('does not count a blocked broad policy as executable workflow coverage', () => {
    const application = supabaseApplication()
    application.auth.rowAccess = [
      {
        id: 'broad-authenticated-read',
        entityId: 'notes',
        effect: 'allow',
        operations: ['select'],
        principal: { kind: 'authenticated' }
      }
    ]
    application.workflows.workflows[0].steps = [
      { id: 'read', kind: 'data.read', entityId: 'notes', resultName: 'rows' },
      { id: 'respond', kind: 'respond', status: 204 }
    ]
    const result = createBackendProviderPlan(createBuiltinBackendProviderRegistry(), {
      selection: selection(),
      application,
      target: 'react',
      mode: 'production'
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.diagnostics.map((entry) => entry.code)).toEqual(
        expect.arrayContaining([
          'supabase-broad-row-policy-blocked',
          'supabase-workflow-policy-coverage-required'
        ])
      )
    }
  })

  test('uses app_metadata rather than mutable user_metadata for role authorization', () => {
    const application = supabaseApplication()
    application.capabilities.push({ capability: 'auth.roles', required: true })
    application.auth.roles.push({ id: 'role-editor', name: 'editor' })
    application.auth.rowAccess.push({
      id: 'editor-read',
      entityId: 'notes',
      effect: 'allow',
      operations: ['select'],
      principal: { kind: 'role', roleId: 'role-editor' }
    })
    const { emission } = emitApplication(application)
    const sql = fileText(emission.files, SUPABASE_ARTIFACT_PATHS.securityPolicy)
    expect(sql).toContain("auth.jwt()) -> 'app_metadata' -> 'roles'")
    expect(sql).toContain("? E'editor'")
    expect(sql).not.toContain("? 'role-editor'")
    expect(sql).not.toContain('user_metadata')
    expect(
      [['editor'], ['role-editor']].map((roleNames) =>
        evaluateSupabaseRowAccess(application, {
          entityId: 'notes',
          operation: 'select',
          actor: { authenticated: true, roleNames },
          row: {}
        })
      )
    ).toEqual([true, false])
  })
})
