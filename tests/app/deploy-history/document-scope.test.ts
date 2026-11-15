import { afterEach, describe, expect, test } from 'bun:test'

import { installLocalStorage, legacyFNV1a32 } from '#tests/helpers/deploy-history/fixture'

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window')
})

describe('lowcode deploy history document scope', () => {
  test('isolates deploy metadata by saved document scope', async () => {
    const storage = installLocalStorage()
    const {
      deployDocumentScope,
      readDeployHistory,
      readDeployTargetPresets,
      recordDeployHistory,
      saveDeployTargetPreset
    } = await import('@/app/lowcode/preview-pane/deploy/history')
    const first = deployDocumentScope('/projects/first.fig')
    const second = deployDocumentScope('/projects/second.fig')
    const remote = deployDocumentScope({
      kind: 'storage',
      providerId: 'cloud-drive',
      documentId: '/projects/first.fig'
    })

    expect(first).toBeTruthy()
    expect(second).toBeTruthy()
    expect(remote).toBeTruthy()
    expect(first).not.toBe(second)
    expect(remote).not.toBe(first)
    expect([...storage.keys()].join('\n')).not.toContain('/projects/')

    saveDeployTargetPreset(
      {
        environment: 'staging',
        provider: 'netlify',
        site: 'first-site',
        buildOptions: { uiKit: 'none', i18nEnabled: false, locales: [] }
      },
      first
    )
    saveDeployTargetPreset(
      {
        environment: 'staging',
        provider: 'vercel',
        site: 'second-project',
        buildOptions: { uiKit: 'shadcn', i18nEnabled: false, locales: [] }
      },
      second
    )
    recordDeployHistory(
      {
        provider: 'netlify',
        environment: 'staging',
        url: 'https://first.example',
        deployId: 'first-deploy',
        fileCount: 2
      },
      first
    )
    recordDeployHistory(
      {
        provider: 'cloudflare',
        environment: 'staging',
        url: 'https://remote.example',
        deployId: 'remote-deploy',
        fileCount: 3
      },
      remote
    )

    expect(readDeployTargetPresets(first).staging?.site).toBe('first-site')
    expect(readDeployTargetPresets(second).staging?.site).toBe('second-project')
    expect(readDeployHistory(first).map((entry) => entry.deployId)).toEqual(['first-deploy'])
    expect(readDeployHistory(second)).toEqual([])
    expect(readDeployHistory(remote).map((entry) => entry.deployId)).toEqual(['remote-deploy'])
    expect([...storage.keys()].join('\n')).not.toContain('/projects/')
  })

  test('uses SHA-256 scopes to separate paths that collided under legacy FNV-1a', async () => {
    installLocalStorage()
    const { deployDocumentScope } = await import('@/app/lowcode/preview-pane/deploy/history')
    const firstPath = '/legacy/3pwu.fig'
    const secondPath = '/legacy/a5fa.fig'

    expect(legacyFNV1a32(`path\0${firstPath}`)).toBe(legacyFNV1a32(`path\0${secondPath}`))
    expect(deployDocumentScope(firstPath)).toMatch(/^doc-sha256-[a-f0-9]{64}$/)
    expect(deployDocumentScope(firstPath)).not.toBe(deployDocumentScope(secondPath))
  })

  test('rejects incomplete document identities and separates storage providers from paths', async () => {
    installLocalStorage()
    const { deployDocumentScope } = await import('@/app/lowcode/preview-pane/deploy/history')
    const path = deployDocumentScope({ kind: 'path', path: 'shared-document' })
    const firstStorage = deployDocumentScope({
      kind: 'storage',
      providerId: 'first-provider',
      documentId: 'shared-document'
    })
    const secondStorage = deployDocumentScope({
      kind: 'storage',
      providerId: 'second-provider',
      documentId: 'shared-document'
    })
    const firstAccount = deployDocumentScope({
      kind: 'storage',
      providerId: 'google-drive',
      profileId: 'default',
      accountId: 'google-sub-1',
      documentId: 'shared-document'
    })
    const secondAccount = deployDocumentScope({
      kind: 'storage',
      providerId: 'google-drive',
      profileId: 'default',
      accountId: 'google-sub-2',
      documentId: 'shared-document'
    })

    expect(new Set([path, firstStorage, secondStorage]).size).toBe(3)
    expect(firstAccount).not.toBe(secondAccount)
    expect(deployDocumentScope({ kind: 'path', path: '   ' })).toBeUndefined()
    expect(
      deployDocumentScope({ kind: 'storage', providerId: '   ', documentId: 'document' })
    ).toBeUndefined()
    expect(
      deployDocumentScope({ kind: 'storage', providerId: 'provider', documentId: '   ' })
    ).toBeUndefined()
    expect(deployDocumentScope({ kind: 'transient', id: '   ' })).toBeUndefined()
  })

  test('keeps transient deploy state in process memory instead of localStorage', async () => {
    const storage = installLocalStorage()
    const {
      deployDocumentScope,
      readDeployHistory,
      readDeployTargetPresets,
      recordDeployHistory,
      saveDeployTargetPreset
    } = await import('@/app/lowcode/preview-pane/deploy/history')
    const scope = deployDocumentScope({ kind: 'transient', id: 'unsaved-test-store' })

    recordDeployHistory(
      {
        provider: 'vercel',
        environment: 'preview',
        url: 'https://transient.example',
        deployId: 'transient-deploy',
        fileCount: 1
      },
      scope
    )
    saveDeployTargetPreset(
      {
        environment: 'preview',
        provider: 'vercel',
        site: 'transient-project',
        buildOptions: { uiKit: 'none', i18nEnabled: false, locales: [] }
      },
      scope
    )

    expect(readDeployHistory(scope).map((entry) => entry.deployId)).toEqual(['transient-deploy'])
    expect(readDeployTargetPresets(scope).preview?.site).toBe('transient-project')
    expect(storage.size).toBe(0)
  })

  test('assigns stable isolated transient scopes to unsaved editor stores', async () => {
    installLocalStorage()
    const { deployScopeForStore } = await import('@/app/lowcode/preview-pane/deploy/scope')
    type Store = Parameters<typeof deployScopeForStore>[0]
    const unsavedStore = () =>
      ({
        getStorageBinding: () => null,
        getSourceIdentity: () => ({ handle: null, path: null }),
        getDocumentPath: () => null
      }) as Store
    const first = unsavedStore()
    const second = unsavedStore()

    expect(deployScopeForStore(first)).toMatch(/^volatile:[a-f0-9]{64}$/)
    expect(deployScopeForStore(first)).toBe(deployScopeForStore(first))
    expect(deployScopeForStore(first)).not.toBe(deployScopeForStore(second))
  })
})
