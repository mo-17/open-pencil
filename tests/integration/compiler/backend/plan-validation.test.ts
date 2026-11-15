import { describe, expect, test } from 'bun:test'

import {
  createBackendProviderPlan,
  createBackendProviderRegistry,
  type BackendProviderBundle
} from '@open-pencil/compiler'

import { createFakeBackendProviderBundle, fakeBackendApplication, fakeSelection } from '#tests/helpers/compiler/backend/helpers'

describe('Compiler Backend Provider plan validation', () => {
  test('rejects secret-like adapter plans without echo and preserves opaque digests', () => {
    const secretCanary = ['sk', 'live', '0123456789abcdefghijklmnopqrstuvwxyz'].join('_')
    const unsafePlans = [
      { nested: { value: secretCanary } },
      { nested: { [secretCanary]: 'value' } }
    ]
    for (const unsafePlan of unsafePlans) {
      const base = createFakeBackendProviderBundle()
      if (!base.data) throw new Error('Fake Provider data adapter is required')
      const bundle: BackendProviderBundle = {
        ...base,
        data: { ...base.data, plan: () => unsafePlan as never }
      }
      const registry = createBackendProviderRegistry([bundle])
      const result = createBackendProviderPlan(registry, {
        selection: fakeSelection(bundle),
        application: fakeBackendApplication(),
        target: 'react',
        mode: 'production'
      })
      expect(result).toMatchObject({
        ok: false,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: 'backend-provider-plan-secret-material-forbidden'
          })
        ])
      })
      expect(JSON.stringify(result)).not.toContain(secretCanary)
    }

    const safeBase = createFakeBackendProviderBundle()
    if (!safeBase.data) throw new Error('Fake Provider data adapter is required')
    const safeBundle: BackendProviderBundle = {
      ...safeBase,
      data: {
        ...safeBase.data,
        plan: () => ({
          digest: 'pW9GMbKQAwZGLKfTqjPTyuzT9HCoHMNTx_ezQJTDfYQ',
          operationId: '123e4567-e89b-42d3-a456-426614174000'
        })
      }
    }
    const safeRegistry = createBackendProviderRegistry([safeBundle])
    expect(
      createBackendProviderPlan(safeRegistry, {
        selection: fakeSelection(safeBundle),
        application: fakeBackendApplication(),
        target: 'react',
        mode: 'production'
      }).ok
    ).toBe(true)
  })

  test('replaces secret-bearing Provider diagnostics with a generic invalid diagnostic', () => {
    const secretCanary = ['sk', 'live', '0123456789abcdefghijklmnopqrstuvwxyz'].join('_')
    const base = createFakeBackendProviderBundle()
    const bundle: BackendProviderBundle = {
      ...base,
      validate: () => [
        {
          code: 'provider-review-warning',
          severity: 'warning',
          path: `$.provider.${secretCanary}`,
          message: 'Provider review is required.'
        },
        {
          code: 'provider-review-warning',
          severity: 'warning',
          path: '$.provider',
          message: `Provider returned ${secretCanary}.`
        }
      ]
    }
    const registry = createBackendProviderRegistry([bundle])
    const result = createBackendProviderPlan(registry, {
      selection: fakeSelection(bundle),
      application: fakeBackendApplication(),
      target: 'react',
      mode: 'production'
    })
    expect(result).toMatchObject({
      ok: false,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'backend-provider-diagnostic-invalid'
        })
      ])
    })
    expect(JSON.stringify(result)).not.toContain(secretCanary)
  })

  test('rejects non-data canonical arrays without invoking accessors', () => {
    let getterCalls = 0
    const arrays = [
      () => {
        const value: unknown[] = []
        value.length = 1
        return value
      },
      () => {
        const value = [1]
        Object.defineProperty(value, 'metadata', {
          enumerable: true,
          value: 'untrusted'
        })
        return value
      },
      () => {
        const value = [1]
        Object.defineProperty(value, '0', {
          enumerable: true,
          get() {
            getterCalls += 1
            return 1
          }
        })
        return value
      },
      () => {
        const value = [1]
        Object.setPrototypeOf(value, Object.create(Array.prototype))
        return value
      }
    ]

    for (const createArray of arrays) {
      const base = createFakeBackendProviderBundle()
      if (!base.data) throw new Error('Fake Provider data adapter is required')
      const bundle: BackendProviderBundle = {
        ...base,
        data: {
          ...base.data,
          plan() {
            return { values: createArray() } as never
          }
        }
      }
      const registry = createBackendProviderRegistry([bundle])
      expect(
        createBackendProviderPlan(registry, {
          selection: fakeSelection(bundle),
          application: fakeBackendApplication(),
          target: 'react',
          mode: 'production'
        })
      ).toMatchObject({
        ok: false,
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: 'backend-provider-plan-failed' })
        ])
      })
    }
    expect(getterCalls).toBe(0)
  })
})
