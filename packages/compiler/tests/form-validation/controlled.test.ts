import { describe, expect, test } from 'bun:test'

import { compile, withDefaults } from '@open-pencil/compiler'
import type { StateDef } from '@open-pencil/scene-graph'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

describe('compile — controlled form validation', () => {
  const EMAIL_DOC: StateDef[] = [{ id: 'd1', name: 'email', type: 'string', defaultValue: '' }]

  /** Build a single page with one controlled INPUT bound to `email` carrying
   *  the given validation config, optionally inside a <form>. */
  function compileField(
    validation: Record<string, unknown>,
    opts: { inForm?: boolean; extraInputProps?: Record<string, unknown> } = {}
  ): { app: string; warnings: { code: string }[]; files: Map<string, string | Uint8Array> } {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, { lowcodeDocumentState: EMAIL_DOC })
    const parent = opts.inForm
      ? graph.createNode('FORM', pageId, { name: 'F', width: 300, height: 200 }).id
      : pageId
    graph.createNode('INPUT', parent, {
      name: 'Email',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'email' } },
      interactiveProps: { ...opts.extraInputProps, validation }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    return { app: out.files.get('src/App.tsx') as string, warnings: out.warnings, files: out.files }
  }

  test('page-state-bound field reads its local (no getDocStateSnapshot)', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(pageId, {
      state: [{ id: 's1', name: 'name', type: 'string', defaultValue: '' }]
    })
    graph.createNode('INPUT', pageId, {
      name: 'Name',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'ref', stateId: 's1' } },
      interactiveProps: { validation: { required: true } }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain('const __value = __valueOverride !== undefined ? __valueOverride : name')
    expect(app).toContain('setName(e.target.value); await __validateFieldValue(')
    expect(app).not.toContain('getDocStateSnapshot')
  })

  test('a validated controlled onChange writes, validates next value, then runs user actions', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'd1', name: 'email', type: 'string', defaultValue: '' },
        { id: 'd2', name: 'status', type: 'string', defaultValue: '' }
      ]
    })
    const input = graph.createNode('INPUT', pageId, {
      name: 'Email',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'email' } },
      events: {
        onChange: [{ id: 'c', kind: 'setVariable', targetName: 'status', valueExpr: '$value' }]
      },
      interactiveProps: { validation: { required: true } }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    const k = JSON.stringify(input.id)
    expect(app).toContain(
      `setDocState("email", e.target.value); await __validateFieldValue(${k}, e.target.value); setDocState("status", $value);`
    )
    expect(app).toContain(
      'onChange={async (e) => { const $event = e; const $value = (e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;'
    )
  })

  test('a user-defined onBlur on a validated field runs after validation', () => {
    const { app, warnings } = compileField(
      { required: true },
      {
        extraInputProps: {}
      }
    )
    // baseline: no user onBlur → just the validation onBlur
    expect(app).toContain('onBlur={async (e) => { await __validateFieldValue(')

    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'd1', name: 'email', type: 'string', defaultValue: '' },
        { id: 'd2', name: 'touched', type: 'string', defaultValue: '' }
      ]
    })
    graph.createNode('INPUT', pageId, {
      name: 'Email',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'email' } },
      events: {
        onBlur: [{ id: 'b', kind: 'setVariable', targetName: 'touched', valueExpr: '"yes"' }]
      },
      interactiveProps: { validation: { required: true } }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app2 = out.files.get('src/App.tsx') as string
    expect(out.warnings.map((w) => w.code)).not.toContain('validation-onblur-conflict')
    expect(app2).toContain(
      'onBlur={async (e) => { const $event = e; const $value = (e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value; await __validateFieldValue('
    )
    expect(app2).toContain('setDocState("touched", "yes")')
    void warnings
  })

  test('component-internal validated fields get component-local validation glue', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [{ id: 'd1', name: 'email', type: 'string', defaultValue: '' }]
    })
    const master = graph.createNode('COMPONENT', pageId, {
      name: 'Email Field',
      width: 240,
      height: 80
    })
    graph.createNode('INPUT', master.id, {
      name: 'Email input',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'email' } },
      interactiveProps: {
        validation: {
          required: true,
          async: { url: '/api/check-email', method: 'POST', message: 'Email is taken' }
        }
      }
    })
    graph.createInstance(master.id, pageId)

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    const comp = out.files.get('src/components/EmailField.tsx') as string

    expect(app).toContain("import EmailField from './components/EmailField'")
    expect(app).not.toContain('const [__fieldErrors, __setFieldErrors] = useState')
    expect(comp).toContain("import { useState, useId, useRef } from 'react'")
    expect(comp).toContain(
      "import { useDocState, setDocState, getDocStateSnapshot } from '../_lowcode_state'"
    )
    expect(comp).toContain("import { validateRemote, validateValue } from '../_lowcode_validation'")
    expect(comp).toContain('const email = useDocState("email")')
    expect(comp).toContain('const [__fieldErrors, __setFieldErrors] = useState')
    expect(comp).toContain('setDocState("email", e.target.value); await __validateFieldValue(')
    expect(comp).toContain('const __validationAbort = useRef')
    expect(comp).toContain('await validateRemote(__value, { url: "/api/check-email"')
    expect(out.files.has('src/_lowcode_validation.tsx')).toBe(true)
  })
})
