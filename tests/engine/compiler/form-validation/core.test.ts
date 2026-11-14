import { describe, expect, test } from 'bun:test'

import { compile, withDefaults } from '@open-pencil/compiler'
import type { StateDef } from '@open-pencil/scene-graph'

import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

/**
 * Phase 4 §19 — a controlled form field carrying `interactiveProps.validation`
 * emits client-side validation: a `validateValue` import + a page-level errors
 * store + a `__validators` map, per-field `aria-invalid` + validate-on-blur, a
 * per-field error `<p>` below the input, and (on the enclosing `<form>`) an
 * onSubmit that validates every field and aborts when any is invalid.
 *
 * Locked forks: timing = onSubmit (block) + onBlur (live); error display =
 * per-field below; rules = core (required/pattern/length/range) + customExpr.
 */
describe('compile — form validation (Phase 4 §19)', () => {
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

  test('core rules → validateValue import, errors store, validators map, field attrs, error <p>, runtime file', () => {
    const { app, files } = compileField({
      required: true,
      pattern: '^[^@]+@[^@]+$',
      minLength: 5,
      messages: { required: 'Email required' }
    })
    // imports + page-level glue
    expect(app).toContain("import { validateValue } from './_lowcode_validation'")
    expect(app).toContain('getDocStateSnapshot')
    expect(app).toContain('const [__fieldErrors, __setFieldErrors] = useState')
    expect(app).toContain(
      'const __validators: Record<string, (valueOverride?: unknown, includeAsync?: boolean, signal?: AbortSignal) => Promise<string | null>> = {'
    )
    expect(app).toContain(
      'const __value = __valueOverride !== undefined ? __valueOverride : getDocStateSnapshot("email")'
    )
    expect(app).toContain('let __error = validateValue(__value, {"required":true')
    expect(app).toContain('"minLength":5')
    expect(app).toContain('"messages":{"required":"Email required"}')
    expect(app).toContain('const __validateField = async (id: string): Promise<string | null> =>')
    expect(app).toContain(
      'const __validateFieldValue = async (id: string, value: unknown, includeAsync = false): Promise<string | null> =>'
    )
    expect(app).toContain(
      'const __validateFields = async (ids: string[], form?: EventTarget | null): Promise<boolean> =>'
    )
    // field attrs + per-field error <p>
    expect(app).toContain('aria-invalid={__fieldErrors[')
    expect(app).toContain('setDocState("email", e.target.value); await __validateFieldValue(')
    expect(app).toContain('onBlur={async (e) => { await __validateFieldValue(')
    expect(app).toContain('? " border-destructive ring-1 ring-destructive" : "")')
    expect(app).toContain('className="text-sm text-destructive mt-1" role="alert">{__fieldErrors[')
    expect(app).not.toContain('text-red-600')
    // runtime file
    expect(files.has('src/_lowcode_validation.tsx')).toBe(true)
    expect(files.get('src/_lowcode_validation.tsx') as string).toContain(
      'export function validateValue'
    )
  })

  test('customExpr → inline truthiness check with custom message', () => {
    const { app } = compileField({
      customExpr: 'email !== "blocked@x.com"',
      messages: { custom: 'That email is blocked' }
    })
    expect(app).toContain(
      'if (__error === null && !(email !== "blocked@x.com")) __error = "That email is blocked"'
    )
  })

  test('customExpr with no message falls back to a default', () => {
    const { app } = compileField({ customExpr: 'email !== ""' })
    expect(app).toContain('__error = "Invalid value"')
  })

  test('FORM onSubmit is wrapped: preventDefault + validate + abort, then user actions', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'd1', name: 'email', type: 'string', defaultValue: '' },
        { id: 'd2', name: 'status', type: 'string', defaultValue: '' }
      ]
    })
    const form = graph.createNode('FORM', pageId, {
      name: 'F',
      width: 300,
      height: 200,
      events: {
        onSubmit: [{ id: 's', kind: 'setVariable', targetName: 'status', valueExpr: '"done"' }]
      }
    })
    graph.createNode('INPUT', form.id, {
      name: 'Email',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'email' } },
      interactiveProps: { validation: { required: true } }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    const form2 = app.split('\n').find((l) => l.includes('onSubmit=')) ?? ''
    expect(form2).toContain(
      'onSubmit={async (e) => { e.preventDefault(); const __opSubmitForm = e.currentTarget; if (!(await __validateFields(['
    )
    expect(form2).toContain('], __opSubmitForm))) return; setDocState("status", "done"); }}')
  })

  test('FORM with no user onSubmit still emits a validate-only onSubmit', () => {
    const { app } = compileField({ required: true }, { inForm: true })
    const formLine = app.split('\n').find((l) => l.includes('<form')) ?? ''
    expect(formLine).toContain(
      'onSubmit={async (e) => { e.preventDefault(); const __opSubmitForm = e.currentTarget; if (!(await __validateFields(['
    )
    expect(formLine).toContain('], __opSubmitForm))')
    // the form's validate keys include the field
    expect(formLine).toMatch(/__validateFields\(\["[^"]+"\], __opSubmitForm\)/)
  })

  test('bound RADIO and CHECKBOX groups register validation without wrapper warnings', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'd-radio', name: 'choice', type: 'string', defaultValue: '' },
        { id: 'd-checkbox', name: 'selected', type: 'array', defaultValue: [] }
      ]
    })
    const form = graph.createNode('FORM', pageId, { name: 'F', width: 300, height: 300 })
    const radio = graph.createNode('RADIO', form.id, {
      name: 'Choice',
      bindings: { value: { kind: 'docState', docStateName: 'choice' } },
      interactiveProps: {
        options: ['Alpha', 'Beta'],
        validation: { required: true }
      }
    })
    const checkbox = graph.createNode('CHECKBOX', form.id, {
      name: 'Selected',
      bindings: { value: { kind: 'docState', docStateName: 'selected' } },
      interactiveProps: {
        options: ['One', 'Two'],
        validation: { required: true }
      }
    })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    const formLine = app.split('\n').find((line) => line.includes('<form')) ?? ''

    expect(out.warnings.map((warning) => warning.code)).not.toContain('validation-not-controlled')
    expect(app).toContain(
      `${JSON.stringify(radio.id)}: async (__valueOverride?: unknown, __includeAsync = true, __signal?: AbortSignal) => {`
    )
    expect(app).toContain('getDocStateSnapshot("choice")')
    expect(app).toContain(
      `${JSON.stringify(checkbox.id)}: async (__valueOverride?: unknown, __includeAsync = true, __signal?: AbortSignal) => {`
    )
    expect(app).toContain('getDocStateSnapshot("selected")')
    expect(formLine).toContain(JSON.stringify(radio.id))
    expect(formLine).toContain(JSON.stringify(checkbox.id))
    expect(app).toContain(`await __validateField(${JSON.stringify(radio.id)})`)
    expect(app).toContain(`await __validateField(${JSON.stringify(checkbox.id)})`)
  })

  test('a validated boolean control checks its boolean state on blur', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'd-consent', name: 'consent', type: 'boolean', defaultValue: false }
      ]
    })
    const checkbox = graph.createNode('CHECKBOX', pageId, {
      name: 'Consent',
      bindings: { value: { kind: 'docState', docStateName: 'consent' } },
      interactiveProps: { validation: { required: true } }
    })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    const line = app.split('\n').find((candidate) => candidate.includes('type="checkbox"'))

    expect(line).toContain(
      `await __validateFieldValue(${JSON.stringify(checkbox.id)}, (e.target as HTMLInputElement).checked, true)`
    )
    expect(line).not.toContain('(e.target as HTMLInputElement).value, true')
  })

  test('required rejects false and empty arrays while accepting populated values', () => {
    const { files } = compileField({ required: true })
    const runtime = files.get('src/_lowcode_validation.tsx') as string
    const functionStart = runtime.indexOf('export function validateValue')
    const functionEnd = runtime.indexOf('\nexport interface RemoteValidationConfig', functionStart)
    expect(functionStart).toBeGreaterThanOrEqual(0)
    expect(functionEnd).toBeGreaterThan(functionStart)

    const functionSource = runtime
      .slice(functionStart, functionEnd)
      .replace('export function validateValue', 'function validateValue')
    const javascript = new Bun.Transpiler({ loader: 'ts' }).transformSync(functionSource)
    const validateValue = new Function(`${javascript}\nreturn validateValue`)() as (
      value: unknown,
      rules: { required?: boolean }
    ) => string | null

    expect(validateValue(false, { required: true })).toBe('This field is required')
    expect(validateValue([], { required: true })).toBe('This field is required')
    expect(validateValue(true, { required: true })).toBeNull()
    expect(validateValue(['One'], { required: true })).toBeNull()
    expect(validateValue(0, { required: true })).toBeNull()
  })

  test('eventless buttons are implicit submits only inside a FORM subtree', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(pageId, {
      state: [{ id: 'status', name: 'status', type: 'string', defaultValue: '' }]
    })
    const form = graph.createNode('FORM', pageId, { name: 'F', width: 300, height: 200 })
    const formBody = graph.createNode('FRAME', form.id, {
      name: 'Form body',
      width: 300,
      height: 200
    })
    graph.createNode('BUTTON', formBody.id, {
      name: 'Implicit submit',
      interactiveProps: { text: 'Implicit submit' }
    })
    graph.createNode('BUTTON', formBody.id, {
      name: 'Configured action',
      interactiveProps: { text: 'Configured action' },
      events: {
        onClick: [
          {
            id: 'set-status',
            kind: 'setState',
            targetStateId: 'status',
            valueExpr: '"done"'
          }
        ]
      }
    })
    graph.createNode('BUTTON', formBody.id, {
      name: 'Prototype action',
      interactiveProps: { text: 'Prototype action' },
      prototype: {
        version: 1,
        connections: [
          {
            id: 'prototype-action',
            trigger: { kind: 'click' },
            action: { kind: 'back' },
            transition: { kind: 'instant' },
            interruption: 'replace',
            playback: 'forward'
          }
        ]
      }
    })
    graph.createNode('BUTTON', pageId, {
      name: 'Outside button',
      interactiveProps: { text: 'Outside button' }
    })

    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    const implicitSubmit = app.split('\n').find((line) => line.includes('Implicit submit')) ?? ''
    const configuredAction =
      app.split('\n').find((line) => line.includes('Configured action')) ?? ''
    const prototypeAction = app.split('\n').find((line) => line.includes('Prototype action')) ?? ''
    const outsideButton = app.split('\n').find((line) => line.includes('Outside button')) ?? ''

    expect(implicitSubmit).toContain('type="submit"')
    expect(configuredAction).toContain('type="button"')
    expect(prototypeAction).toContain('type="button"')
    expect(outsideButton).toContain('type="button"')
  })

  test('async custom validator emits validateRemote after sync rules pass', () => {
    const { app, files } = compileField({
      required: true,
      async: {
        url: '/api/check-email',
        method: 'POST',
        message: 'Email is already taken'
      }
    })
    expect(app).toContain("import { useState, useId, useRef } from 'react'")
    expect(app).toContain("import { validateRemote, validateValue } from './_lowcode_validation'")
    expect(app).toContain('const __remoteValidationDebounceMs = 150')
    expect(app).toContain('const __validationSeq = useRef<Record<string, number>>({})')
    expect(app).toContain(
      'const __validationAbort = useRef<Record<string, AbortController | undefined>>({})'
    )
    expect(app).toContain('__validationAbort.current[id]?.abort()')
    expect(app).toContain('const __controller = new AbortController()')
    expect(app).toContain(
      'await __runValidator(id, value, includeAsync, includeAsync ? __remoteValidationDebounceMs : 0)'
    )
    expect(app).toContain('delete __validationAbort.current[id]')
    expect(app).toContain(
      'if (__includeAsync && __error === null) __error = await validateRemote(__value, { url: "/api/check-email", method: "POST", message: "Email is already taken" }, __signal)'
    )
    const runtime = files.get('src/_lowcode_validation.tsx') as string
    expect(runtime).toContain('export async function validateRemote')
    expect(runtime).toContain('signal?: AbortSignal')
    expect(runtime).toContain('await fetch(withValueQuery(config.url, value), { signal })')
    expect(runtime).toContain(
      "if (err instanceof DOMException && err.name === 'AbortError') return null"
    )
    expect(runtime).toContain('body: JSON.stringify({ value })')
    expect(runtime).toContain('signal')
  })

  test('async custom validator can use a bound URL expression and GET method', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'd1', name: 'email', type: 'string', defaultValue: '' },
        { id: 'd2', name: 'validatorUrl', type: 'string', defaultValue: '/api/check-email' }
      ]
    })
    graph.createNode('INPUT', pageId, {
      name: 'Email',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'email' } },
      interactiveProps: {
        validation: {
          async: {
            urlExpr: 'validatorUrl',
            method: 'GET',
            message: 'Remote validation failed'
          }
        }
      }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain('const validatorUrl = useDocState("validatorUrl")')
    expect(app).toContain(
      'await validateRemote(__value, { url: validatorUrl, method: "GET", message: "Remote validation failed" }, __signal)'
    )
    expect(out.warnings).toEqual([])
  })

  test('FORM validation summary is opt-in and aggregates field errors', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, { lowcodeDocumentState: EMAIL_DOC })
    const form = graph.createNode('FORM', pageId, {
      name: 'F',
      width: 300,
      height: 200,
      interactiveProps: { validationSummary: { enabled: true, title: 'Fix these fields' } }
    })
    const input = graph.createNode('INPUT', form.id, {
      name: 'Email',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'email' } },
      interactiveProps: { validation: { required: true } }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    const k = JSON.stringify(input.id)
    expect(app).toContain(`${k}].some((id) => __fieldErrors[id])`)
    expect(app).toContain('<div className="text-sm text-destructive mt-1" role="alert">')
    expect(app).toContain('<p>Fix these fields</p>')
    expect(app).toContain(`<li key={id}>{__fieldErrors[id]}</li>`)
  })

  test('FORM validation summary is disabled by default for byte stability', () => {
    const { app } = compileField({ required: true }, { inForm: true })
    expect(app).not.toContain('Please fix the highlighted fields.')
    expect(app).not.toContain('.some((id) => __fieldErrors[id])')
  })

  test('a validation config on an uncontrolled input → warn + plain input (no validation)', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, { lowcodeDocumentState: EMAIL_DOC })
    // no bindings.value → uncontrolled
    graph.createNode('INPUT', pageId, {
      name: 'Email',
      width: 200,
      height: 40,
      interactiveProps: { validation: { required: true } }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    expect(out.warnings.map((w) => w.code)).toContain('validation-not-controlled')
    expect(app).not.toContain('aria-invalid')
    expect(app).not.toContain('__validators')
    expect(out.files.has('src/_lowcode_validation.tsx')).toBe(false)
  })

  test('no validation → byte-identical (no runtime import / store / runtime file / error class)', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, { lowcodeDocumentState: EMAIL_DOC })
    graph.createNode('INPUT', pageId, {
      name: 'Email',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'email' } }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    expect(app).not.toContain('_lowcode_validation')
    expect(app).not.toContain('__validators')
    expect(app).not.toContain('aria-invalid')
    expect(app).not.toContain('border-destructive')
    expect(out.files.has('src/_lowcode_validation.tsx')).toBe(false)
    expect(out.files.get('src/index.css') as string).not.toContain('text-destructive')
    expect(out.files.get('src/index.css') as string).not.toContain('ring-destructive')
  })

  test('multiple validated fields in a form → one validator entry each + both in the form keys', () => {
    const graph = makeSceneGraph()
    const pageId = firstPageId(graph)
    graph.updateNode(graph.rootId, {
      lowcodeDocumentState: [
        { id: 'd1', name: 'email', type: 'string', defaultValue: '' },
        { id: 'd2', name: 'pw', type: 'string', defaultValue: '' }
      ]
    })
    const form = graph.createNode('FORM', pageId, { name: 'F', width: 300, height: 300 })
    const a = graph.createNode('INPUT', form.id, {
      name: 'Email',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'email' } },
      interactiveProps: { validation: { required: true } }
    })
    const b = graph.createNode('INPUT', form.id, {
      name: 'Password',
      width: 200,
      height: 40,
      bindings: { value: { kind: 'docState', docStateName: 'pw' } },
      interactiveProps: { validation: { minLength: 8 } }
    })
    const out = compile({
      graph,
      pageIds: [pageId],
      options: withDefaults({ devMode: false, packageName: 'v' })
    })
    const app = out.files.get('src/App.tsx') as string
    expect(app).toContain(
      `${JSON.stringify(a.id)}: async (__valueOverride?: unknown, __includeAsync = true, __signal?: AbortSignal) => {`
    )
    expect(app).toContain(
      `${JSON.stringify(b.id)}: async (__valueOverride?: unknown, __includeAsync = true, __signal?: AbortSignal) => {`
    )
    const formLine = app.split('\n').find((l) => l.includes('<form')) ?? ''
    expect(formLine).toContain(JSON.stringify(a.id))
    expect(formLine).toContain(JSON.stringify(b.id))
  })

  test('invalid pattern → warn + pattern dropped from rules', () => {
    const { app, warnings } = compileField({ required: true, pattern: '([unbalanced' })
    expect(warnings.map((w) => w.code)).toContain('validation-invalid-pattern')
    expect(app).not.toContain('([unbalanced')
    expect(app).toContain('"required":true')
  })

  test('non-finite numeric rule → warn + dropped', () => {
    const { app, warnings } = compileField({ minLength: Number.NaN, required: true })
    expect(warnings.map((w) => w.code)).toContain('validation-invalid-number')
    expect(app).not.toContain('minLength')
  })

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

  test('validation-error classes are seeded into the Tailwind safelist (index.css)', () => {
    const { files } = compileField({ required: true })
    const css = files.get('src/index.css') as string
    expect(css).toContain('text-destructive')
    expect(css).toContain('border-destructive')
    expect(css).toContain('ring-destructive')
    expect(css).toContain('@theme inline')
    expect(css).toContain('--color-destructive')
    expect(css).not.toContain('text-red-600')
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
