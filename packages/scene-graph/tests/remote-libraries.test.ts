import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { cloneNodeProps } from '@open-pencil/scene-graph/copy'
import {
  acceptLibraryUpdate,
  componentSubtreeVersion,
  ensureLibraryCachePage,
  importLibraryComponent,
  publishLibraryComponent,
  REMOTE_LIBRARY_VALIDATION_LIMITS,
  validateLibraryArtifact
} from '@open-pencil/scene-graph/libraries'

describe('remote library scene-graph contracts', () => {
  test('enforces isolated SceneGraph node/depth limits before mutating a parent', () => {
    const nodeLimited = new SceneGraph({ maxNodes: 2 })
    const nodeParent = nodeLimited.getPages()[0]
    expect(() => nodeLimited.createNode('FRAME', nodeParent.id)).toThrow(
      'SceneGraph node limit exceeded (2)'
    )
    expect(nodeLimited.getNode(nodeParent.id)?.childIds).toEqual([])

    const depthLimited = new SceneGraph({ maxDepth: 2 })
    const depthPage = depthLimited.getPages()[0]
    const frame = depthLimited.createNode('FRAME', depthPage.id)
    expect(() => depthLimited.createNode('TEXT', frame.id)).toThrow(
      'SceneGraph depth limit exceeded (2)'
    )
    expect(depthLimited.getNode(frame.id)?.childIds).toEqual([])
  })

  test('creates one hidden marked library cache page and reuses it', () => {
    const graph = new SceneGraph()
    const cachePage = ensureLibraryCachePage(graph)

    expect(cachePage.type).toBe('CANVAS')
    expect(cachePage.internalOnly).toBe(true)
    expect(cachePage.lowcodeLibraryCache).toBe(true)
    expect(graph.getPages()).not.toContain(cachePage)
    expect(graph.getPages(true)).toContain(cachePage)
    expect(ensureLibraryCachePage(graph).id).toBe(cachePage.id)
    expect(graph.getPages(true).filter((page) => page.lowcodeLibraryCache)).toHaveLength(1)
  })

  test('stores, preserves, and deep-copies a distinct manifest source', () => {
    const sourceGraph = new SceneGraph()
    const sourcePage = sourceGraph.getPages()[0]
    const component = sourceGraph.createNode('COMPONENT', sourcePage.id, { name: 'Card' })
    const published = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'component-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return

    const targetGraph = new SceneGraph()
    const first = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: published.manifest,
      componentKey: 'component-card',
      manifestSource: { kind: 'url', ref: 'https://example.com/manifest.json' }
    })
    expect('error' in first).toBe(false)
    if ('error' in first) return
    const second = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: published.manifest,
      componentKey: 'component-card'
    })
    expect('error' in second).toBe(false)
    if ('error' in second) return

    const nodeCountBeforeConflict = targetGraph.getNodeCount()
    const librariesBeforeConflict = structuredClone(
      targetGraph.getNode(targetGraph.rootId)?.lowcodeLibraries
    )
    const conflict = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: published.manifest,
      componentKey: 'component-card',
      manifestSource: { kind: 'url', ref: 'https://example.com/other-manifest.json' }
    })
    expect(conflict).toEqual({
      error:
        'Library "design-system" is already bound to manifest source "url:https://example.com/manifest.json"; refusing to rebind to "url:https://example.com/other-manifest.json"'
    })
    expect(targetGraph.getNodeCount()).toBe(nodeCountBeforeConflict)
    expect(targetGraph.getNode(targetGraph.rootId)?.lowcodeLibraries).toEqual(
      librariesBeforeConflict
    )

    const root = targetGraph.getNode(targetGraph.rootId)
    expect(root).toBeDefined()
    if (!root) return
    const storedSource = root.lowcodeLibraries?.[0]?.manifestSource
    const copiedSource = cloneNodeProps(root, null).lowcodeLibraries?.[0]?.manifestSource
    expect(storedSource).toEqual({ kind: 'url', ref: 'https://example.com/manifest.json' })
    expect(copiedSource).toEqual(storedSource)
    expect(copiedSource).not.toBe(storedSource)
  })

  test('rejects manifest source rebinding before update mutation but permits artifact changes', () => {
    const sourceGraph = new SceneGraph()
    const sourcePage = sourceGraph.getPages()[0]
    const component = sourceGraph.createNode('COMPONENT', sourcePage.id, { name: 'Card' })
    const first = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'component-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in first).toBe(false)
    if ('error' in first) return
    const targetGraph = new SceneGraph()
    const imported = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: first.manifest,
      componentKey: 'component-card',
      manifestSource: { kind: 'url', ref: 'https://example.com/manifest.json' }
    })
    expect('error' in imported).toBe(false)
    if ('error' in imported) return

    sourceGraph.createNode('TEXT', component.id, { name: 'Title', text: 'Updated' })
    const next = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'component-card',
      source: { kind: 'url', ref: 'https://example.com/design-system-v2.fig' }
    })
    expect('error' in next).toBe(false)
    if ('error' in next) return
    const cachedChildIdsBeforeConflict = [
      ...(targetGraph.getNode(imported.importedNodeId)?.childIds ?? [])
    ]
    const nodeCountBeforeConflict = targetGraph.getNodeCount()
    const librariesBeforeConflict = structuredClone(
      targetGraph.getNode(targetGraph.rootId)?.lowcodeLibraries
    )
    const conflict = acceptLibraryUpdate({
      sourceGraph,
      targetGraph,
      manifest: next.manifest,
      componentKey: 'component-card',
      manifestSource: { kind: 'url', ref: 'https://example.com/manifest-v2.json' }
    })
    expect(conflict).toEqual({
      error:
        'Library "design-system" is already bound to manifest source "url:https://example.com/manifest.json"; refusing to rebind to "url:https://example.com/manifest-v2.json"'
    })
    expect(targetGraph.getNodeCount()).toBe(nodeCountBeforeConflict)
    expect(targetGraph.getNode(imported.importedNodeId)?.childIds).toEqual(
      cachedChildIdsBeforeConflict
    )
    expect(targetGraph.getNode(targetGraph.rootId)?.lowcodeLibraries).toEqual(
      librariesBeforeConflict
    )

    const accepted = acceptLibraryUpdate({
      sourceGraph,
      targetGraph,
      manifest: next.manifest,
      componentKey: 'component-card',
      manifestSource: { kind: 'url', ref: 'https://example.com/manifest.json' }
    })
    expect('error' in accepted).toBe(false)
    if ('error' in accepted) return
    expect(accepted.libraryRef.manifestSource).toEqual({
      kind: 'url',
      ref: 'https://example.com/manifest.json'
    })
    expect(accepted.libraryRef.source).toEqual({
      kind: 'url',
      ref: 'https://example.com/design-system-v2.fig'
    })
    expect(targetGraph.getNode(imported.importedNodeId)?.childIds).toHaveLength(1)
  })

  test('does not resolve a manifest entry by matching node name alone', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const component = graph.createNode('COMPONENT', page.id, { name: 'Matching name' })
    const result = validateLibraryArtifact(graph, {
      libraryId: 'design-system',
      name: 'Design System',
      components: [
        {
          key: 'component-key-not-on-node',
          name: component.name,
          version: `v1-${'0'.repeat(16)}`,
          nodeId: 'missing-component-node',
          type: 'COMPONENT'
        }
      ]
    })

    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({
          code: 'missing-component',
          componentKey: 'component-key-not-on-node',
          nodeId: 'missing-component-node'
        })
      ]
    })
  })

  test('rejects an ambiguous embedded-key fallback instead of choosing the first node', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    for (const name of ['First duplicate', 'Second duplicate']) {
      graph.createNode('COMPONENT', page.id, {
        name,
        componentKey: 'duplicate-key',
        libraryComponentKey: 'duplicate-key'
      })
    }
    const result = validateLibraryArtifact(graph, {
      libraryId: 'design-system',
      name: 'Design System',
      components: [
        {
          key: 'duplicate-key',
          name: 'Ambiguous',
          version: 'v1-untrusted',
          nodeId: 'missing-exact-id',
          type: 'COMPONENT'
        }
      ]
    })

    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({
          code: 'ambiguous-component',
          componentKey: 'duplicate-key',
          nodeId: 'missing-exact-id'
        })
      ]
    })
  })

  test('resolves an exact component node id when a source format has no embedded key', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const component = graph.createNode('COMPONENT', page.id, { name: 'Pen component' })
    const result = validateLibraryArtifact(graph, {
      libraryId: 'design-system',
      name: 'Design System',
      components: [
        {
          key: 'component-card',
          name: component.name,
          version: componentSubtreeVersion(graph, component.id),
          nodeId: component.id,
          type: 'COMPONENT'
        }
      ]
    })

    expect(result).toEqual({ ok: true, issues: [] })
  })

  test('rejects distinct manifest keys that resolve to the same unkeyed source node', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const component = graph.createNode('COMPONENT', page.id, { name: 'Pen component' })
    const version = componentSubtreeVersion(graph, component.id)
    const result = validateLibraryArtifact(graph, {
      libraryId: 'design-system',
      name: 'Design System',
      components: [
        {
          key: 'component-card',
          name: component.name,
          version,
          nodeId: component.id,
          type: 'COMPONENT'
        },
        {
          key: 'component-card-alias',
          name: `${component.name} Alias`,
          version,
          nodeId: component.id,
          type: 'COMPONENT'
        }
      ]
    })

    expect(result).toEqual({
      ok: false,
      issues: [
        expect.objectContaining({
          code: 'duplicate-component-node',
          componentKey: 'component-card-alias',
          nodeId: component.id
        })
      ]
    })
  })

  test('rejects nested manifest component roots whose declared subtrees overlap', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const parent = graph.createNode('COMPONENT', page.id, { name: 'Parent' })
    const child = graph.createNode('COMPONENT', parent.id, { name: 'Nested child' })
    const childPublished = publishLibraryComponent(graph, {
      componentId: child.id,
      libraryId: 'design-system',
      componentKey: 'nested-child'
    })
    const parentPublished = publishLibraryComponent(graph, {
      componentId: parent.id,
      libraryId: 'design-system',
      componentKey: 'parent'
    })
    expect('error' in childPublished).toBe(false)
    expect('error' in parentPublished).toBe(false)
    if ('error' in childPublished || 'error' in parentPublished) return

    const result = validateLibraryArtifact(graph, {
      ...parentPublished.manifest,
      components: [parentPublished.component, childPublished.component]
    })
    expect(result.ok).toBe(false)
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'overlapping-component-subtree',
          componentKey: childPublished.component.key,
          nodeId: child.id
        })
      ])
    )
  })

  test('bounds remote binary version work before invoking the legacy subtree hash', () => {
    const graph = new SceneGraph()
    const component = graph.createNode('COMPONENT', graph.getPages()[0].id, {
      name: 'Binary-heavy component'
    })
    const published = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'binary-heavy'
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return

    const oversizedBinary = new Uint8Array(
      REMOTE_LIBRARY_VALIDATION_LIMITS.maxCanonicalBinaryBytes + 1
    )
    const expectBoundedFailure = () => {
      const result = validateLibraryArtifact(graph, published.manifest)
      expect(result.ok).toBe(false)
      expect(result.issues).toEqual([
        expect.objectContaining({
          code: 'validation-work-limit',
          componentKey: 'binary-heavy',
          message: expect.stringContaining('binary data exceeds')
        })
      ])
    }

    graph.updateNode(component.id, {
      fillGeometry: [{ windingRule: 'NONZERO', commandsBlob: oversizedBinary }]
    })
    expectBoundedFailure()

    graph.updateNode(component.id, { fillGeometry: [], textPicture: oversizedBinary })
    expectBoundedFailure()

    graph.updateNode(component.id, {
      textPicture: null,
      derivedTextGlyphs: [{ commandsBlob: oversizedBinary, x: 0, y: 0, fontSize: 16, rotation: 0 }]
    })
    expectBoundedFailure()
  })

  test('fails closed on cyclic and deeply nested remote canonical values', () => {
    const graph = new SceneGraph()
    const component = graph.createNode('COMPONENT', graph.getPages()[0].id, {
      name: 'Cyclic component'
    })
    const published = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'cyclic-component'
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return

    const cyclic: { next?: unknown } = {}
    cyclic.next = [cyclic]
    graph.updateNode(component.id, { overrides: { cyclic } })
    const cycleResult = validateLibraryArtifact(graph, published.manifest)
    expect(cycleResult.ok).toBe(false)
    expect(cycleResult.issues).toEqual([
      expect.objectContaining({
        code: 'validation-work-limit',
        message: expect.stringContaining('value contains a cycle')
      })
    ])

    const deep: { next?: unknown } = {}
    let cursor = deep
    for (
      let depth = 0;
      depth <= REMOTE_LIBRARY_VALIDATION_LIMITS.maxCanonicalValueDepth;
      depth += 1
    ) {
      const next: { next?: unknown } = {}
      cursor.next = next
      cursor = next
    }
    graph.updateNode(component.id, { overrides: { deep } })
    const depthResult = validateLibraryArtifact(graph, published.manifest)
    expect(depthResult.ok).toBe(false)
    expect(depthResult.issues).toEqual([
      expect.objectContaining({
        code: 'validation-work-limit',
        message: expect.stringContaining('value depth exceeds')
      })
    ])
  })
})
