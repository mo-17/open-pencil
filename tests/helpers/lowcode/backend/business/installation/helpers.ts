import type { BackendHttpAPIOIDCAuthenticationIRV1 } from '@open-pencil/lowcode/backend'

import { createBusinessApplication } from '@/app/lowcode/backend/business/model'
import { createBusinessPages } from '@/app/lowcode/backend/business/template'
import { listAppBackendProviderDescriptors } from '@/app/plugins/host/backend-provider'

import { createOwnedEditor } from '#tests/helpers/editor/owned'
import { createNestJSModuleFixtureStore } from '#tests/helpers/lowcode/backend/provider-fixture'

export const MODULE_AUTHENTICATION: BackendHttpAPIOIDCAuthenticationIRV1 = {
  kind: 'oidc-pkce',
  issuer: 'https://identity.example.com',
  clientId: 'business-modules',
  scopes: ['openid', 'profile'],
  callbackPath: '/_openpencil/auth/callback'
}

export async function moduleInstallationFixture() {
  const store = await createNestJSModuleFixtureStore()
  const descriptor = listAppBackendProviderDescriptors(store).find(
    (entry) => entry.providerId === 'nestjs'
  )
  if (!descriptor) throw new Error('Missing module test Provider')
  const editor = createOwnedEditor()
  const application = createBusinessApplication(
    'modular-application',
    MODULE_AUTHENTICATION,
    'customer-crm'
  )
  const pages = createBusinessPages(editor, descriptor, application, 'customer-crm')
  return { editor, store, descriptor, application, pages }
}
