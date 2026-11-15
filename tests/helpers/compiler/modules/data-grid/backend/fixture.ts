import { compile, withDefaults } from '@open-pencil/compiler'
import { NESTJS_BACKEND_PROVIDER_DESCRIPTOR } from '@open-pencil/compiler/backend'
import { createDataGridModuleFrameOverrides } from '@open-pencil/core/plugins'
import { parseBackendApplicationSpecV1 } from '@open-pencil/lowcode/backend'
import { SceneGraph, type ActionDef, type StateDef } from '@open-pencil/scene-graph'

import { browserApplication } from '#tests/helpers/compiler/backend/nestjs/browser-client/helpers'

import { GRID_SUBJECT } from './data'

export function dataGridBackendFixture(
  target: 'react' | 'vue',
  sessionSource?: string,
  selectionMode: 'single' | 'multiple' = 'single'
) {
  const application = browserApplication()
  application.applicationId = 'crm-grid-follow-up'
  const entity = application.dataModel.entities[0]
  entity.fields.push({ id: 'note', name: 'note', type: 'string', nullable: false })
  const resource = application.httpApi?.resources[0]
  if (!resource) throw new Error('Missing customer resource')
  resource.readFields = ['id', 'title', 'note']
  resource.createFields = ['title', 'note']
  resource.updateFields = ['title', 'note']
  const parsed = parseBackendApplicationSpecV1(application)
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics))
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  graph.updateNode(page.id, {
    name: 'Customer follow-up',
    lowcodeRoutePattern: '/customers',
    state: ['customerId', 'customerTitle', 'customerNote'].map((name) => ({
      id: name,
      name,
      type: 'string' as const,
      defaultValue: ''
    }))
  })
  graph.updateNode(graph.rootId, {
    lowcodeAuthRedirect: '/customers',
    lowcodeDocumentState: [
      { id: 'customers', name: 'customers', type: 'array', defaultValue: [] },
      { id: 'selected', name: 'selected', type: 'object', defaultValue: {} },
      { id: 'saved', name: 'saved', type: 'object', defaultValue: {} },
      { id: 'error', name: 'error', type: 'string', defaultValue: '' },
      { id: 'status', name: 'status', type: 'string', defaultValue: '' }
    ] satisfies StateDef[]
  })
  const set = (name: string, valueExpr: string): ActionDef => ({
    id: crypto.randomUUID(),
    kind: 'setState',
    targetStateId: name,
    valueExpr
  })
  const status = (valueExpr: string): ActionDef => ({
    id: crypto.randomUUID(),
    kind: 'setVariable',
    targetName: 'status',
    valueExpr
  })
  const load: ActionDef = {
    id: 'load-customers',
    kind: 'backendRequest',
    resourceId: resource.id,
    operation: 'list',
    resultTarget: 'customers',
    errorTarget: 'error'
  }
  graph.createNode('BUTTON', page.id, {
    name: 'Load customers',
    x: 20,
    y: 20,
    width: 180,
    height: 44,
    interactiveProps: { text: 'Load customers' },
    events: { onClick: [load] }
  })
  graph.createNode('FRAME', page.id, {
    ...createDataGridModuleFrameOverrides({
      selectionMode,
      data: {
        columns: ['title', 'note'].map((id, index) => ({
          id,
          label: index ? 'Follow-up note' : 'Customer',
          type: 'text',
          align: 'start',
          width: 220,
          sortable: true,
          filterable: true
        })),
        rows: []
      }
    }),
    x: 20,
    y: 90,
    width: 500,
    height: 450,
    bindings: { rows: { kind: 'docState', docStateName: 'customers' } },
    events: {
      onChange: [
        set('customerId', '$value.id || ""'),
        set('customerTitle', '""'),
        set('customerNote', '""'),
        status('$value.id ? "" : $prev'),
        {
          id: 'read-selection',
          kind: 'condition',
          condExpr: '!!$value.id',
          consequent: [
            {
              id: 'read-customer',
              kind: 'backendRequest',
              resourceId: resource.id,
              operation: 'read',
              idExpr: '$value.id',
              resultTarget: 'selected',
              errorTarget: 'error',
              onSuccess: [
                set('customerTitle', '"" + data.title'),
                set('customerNote', '"" + data.note')
              ]
            }
          ]
        }
      ]
    }
  })
  const form = graph.createNode('FORM', page.id, {
    name: 'Customer form',
    x: 560,
    y: 90,
    width: 400,
    height: 430,
    events: {
      onSubmit: [
        {
          id: 'save-customer',
          kind: 'backendRequest',
          resourceId: resource.id,
          operation: 'update',
          idExpr: 'customerId',
          payloadEntries: [
            { key: 'title', valueExpr: 'customerTitle' },
            { key: 'note', valueExpr: 'customerNote' }
          ],
          resultTarget: 'saved',
          errorTarget: 'error',
          onSuccess: [load, status('"Saved to backend"')],
          onError: [status('"Save failed; draft retained"')]
        }
      ]
    }
  })
  const fieldLabels = ['Customer ID', 'Customer name', 'Follow-up note']
  for (const [index, name] of ['customerId', 'customerTitle', 'customerNote'].entries())
    graph.createNode(index === 2 ? 'TEXTAREA' : 'INPUT', form.id, {
      name: fieldLabels[index],
      x: 0,
      y: index * 85,
      width: 380,
      height: index === 2 ? 100 : 48,
      bindings: { value: { kind: 'ref', stateId: name } },
      interactiveProps: {
        placeholder: fieldLabels[index],
        readOnly: index === 0,
        validation: { required: true, maxLength: index === 2 ? 500 : 100 }
      }
    })
  graph.createNode('BUTTON', form.id, {
    name: 'Save customer',
    x: 0,
    y: 310,
    width: 180,
    height: 44,
    interactiveProps: { text: 'Save customer', type: 'submit' }
  })
  graph.createNode('TEXT', page.id, {
    name: 'Save status',
    x: 560,
    y: 540,
    width: 500,
    height: 40,
    bindings: { text: { kind: 'docState', docStateName: 'status' } }
  })
  graph.createNode('TEXT', page.id, {
    name: 'Save error',
    x: 560,
    y: 590,
    width: 500,
    height: 40,
    bindings: { text: { kind: 'docState', docStateName: 'error' } }
  })
  const options = withDefaults({
    target,
    router: 'none',
    devMode: false,
    backendProvider: {
      selection: {
        descriptor: NESTJS_BACKEND_PROVIDER_DESCRIPTOR,
        packageDigest: `sha256:${'A'.repeat(43)}`,
        enabled: true
      },
      application: parsed.value
    }
  })
  const output = compile({ graph, pageIds: [page.id], options })
  if (sessionSource) output.files.set('src/lowcode-backend-auth.ts', sessionSource)
  return { ...output, graph, application: parsed.value }
}

/** Test-owned identity; production exports keep their configured OIDC implementation. */
export function dataGridTestSession(token = 'grid-test-session'): string {
  return `const state=Object.freeze({ready:true,signedIn:true,id:${JSON.stringify(GRID_SUBJECT)},email:null,generation:1,notice:null});
export const getSession=()=>state;
export const getSnapshot=getSession;
export const subscribe=()=>()=>{};
export async function initialize(){};
export async function getAccessToken(){return ${JSON.stringify(token)}};
export async function signIn(){throw new Error('Test session')};
export async function signOut(){throw new Error('Test session')};
export function cancelSignIn(){};`
}
