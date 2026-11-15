import { describe, expect, test } from 'bun:test'

import {
  parseAuthPolicyIR,
  parseBackendWorkflowIR
} from '#lowcode/backend/auth-workflow-validation'
import type { BackendValidationContext } from '#lowcode/backend/validation-helpers'

import { parseBackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'

import { backendApplicationFixture, backendModelFixture, stripeSecretCanary } from '../fixture'
import { applicationWithWorkflowStep } from './fixture'

describe('Backend Core validation of plain data', () => {
  test('rejects non-plain array shapes without invoking item accessors', () => {
    let getterCalls = 0
    const cases: readonly [() => unknown[], string][] = [
      [
        () => {
          const value = [...backendApplicationFixture().capabilities]
          Object.defineProperty(value, '0', {
            enumerable: true,
            get() {
              getterCalls += 1
              return backendApplicationFixture().capabilities[0]
            }
          })
          return value
        },
        'backend-accessor'
      ],
      [
        () => {
          const value: unknown[] = []
          value.length = 1
          return value
        },
        'backend-sparse-array'
      ],
      [
        () => {
          const value = [...backendApplicationFixture().capabilities]
          Object.defineProperty(value, 'metadata', {
            enumerable: true,
            value: 'untrusted'
          })
          return value
        },
        'backend-array-property'
      ],
      [
        () => {
          const value = [...backendApplicationFixture().capabilities]
          Object.defineProperty(value, Symbol('metadata'), {
            enumerable: true,
            value: 'untrusted'
          })
          return value
        },
        'backend-array-property'
      ],
      [
        () => {
          const value = [...backendApplicationFixture().capabilities]
          Object.defineProperty(value, '0', {
            enumerable: false,
            value: value[0]
          })
          return value
        },
        'backend-array-property'
      ],
      [
        () => {
          const value = [...backendApplicationFixture().capabilities]
          Object.setPrototypeOf(value, Object.create(Array.prototype))
          return value
        },
        'backend-invalid-array'
      ]
    ]

    for (const [createCapabilities, code] of cases) {
      const input: unknown = {
        ...backendApplicationFixture(),
        capabilities: createCapabilities()
      }
      const result = parseBackendApplicationSpecV1(input)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.diagnostics.map((entry) => entry.code)).toContain(code)
    }
    expect(getterCalls).toBe(0)
  })

  test('rejects symbol and non-enumerable object properties without invoking accessors', () => {
    const symbolInput = backendApplicationFixture()
    Object.defineProperty(symbolInput, Symbol('metadata'), {
      enumerable: true,
      value: 'untrusted'
    })
    const symbolResult = parseBackendApplicationSpecV1(symbolInput)
    expect(symbolResult.ok).toBe(false)
    if (!symbolResult.ok) {
      expect(symbolResult.diagnostics.map((entry) => entry.code)).toContain(
        'backend-object-property'
      )
    }

    const hiddenCanary = stripeSecretCanary('hiddenkeycanary0123456789')
    const hiddenInput = backendApplicationFixture()
    Object.defineProperty(hiddenInput, hiddenCanary, {
      enumerable: false,
      value: 'untrusted'
    })
    const hiddenResult = parseBackendApplicationSpecV1(hiddenInput)
    expect(hiddenResult.ok).toBe(false)
    if (!hiddenResult.ok) {
      expect(hiddenResult.diagnostics.map((entry) => entry.code)).toContain(
        'backend-object-property'
      )
      expect(hiddenResult.diagnostics.map((entry) => entry.path)).toContain('$')
      expect(JSON.stringify(hiddenResult)).not.toContain(hiddenCanary)
    }

    let getterCalls = 0
    const accessorCanary = stripeSecretCanary('accessorkeycanary0123456789')
    const accessorInput = backendApplicationFixture()
    Object.defineProperty(accessorInput, accessorCanary, {
      enumerable: true,
      get() {
        getterCalls += 1
        return 'untrusted'
      }
    })
    const accessorResult = parseBackendApplicationSpecV1(accessorInput)
    expect(accessorResult.ok).toBe(false)
    if (!accessorResult.ok) {
      expect(accessorResult.diagnostics.map((entry) => entry.code)).toContain('backend-accessor')
      expect(accessorResult.diagnostics.map((entry) => entry.path)).toContain('$')
      expect(JSON.stringify(accessorResult)).not.toContain(accessorCanary)
    }
    expect(getterCalls).toBe(0)
  })

  test('does not invoke accessors while selecting principal, step, or value-source variants', () => {
    let getterCalls = 0

    const auth = structuredClone(backendApplicationFixture().auth)
    const discriminatedCanary = stripeSecretCanary('discriminatedkeycanary0123456789')
    Object.defineProperty(auth.rowAccess[0].principal, discriminatedCanary, {
      enumerable: true,
      get() {
        getterCalls += 1
        return 'reader'
      }
    })
    const authContext: BackendValidationContext = { diagnostics: [] }
    expect(parseAuthPolicyIR(auth, '$.auth', backendModelFixture(), authContext)).toBeUndefined()
    expect(authContext.diagnostics.map((entry) => entry.code)).toContain('backend-accessor')
    expect(JSON.stringify(authContext.diagnostics)).not.toContain(discriminatedCanary)

    const dataKeyCanary = stripeSecretCanary('discriminateddatakeycanary0123456789')
    const dataKeyAuth = structuredClone(backendApplicationFixture().auth)
    Reflect.set(dataKeyAuth.rowAccess[0].principal, dataKeyCanary, 'untrusted')
    const dataKeyContext: BackendValidationContext = { diagnostics: [] }
    expect(
      parseAuthPolicyIR(dataKeyAuth, '$.auth', backendModelFixture(), dataKeyContext)
    ).toBeUndefined()
    expect(dataKeyContext.diagnostics).toContainEqual({
      code: 'backend-unknown-field',
      severity: 'error',
      path: '$.auth.rowAccess[0].principal',
      message: 'Unknown field is not allowed.'
    })
    expect(JSON.stringify(dataKeyContext.diagnostics)).not.toContain(dataKeyCanary)

    const step = {
      id: 'read',
      kind: 'data.read',
      entityId: 'notes',
      resultName: 'notes'
    }
    Object.defineProperty(step, 'method', {
      enumerable: true,
      get() {
        getterCalls += 1
        return 'GET'
      }
    })
    const stepInput = applicationWithWorkflowStep(step)
    const stepContext: BackendValidationContext = { diagnostics: [] }
    expect(
      parseBackendWorkflowIR(stepInput.workflows, '$.workflows', stepInput.dataModel, stepContext)
    ).toBeUndefined()
    expect(stepContext.diagnostics.map((entry) => entry.code)).toContain('backend-accessor')

    const url = { kind: 'expression', expression: 'endpoint' }
    Object.defineProperty(url, 'name', {
      enumerable: true,
      get() {
        getterCalls += 1
        return 'API_URL'
      }
    })
    const valueSourceInput = applicationWithWorkflowStep({
      id: 'request',
      kind: 'http.request',
      method: 'GET',
      url
    })
    const valueSourceContext: BackendValidationContext = { diagnostics: [] }
    expect(
      parseBackendWorkflowIR(
        valueSourceInput.workflows,
        '$.workflows',
        valueSourceInput.dataModel,
        valueSourceContext
      )
    ).toBeUndefined()
    expect(valueSourceContext.diagnostics.map((entry) => entry.code)).toContain('backend-accessor')
    expect(getterCalls).toBe(0)
  })
})
