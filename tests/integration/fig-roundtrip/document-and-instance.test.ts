import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { exportFigFile, parseFigFile } from '@open-pencil/core/io'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph, type SceneNode, type ActionDef } from '@open-pencil/scene-graph'
import { appendAll } from '@open-pencil/scene-graph/arrays'
import type { MotionSpec } from '@open-pencil/scene-graph/motion'
import { uint8ArrayToArrayBuffer } from '@open-pencil/test-support/paths'

setDefaultTimeout(30_000)

describe('.fig roundtrip document metadata and instance overrides', () => {
  beforeAll(async () => {
    await initCodec()
  })

  function findFirst(graph: SceneGraph, type: SceneNode['type']): SceneNode {
    const node = [...graph.getAllNodes()].find((n) => n.type === type)
    if (!node) throw new Error(`No ${type} node in reimported graph`)
    return node
  }

  test('root lowcodeTranslations catalog round-trips through .fig (Phase 3 §9 v7)', async () => {
    const graph = new SceneGraph()
    const translations = {
      fr: { Submit: 'Envoyer', 'Welcome, {name}!': 'Bienvenue, {name} !' },
      'zh-CN': { Submit: '提交' }
    }
    graph.updateNode(graph.rootId, { lowcodeTranslations: translations })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedRoot = reimported.getNode(reimported.rootId)

    expect(reimportedRoot?.lowcodeTranslations).toEqual(translations)
  })

  test('graph without lowcodeTranslations → reimported root has the field undefined (byte regression)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('RECTANGLE', page.id, { name: 'Plain', width: 80, height: 60 })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(reimported.getNode(reimported.rootId)?.lowcodeTranslations).toBeUndefined()
  })

  test('root lowcodeWorkflows round-trips through .fig (Phase 3 §10 v4)', async () => {
    const graph = new SceneGraph()
    const workflows = [
      {
        id: 'wf-save',
        name: 'Save & toast',
        actions: [
          { id: 'a1', kind: 'toast' as const, messageExpr: '"Saved"', variant: 'success' as const },
          {
            id: 'a2',
            kind: 'condition' as const,
            condExpr: 'count > 0',
            consequent: [{ id: 'a3', kind: 'callWorkflow' as const, workflowId: 'wf-other' }]
          }
        ]
      },
      {
        id: 'wf-other',
        name: 'Other',
        actions: [{ id: 'b1', kind: 'navigate' as const, to: '/x' }]
      }
    ]
    graph.updateNode(graph.rootId, { lowcodeWorkflows: workflows })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const reimportedRoot = reimported.getNode(reimported.rootId)

    expect(reimportedRoot?.lowcodeWorkflows).toEqual(workflows)
  })

  test('graph without lowcodeWorkflows → reimported root has the field undefined (byte regression)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.createNode('RECTANGLE', page.id, { name: 'Plain', width: 80, height: 60 })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(reimported.getNode(reimported.rootId)?.lowcodeWorkflows).toBeUndefined()
  })

  test('workflow params + callWorkflow args round-trip through .fig (Phase 3 §10 v6)', async () => {
    const graph = new SceneGraph()
    const workflows = [
      {
        id: 'notify',
        name: 'Notify',
        params: ['msg', 'level'],
        actions: [{ id: 't', kind: 'toast' as const, messageExpr: 'msg' }]
      }
    ]
    graph.updateNode(graph.rootId, { lowcodeWorkflows: workflows })
    const page = graph.getPages()[0]
    const onClick: ActionDef[] = [
      { id: 'cw', kind: 'callWorkflow', workflowId: 'notify', args: { msg: '"hi"', level: '1' } }
    ]
    graph.createNode('BUTTON', page.id, { name: 'arg-btn', events: { onClick } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(reimported.getNode(reimported.rootId)?.lowcodeWorkflows).toEqual(workflows)
    const btn = [...reimported.getAllNodes()].find((n) => n.name === 'arg-btn')
    expect(btn?.events).toEqual({ onClick })
  })

  test('instance overrides round-trip through .fig (Phase 3 §8 v11)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const comp = graph.createNode('COMPONENT', page.id, {
      name: 'Card',
      width: 100,
      height: 30,
      layoutMode: 'VERTICAL'
    })
    graph.createNode('TEXT', comp.id, { name: 'Label', text: 'orig', width: 80, height: 20 })
    const inst = graph.createInstance(comp.id, page.id)
    if (!inst) throw new Error('instance failed')
    const child = graph.getChildren(inst.id)[0]
    graph.updateNode(child.id, { text: 'OVERRIDDEN' })
    inst.overrides = { [`${child.id}:text`]: 'OVERRIDDEN' }

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    const inst2 = [...reimported.getAllNodes()].find((n) => n.type === 'INSTANCE')
    expect(inst2).toBeDefined()
    const child2 = inst2 ? reimported.getChildren(inst2.id)[0] : undefined
    // the diverged child value survives (was reverting to the master default)
    expect(child2?.text).toBe('OVERRIDDEN')
    // the override marker survives, remapped to the reimported child's id
    expect(Object.keys(inst2?.overrides ?? {})).toEqual([`${child2?.id}:text`])
    // and the pending snapshot was consumed
    expect(inst2?.pendingInstanceOverrides).toBeUndefined()
  })

  test('root instance custom Motion override round-trips and survives component sync', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const masterMotion: MotionSpec = {
      version: 1,
      tracks: [
        {
          id: 'master-fade',
          trigger: 'mount',
          keyframes: [
            { offset: 0, opacity: 0 },
            { offset: 1, opacity: 1 }
          ],
          timing: { durationMs: 200 }
        }
      ]
    }
    const customMotion: MotionSpec = {
      version: 1,
      tracks: [
        {
          id: 'instance-slide',
          trigger: 'click',
          keyframes: [
            { offset: 0, x: 0 },
            { offset: 1, x: 48 }
          ],
          timing: { durationMs: 640, easing: 'ease-in-out' }
        }
      ],
      reducedMotion: 'reduce'
    }
    const comp = graph.createNode('COMPONENT', page.id, {
      name: 'Motion Master',
      width: 100,
      height: 40,
      motion: masterMotion
    })
    const inst = graph.createInstance(comp.id, page.id)
    if (!inst) throw new Error('instance failed')
    graph.updateNode(inst.id, {
      motion: customMotion,
      overrides: { ...inst.overrides, motion: structuredClone(customMotion) }
    })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const comp2 = findFirst(reimported, 'COMPONENT')
    const inst2 = findFirst(reimported, 'INSTANCE')

    expect(inst2.motion).toEqual(customMotion)
    expect(inst2.overrides.motion).toEqual(customMotion)
    expect(inst2.overrides.motion).not.toBe(inst2.motion)
    expect(inst2.pendingInstanceOverrides).toBeUndefined()

    reimported.updateNode(comp2.id, {
      motion: { ...masterMotion, tracks: [{ ...masterMotion.tracks[0], id: 'master-updated' }] }
    })
    reimported.syncInstances(comp2.id)

    expect(inst2.motion).toEqual(customMotion)
    expect(inst2.overrides.motion).toEqual(customMotion)
  })

  test('root instance null Motion override round-trips and survives component sync', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const masterMotion: MotionSpec = {
      version: 1,
      tracks: [
        {
          id: 'master-motion',
          trigger: 'mount',
          keyframes: [
            { offset: 0, y: 20 },
            { offset: 1, y: 0 }
          ],
          timing: { durationMs: 300 }
        }
      ]
    }
    const comp = graph.createNode('COMPONENT', page.id, {
      name: 'Motion Master',
      width: 100,
      height: 40,
      motion: masterMotion
    })
    const inst = graph.createInstance(comp.id, page.id)
    if (!inst) throw new Error('instance failed')
    graph.clearNodeFields(inst.id, ['motion'])
    graph.updateNode(inst.id, { overrides: { ...inst.overrides, motion: null } })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const comp2 = findFirst(reimported, 'COMPONENT')
    const inst2 = findFirst(reimported, 'INSTANCE')

    expect(inst2.motion).toBeUndefined()
    expect(Object.hasOwn(inst2, 'motion')).toBe(false)
    expect(inst2.overrides.motion).toBeNull()
    expect(inst2.pendingInstanceOverrides).toBeUndefined()

    reimported.updateNode(comp2.id, {
      motion: { ...masterMotion, tracks: [{ ...masterMotion.tracks[0], id: 'master-updated' }] }
    })
    reimported.syncInstances(comp2.id)

    expect(inst2.motion).toBeUndefined()
    expect(Object.hasOwn(inst2, 'motion')).toBe(false)
    expect(inst2.overrides.motion).toBeNull()
  })

  test('a clean instance has no overrides after .fig round-trip (byte regression)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const comp = graph.createNode('COMPONENT', page.id, {
      name: 'Card',
      width: 100,
      height: 30,
      layoutMode: 'VERTICAL'
    })
    graph.createNode('TEXT', comp.id, { name: 'Label', text: 'orig', width: 80, height: 20 })
    graph.createInstance(comp.id, page.id) // clean

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const inst2 = [...reimported.getAllNodes()].find((n) => n.type === 'INSTANCE')
    expect(Object.keys(inst2?.overrides ?? {})).toEqual([])
    expect(inst2?.pendingInstanceOverrides).toBeUndefined()
  })

  test('a deep override (node inside a nested instance) round-trips (§8 v9 + v11)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const inner = graph.createNode('COMPONENT', page.id, {
      name: 'Card',
      width: 100,
      height: 30,
      layoutMode: 'VERTICAL'
    })
    graph.createNode('TEXT', inner.id, { name: 'Label', text: 'orig', width: 80, height: 20 })
    const outer = graph.createNode('COMPONENT', page.id, {
      name: 'Panel',
      width: 120,
      height: 50,
      layoutMode: 'VERTICAL'
    })
    graph.createInstance(inner.id, outer.id) // nested clean instance
    const deep = graph.createInstance(outer.id, page.id)
    if (!deep) throw new Error('instance failed')
    // find the deep Label clone inside the nested instance
    const stack = [...graph.getChildren(deep.id)]
    let deepLabel: SceneNode | undefined
    while (stack.length > 0) {
      const n = stack.pop()
      if (!n) continue
      if (n.type === 'TEXT') {
        deepLabel = n
        break
      }
      appendAll(stack, graph.getChildren(n.id))
    }
    if (!deepLabel) throw new Error('no deep label')
    graph.updateNode(deepLabel.id, { text: 'DEEP' })
    deep.overrides = { [`${deepLabel.id}:text`]: 'DEEP' }

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    // the deep child value survives across the nested-instance re-clone
    const deepTexts = [...reimported.getAllNodes()].filter(
      (n) => n.type === 'TEXT' && n.text === 'DEEP'
    )
    expect(deepTexts.length).toBe(1)
  })

  test('workflow paramDefaults + optionalParams round-trip through .fig (Phase 3 §10 v7/v8)', async () => {
    const graph = new SceneGraph()
    const workflows = [
      {
        id: 'notify',
        name: 'Notify',
        params: ['msg', 'detail'],
        paramDefaults: { msg: '"Done"' },
        optionalParams: ['detail'],
        actions: [{ id: 't', kind: 'toast' as const, messageExpr: 'msg' }]
      }
    ]
    graph.updateNode(graph.rootId, { lowcodeWorkflows: workflows })

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))

    expect(reimported.getNode(reimported.rootId)?.lowcodeWorkflows).toEqual(workflows)
  })

  test('analytics config and trackEvent actions round-trip through .fig (Phase 5 §10)', async () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    graph.updateNode(graph.rootId, {
      lowcodeAnalyticsConfig: {
        provider: 'posthog',
        id: 'ph_project',
        endpoint: 'https://eu.posthog.com',
        pageViews: false,
        respectDoNotTrack: true,
        consentRegionPreset: 'eea',
        consentRequired: true,
        consentAnalyticsDefault: false,
        consentCopy: {
          bannerText: 'Acme uses analytics to improve onboarding.',
          analyticsDescription: 'Optional product analytics only.',
          privacyPolicyUrl: '/privacy',
          privacyPolicyLabel: 'Privacy notice'
        }
      }
    })
    const btn = graph.createNode('BUTTON', page.id, { interactiveProps: { text: 'Track' } })
    btn.events = {
      onClick: [
        {
          id: 'track',
          kind: 'trackEvent',
          eventNameExpr: '"signup_click"',
          properties: { plan: '"pro"' }
        }
      ]
    }

    const bytes = await exportFigFile(graph)
    const reimported = await parseFigFile(uint8ArrayToArrayBuffer(bytes))
    const importedButton = [...reimported.getAllNodes()].find((node) => node.type === 'BUTTON')

    expect(reimported.getNode(reimported.rootId)?.lowcodeAnalyticsConfig).toEqual({
      provider: 'posthog',
      id: 'ph_project',
      endpoint: 'https://eu.posthog.com',
      pageViews: false,
      respectDoNotTrack: true,
      consentRegionPreset: 'eea',
      consentRequired: true,
      consentAnalyticsDefault: false,
      consentCopy: {
        bannerText: 'Acme uses analytics to improve onboarding.',
        analyticsDescription: 'Optional product analytics only.',
        privacyPolicyUrl: '/privacy',
        privacyPolicyLabel: 'Privacy notice'
      }
    })
    expect(importedButton?.events?.onClick?.[0]).toEqual({
      id: 'track',
      kind: 'trackEvent',
      eventNameExpr: '"signup_click"',
      properties: { plan: '"pro"' }
    })
  })
})
