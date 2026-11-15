import { businessTemplateDefinition } from '@/app/lowcode/backend/business/definitions'
import { prepareBusinessModuleInstallation } from '@/app/lowcode/backend/business/installation'
import { createBusinessApplication } from '@/app/lowcode/backend/business/model'
import type { BusinessTemplateId } from '@/app/lowcode/backend/business/model/types'
import { createBusinessPages } from '@/app/lowcode/backend/business/template'
import { readBackendProviderDocumentRequest } from '@/app/lowcode/backend/document'
import { listAppBackendProviderDescriptors } from '@/app/plugins/host/backend-provider'

import { createOwnedEditor } from '#tests/helpers/editor/owned'
import {
  createNestJSModuleFixtureStore,
  compileNestJSFixtureRoutes
} from '#tests/helpers/lowcode/backend/provider-fixture'

export const BUSINESS_BROWSER_USER_ID = '00000000-0000-4000-8000-000000000001'

/** This fixture replaces authentication only; application, compiler and browser bindings are real. */
const testSession = (observeSignIn: boolean) => `
const state = Object.freeze({ready:true,signedIn:true,id:'${BUSINESS_BROWSER_USER_ID}',email:null,generation:1,notice:null});
export function getSession(){return state}
export const getSnapshot = getSession;
export function subscribe(){return()=>{}}
export async function initialize(){}
export async function getAccessToken(){return 'business-test-session'}
export async function signIn(returnPath){${observeSignIn ? "globalThis.dispatchEvent(new CustomEvent('business-test-sign-in',{detail:returnPath}))" : "throw new Error('Real OIDC is outside this browser fixture')"}}
export async function signOut(){throw new Error('Real OIDC is outside this browser fixture')}
export function cancelSignIn(){throw new Error('Real OIDC is outside this browser fixture')}
`

export async function businessBrowserFixture(
  kind: BusinessTemplateId,
  target: 'react' | 'vue',
  modules: readonly BusinessTemplateId[] = [],
  locale = 'en',
  observeSignIn = false
) {
  const store = await createNestJSModuleFixtureStore()
  const descriptor = listAppBackendProviderDescriptors(store)[0]
  if (!descriptor) throw new Error('The test NestJS provider is unavailable')
  let application = createBusinessApplication(
    'business-browser-' + kind,
    {
      kind: 'oidc-pkce',
      issuer: 'https://identity.example.com',
      clientId: 'business-browser-test',
      scopes: ['openid', 'profile'],
      callbackPath: '/_openpencil/auth/callback'
    },
    kind
  )
  const editor = createOwnedEditor()
  const pages = createBusinessPages(editor, descriptor, application, kind, locale)
  for (const moduleKind of modules) {
    const installation = prepareBusinessModuleInstallation({ editor, store, kind: moduleKind })
    if (installation.review.status !== 'ready') throw new Error(installation.review.summary)
    installation.apply()
  }
  if (modules.length) {
    const installed = readBackendProviderDocumentRequest(editor.graph)
    if (!installed) throw new Error('Missing composed browser application')
    application = installed.application
    pages.pageIds = editor.graph
      .getPages()
      .filter((page) => !page.internalOnly && page.lowcodeRoutePattern)
      .map((page) => page.id)
  }
  const output = compileNestJSFixtureRoutes(store, editor.graph, pages.pageIds, target)
  if (output.warnings.length)
    throw new Error('Unexpected business template warnings: ' + JSON.stringify(output.warnings))
  const files = new Map(output.files)
  if (!files.has('src/lowcode-backend-auth.ts')) throw new Error('Missing browser auth boundary')
  files.set('src/lowcode-backend-auth.ts', testSession(observeSignIn))
  const apiBasePath = application.httpApi?.browserClient?.apiBasePath
  if (!apiBasePath) throw new Error('Missing browser API path')
  return {
    files,
    output,
    application,
    definition: businessTemplateDefinition(kind),
    graph: editor.graph,
    apiBasePath,
    editor,
    store,
    descriptor,
    ...pages
  }
}
