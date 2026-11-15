import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import {
  acceptLibraryUpdate,
  ensureLibraryCachePage,
  importLibraryComponent,
  publishLibraryComponent,
  validateLibraryArtifact
} from '@open-pencil/scene-graph/libraries'

describe('remote library content and import identity', () => {
  test('accepts only static visual interactive props and rejects runtime dependencies', () => {
    const validateChild = (
      type: 'BUTTON' | 'INPUT' | 'CHECKBOX',
      overrides: Parameters<SceneGraph['createNode']>[2]
    ) => {
      const graph = new SceneGraph()
      const page = graph.getPages()[0]
      const component = graph.createNode('COMPONENT', page.id, { name: 'Remote control' })
      graph.createNode(type, component.id, overrides)
      const published = publishLibraryComponent(graph, {
        componentId: component.id,
        libraryId: 'design-system',
        componentKey: 'remote-control'
      })
      expect('error' in published).toBe(false)
      if ('error' in published) throw new Error(published.error)
      return validateLibraryArtifact(graph, published.manifest)
    }

    expect(
      validateChild('BUTTON', {
        interactiveProps: { text: 'Continue', textColor: '#ffffff' }
      })
    ).toEqual({ ok: true, issues: [] })
    expect(
      validateChild('INPUT', {
        interactiveProps: {
          placeholder: 'Email',
          value: '',
          textColor: '#111827',
          placeholderColor: '#6b7280'
        }
      })
    ).toEqual({ ok: true, issues: [] })
    expect(
      validateChild('CHECKBOX', {
        interactiveProps: { options: ['Email', 'SMS'], checked: false }
      })
    ).toEqual({ ok: true, issues: [] })
    expect(
      validateChild('BUTTON', {
        state: [],
        bindings: {},
        renderCondition: '',
        interactiveProps: {}
      })
    ).toEqual({ ok: true, issues: [] })

    const unsafeOverrides: Array<Parameters<SceneGraph['createNode']>[2]> = [
      { state: [{ id: 'open', name: 'open', type: 'boolean', defaultValue: false }] },
      { bindings: { text: { kind: 'expr', expr: 'profile.name' } } },
      { renderCondition: 'isVisible' },
      { interactiveProps: { state: { name: 'open' } } },
      { interactiveProps: { dataSourceRef: { kind: 'docStateRef', docStateName: 'rows' } } },
      { interactiveProps: { optionsSource: { kind: 'ref', stateId: 'choices' } } },
      { interactiveProps: { link: { href: 'https://example.com' } } },
      { interactiveProps: { upload: { bucket: 'assets' } } },
      { interactiveProps: { module: { id: 'remote-module' } } },
      { interactiveProps: { text: { expr: 'profile.name' } } },
      { interactiveProps: { unknownFutureBehavior: true } },
      { bindings: [] as never },
      { events: { onClick: null } as never },
      { interactiveProps: null as never }
    ]
    for (const overrides of unsafeOverrides) {
      const result = validateChild('BUTTON', overrides)
      expect(result.ok).toBe(false)
      expect(result.issues.map((issue) => issue.code)).toContain('active-lowcode-behavior')
    }
  })

  test('rejects every document/application lowcode field, even when empty or false', () => {
    const patches: Array<Parameters<SceneGraph['createNode']>[2]> = [
      { lowcodeDocumentState: [] },
      { lowcodeSupabaseConfig: { url: 'https://example.supabase.co', anonKey: 'public' } },
      { lowcodeSeoMetadata: {} },
      { lowcodeAnalyticsConfig: {} as never },
      { lowcodeHeadMetadata: {} },
      { lowcodeCustomCss: '' },
      { lowcodeTranslations: {} },
      { lowcodeWorkflows: [] },
      { lowcodeServerWorkflows: [] },
      { lowcodeRoutePattern: '' },
      { lowcodeRequiresAuth: false },
      { lowcodeAuthRedirect: '' },
      { lowcodeLibraries: [] }
    ]
    for (const patch of patches) {
      const graph = new SceneGraph()
      const component = graph.createNode('COMPONENT', graph.getPages()[0].id, patch)
      const published = publishLibraryComponent(graph, {
        componentId: component.id,
        libraryId: 'design-system',
        componentKey: 'application-config'
      })
      expect('error' in published).toBe(false)
      if ('error' in published) throw new Error(published.error)
      const result = validateLibraryArtifact(graph, published.manifest)
      expect(result.ok).toBe(false)
      expect(result.issues.map((issue) => issue.code)).toContain('active-lowcode-behavior')
    }
  })

  test('rejects target-cache flags, external links, relaunch commands, and third-party plugin data', () => {
    const unsafePatches: Array<NonNullable<Parameters<SceneGraph['createNode']>[2]>> = [
      { internalOnly: true },
      { lowcodeLibraryCache: true },
      { symbolLinks: [{ uri: ['javascript', 'alert(1)'].join(':') }] },
      { symbolLinks: [{ uri: 'file:///tmp/secret' }] },
      { symbolLinks: [{ uri: 'https://example.com/docs' }] },
      {
        pluginRelaunchData: [
          { pluginId: 'third-party', command: 'run', message: 'Run plugin', isDeleted: false }
        ]
      },
      { pluginData: [{ pluginId: 'third-party', key: 'payload', value: '{}' }] }
    ]
    for (const patch of unsafePatches) {
      const graph = new SceneGraph()
      const component = graph.createNode('COMPONENT', graph.getPages()[0].id, patch)
      const published = publishLibraryComponent(graph, {
        componentId: component.id,
        libraryId: 'design-system',
        componentKey: 'unsafe-metadata'
      })
      expect('error' in published).toBe(false)
      if ('error' in published) throw new Error(published.error)
      const result = validateLibraryArtifact(graph, published.manifest)
      expect(result.ok).toBe(false)
      expect(result.issues.map((issue) => issue.code)).toContain(
        patch.internalOnly || patch.lowcodeLibraryCache
          ? 'internal-library-node'
          : 'unsafe-library-metadata'
      )
    }
  })

  test('prefers the unique hidden cached master and rejects duplicate cache identities', () => {
    const sourceGraph = new SceneGraph()
    const sourcePage = sourceGraph.getPages()[0]
    const component = sourceGraph.createNode('COMPONENT', sourcePage.id, { name: 'Card' })
    const first = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'component-card',
      source: { kind: 'url', ref: 'https://example.com/card.fig' }
    })
    expect('error' in first).toBe(false)
    if ('error' in first) return

    const targetGraph = new SceneGraph()
    const cachePage = ensureLibraryCachePage(targetGraph)
    const imported = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: first.manifest,
      componentKey: 'component-card',
      parentId: cachePage.id
    })
    expect('error' in imported).toBe(false)
    if ('error' in imported) return
    targetGraph.createNode('COMPONENT', targetGraph.getPages()[0].id, {
      name: 'Visible legacy copy',
      libraryId: 'design-system',
      libraryComponentKey: 'component-card',
      libraryReadonly: true
    })

    sourceGraph.createNode('TEXT', component.id, { name: 'Updated', text: 'v2' })
    const next = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'component-card',
      source: { kind: 'url', ref: 'https://example.com/card-v2.fig' }
    })
    expect('error' in next).toBe(false)
    if ('error' in next) return
    const accepted = acceptLibraryUpdate({
      sourceGraph,
      targetGraph,
      manifest: next.manifest,
      componentKey: 'component-card'
    })
    expect(accepted).not.toHaveProperty('error')
    if ('error' in accepted) return
    expect(accepted.cachedNodeId).toBe(imported.importedNodeId)

    targetGraph.createNode('COMPONENT', cachePage.id, {
      name: 'Duplicate cached master',
      libraryId: 'design-system',
      libraryComponentKey: 'component-card',
      libraryReadonly: true
    })
    expect(
      acceptLibraryUpdate({
        sourceGraph,
        targetGraph,
        manifest: next.manifest,
        componentKey: 'component-card'
      })
    ).toEqual({
      error: 'Multiple cached components "component-card" exist for library "design-system"'
    })
  })

  test('fails validation when a manifest component cannot be resolved', () => {
    const graph = new SceneGraph()
    const result = validateLibraryArtifact(graph, {
      libraryId: 'design-system',
      name: 'Design System',
      components: [
        {
          key: 'missing',
          name: 'Missing',
          version: 'v1-missing',
          nodeId: 'missing',
          type: 'COMPONENT'
        }
      ]
    })
    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({
          code: 'missing-component',
          componentKey: 'missing',
          nodeId: 'missing'
        })
      ]
    })
  })
})
