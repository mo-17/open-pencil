import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import {
  acceptLibraryUpdate,
  componentSubtreeVersion,
  importLibraryComponent,
  publishLibraryComponent
} from '@open-pencil/scene-graph/libraries'

import { graphCreateTitle, nestedImageFill } from './libraries/fixture'

describe('team-library scene-graph helpers (Phase 4 §14)', () => {
  test('publishes a component with a deterministic subtree version', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const component = graph.createNode('COMPONENT', page.id, { name: 'Card' })
    graph.createNode('TEXT', component.id, { name: 'Title', text: 'Hello' })

    const first = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      libraryName: 'Design System',
      componentKey: 'component-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in first).toBe(false)
    if ('error' in first) return

    const stored = graph.getNode(component.id)
    expect(stored?.componentKey).toBe('component-card')
    expect(stored?.libraryComponentKey).toBe('component-card')
    expect(stored?.libraryId).toBe('design-system')
    expect(stored?.libraryVersion).toBe(first.component.version)
    expect(stored?.libraryReadonly).toBe(true)
    expect(first.manifest).toEqual({
      libraryId: 'design-system',
      name: 'Design System',
      source: { kind: 'file', ref: './design-system.fig' },
      components: [first.component]
    })

    const second = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'component-card'
    })
    expect('error' in second).toBe(false)
    if ('error' in second) return
    expect(second.component.version).toBe(first.component.version)
  })

  test('subtree version changes when component content changes', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const component = graph.createNode('COMPONENT', page.id, { name: 'Card' })
    const title = graph.createNode('TEXT', component.id, { name: 'Title', text: 'Hello' })

    const before = componentSubtreeVersion(graph, component.id)
    graph.updateNode(title.id, { text: 'Updated' })
    const after = componentSubtreeVersion(graph, component.id)

    expect(after).not.toBe(before)
    expect(after).toMatch(/^v1-[0-9a-f]{16}$/)
  })

  test('keeps subtree versions compatible with nodes created before librarySource existed', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const component = graph.createNode('COMPONENT', page.id, { name: 'Card' })
    const title = graph.createNode('TEXT', component.id, { name: 'Title', text: 'Hello' })

    expect(component.librarySource).toBeNull()
    expect(title.librarySource).toBeNull()
    const currentVersion = componentSubtreeVersion(graph, component.id)

    Reflect.deleteProperty(component, 'librarySource')
    Reflect.deleteProperty(title, 'librarySource')
    expect('librarySource' in component).toBeFalse()
    expect('librarySource' in title).toBeFalse()

    expect(componentSubtreeVersion(graph, component.id)).toBe(currentVersion)
  })

  test('rejects non-component nodes', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const rect = graph.createNode('RECTANGLE', page.id, { name: 'Rect' })

    const result = publishLibraryComponent(graph, {
      componentId: rect.id,
      libraryId: 'design-system'
    })

    expect(result).toEqual({ error: `Node "${rect.id}" is not a COMPONENT or COMPONENT_SET` })
  })

  test('imports a published component into another graph', () => {
    const sourceGraph = new SceneGraph()
    const sourcePage = sourceGraph.getPages()[0]
    const component = sourceGraph.createNode('COMPONENT', sourcePage.id, { name: 'Card' })
    graphCreateTitle(sourceGraph, component.id, 'Hello')
    const published = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      libraryName: 'Design System',
      componentKey: 'component-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return

    const targetGraph = new SceneGraph()
    const result = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: published.manifest,
      componentKey: 'component-card',
      manifestSource: { kind: 'url', ref: 'https://example.com/design-system.json' }
    })
    expect('error' in result).toBe(false)
    if ('error' in result) return

    const imported = targetGraph.getNode(result.importedNodeId)
    expect(imported?.type).toBe('COMPONENT')
    expect(imported?.id).not.toBe(component.id)
    expect(imported?.componentKey).toBe('component-card')
    expect(imported?.libraryComponentKey).toBe('component-card')
    expect(imported?.libraryId).toBe('design-system')
    expect(imported?.libraryVersion).toBe(published.component.version)
    expect(imported?.libraryReadonly).toBe(true)

    const importedTitle = imported?.childIds
      .map((id) => targetGraph.getNode(id))
      .find((node) => node?.type === 'TEXT')
    expect(importedTitle?.text).toBe('Hello')

    const root = targetGraph.getNode(targetGraph.rootId)
    expect(root?.lowcodeLibraries).toEqual([
      {
        libraryId: 'design-system',
        name: 'Design System',
        source: { kind: 'file', ref: './design-system.fig' },
        manifestSource: { kind: 'url', ref: 'https://example.com/design-system.json' },
        importedComponents: [{ key: 'component-card', version: published.component.version }]
      }
    ])
  })

  test('updates imported component metadata without duplicating the library ref', () => {
    const sourceGraph = new SceneGraph()
    const sourcePage = sourceGraph.getPages()[0]
    const component = sourceGraph.createNode('COMPONENT', sourcePage.id, { name: 'Card' })
    const title = graphCreateTitle(sourceGraph, component.id, 'Hello')
    const first = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'component-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in first).toBe(false)
    if ('error' in first) return

    const targetGraph = new SceneGraph()
    const importedFirst = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: first.manifest,
      componentKey: 'component-card'
    })
    expect('error' in importedFirst).toBe(false)
    if ('error' in importedFirst) return

    sourceGraph.updateNode(title.id, { text: 'Updated' })
    const second = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      libraryName: 'Design System',
      componentKey: 'component-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in second).toBe(false)
    if ('error' in second) return

    const importedSecond = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: second.manifest,
      componentKey: 'component-card'
    })
    expect('error' in importedSecond).toBe(false)
    if ('error' in importedSecond) return

    const root = targetGraph.getNode(targetGraph.rootId)
    expect(root?.lowcodeLibraries).toHaveLength(1)
    expect(root?.lowcodeLibraries?.[0]?.importedComponents).toEqual([
      { key: 'component-card', version: second.component.version }
    ])
    expect(second.component.version).not.toBe(first.component.version)
  })

  test('copies imported component image assets into the target graph', () => {
    const sourceGraph = new SceneGraph()
    const sourcePage = sourceGraph.getPages()[0]
    const component = sourceGraph.createNode('COMPONENT', sourcePage.id, { name: 'Image Card' })
    sourceGraph.createNode('RECTANGLE', component.id, {
      name: 'Hero',
      fills: [nestedImageFill('hero-hash')]
    })
    sourceGraph.images.set('hero-hash', new Uint8Array([1, 2, 3]))
    const published = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'image-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return

    const targetGraph = new SceneGraph()
    const result = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: published.manifest,
      componentKey: 'image-card'
    })
    expect('error' in result).toBe(false)
    if ('error' in result) return

    expect(Array.from(targetGraph.images.get('hero-hash') ?? [])).toEqual([1, 2, 3])
    expect(targetGraph.images.get('hero-hash')).not.toBe(sourceGraph.images.get('hero-hash'))
  })

  test('copies geometry and state-override images on import and update', () => {
    const sourceGraph = new SceneGraph()
    const component = sourceGraph.createNode('COMPONENT', sourceGraph.getPages()[0].id, {
      name: 'Nested Paint Card'
    })
    const paintNode = sourceGraph.createNode('RECTANGLE', component.id, {
      fillGeometry: [
        {
          windingRule: 'NONZERO',
          commandsBlob: new Uint8Array(),
          fills: [nestedImageFill('geometry-v1')]
        }
      ],
      stateOverrides: { hover: { fills: [nestedImageFill('state-v1')] } }
    })
    sourceGraph.images.set('geometry-v1', new Uint8Array([1]))
    sourceGraph.images.set('state-v1', new Uint8Array([2]))
    const first = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'nested-paint-card',
      source: { kind: 'file', ref: './nested-paint-card.fig' }
    })
    expect('error' in first).toBe(false)
    if ('error' in first) return
    const targetGraph = new SceneGraph()
    const imported = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: first.manifest,
      componentKey: 'nested-paint-card'
    })
    expect('error' in imported).toBe(false)
    if ('error' in imported) return
    expect(Array.from(targetGraph.images.get('geometry-v1') ?? [])).toEqual([1])
    expect(Array.from(targetGraph.images.get('state-v1') ?? [])).toEqual([2])

    sourceGraph.updateNode(paintNode.id, {
      strokeGeometry: [
        {
          windingRule: 'NONZERO',
          commandsBlob: new Uint8Array(),
          fills: [nestedImageFill('geometry-v2')]
        }
      ]
    })
    sourceGraph.images.set('geometry-v2', new Uint8Array([3]))
    const second = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'nested-paint-card',
      source: { kind: 'file', ref: './nested-paint-card.fig' }
    })
    expect('error' in second).toBe(false)
    if ('error' in second) return
    const accepted = acceptLibraryUpdate({
      sourceGraph,
      targetGraph,
      manifest: second.manifest,
      componentKey: 'nested-paint-card'
    })
    expect('error' in accepted).toBe(false)
    expect(Array.from(targetGraph.images.get('geometry-v2') ?? [])).toEqual([3])
  })

  test('rejects image-key collisions before importing or accepting an update', () => {
    const sourceGraph = new SceneGraph()
    const sourcePage = sourceGraph.getPages()[0]
    const component = sourceGraph.createNode('COMPONENT', sourcePage.id, { name: 'Image Card' })
    const image = sourceGraph.createNode('RECTANGLE', component.id, {
      name: 'Hero',
      fills: [nestedImageFill('shared-hash')]
    })
    sourceGraph.images.set('shared-hash', new Uint8Array([1, 2, 3]))
    const first = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'image-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in first).toBe(false)
    if ('error' in first) return

    const conflictingTarget = new SceneGraph()
    conflictingTarget.images.set('shared-hash', new Uint8Array([9, 9, 9]))
    const targetNodeCount = conflictingTarget.getNodeCount()
    expect(
      importLibraryComponent({
        sourceGraph,
        targetGraph: conflictingTarget,
        manifest: first.manifest,
        componentKey: 'image-card'
      })
    ).toEqual({ error: 'Image asset "shared-hash" conflicts with existing target image data' })
    expect(conflictingTarget.getNodeCount()).toBe(targetNodeCount)
    expect(Array.from(conflictingTarget.images.get('shared-hash') ?? [])).toEqual([9, 9, 9])
    expect(conflictingTarget.getNode(conflictingTarget.rootId)?.lowcodeLibraries).toBeUndefined()

    const targetGraph = new SceneGraph()
    const imported = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: first.manifest,
      componentKey: 'image-card'
    })
    expect('error' in imported).toBe(false)
    if ('error' in imported) return
    const cachedBefore = structuredClone(targetGraph.getNode(imported.importedNodeId))
    sourceGraph.images.set('shared-hash', new Uint8Array([4, 5, 6]))
    sourceGraph.updateNode(image.id, { opacity: 0.5 })
    const second = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'image-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in second).toBe(false)
    if ('error' in second) return

    expect(
      acceptLibraryUpdate({
        sourceGraph,
        targetGraph,
        manifest: second.manifest,
        componentKey: 'image-card'
      })
    ).toEqual({ error: 'Image asset "shared-hash" conflicts with existing target image data' })
    expect(targetGraph.getNode(imported.importedNodeId)).toEqual(cachedBefore)
    expect(Array.from(targetGraph.images.get('shared-hash') ?? [])).toEqual([1, 2, 3])
  })

  test('rejects import requests without a resolvable component or source', () => {
    const sourceGraph = new SceneGraph()
    const targetGraph = new SceneGraph()
    const manifest = {
      libraryId: 'design-system',
      name: 'Design System',
      components: [
        {
          key: 'missing-card',
          name: 'Missing Card',
          version: 'v1-missing',
          nodeId: 'missing',
          type: 'COMPONENT' as const
        }
      ]
    }

    expect(
      importLibraryComponent({
        sourceGraph,
        targetGraph,
        manifest,
        componentKey: 'missing-key',
        source: { kind: 'file', ref: './design-system.fig' }
      })
    ).toEqual({ error: 'Component key "missing-key" not found in library manifest' })
    expect(
      importLibraryComponent({
        sourceGraph,
        targetGraph,
        manifest,
        componentKey: 'missing-card'
      })
    ).toEqual({ error: 'library source is required to register imported components' })
    expect(
      importLibraryComponent({
        sourceGraph,
        targetGraph,
        manifest,
        componentKey: 'missing-card',
        parentId: 'missing-parent',
        source: { kind: 'file', ref: './design-system.fig' }
      })
    ).toEqual({ error: 'Target parent "missing-parent" not found' })
    expect(
      importLibraryComponent({
        sourceGraph,
        targetGraph,
        manifest,
        componentKey: 'missing-card',
        source: { kind: 'file', ref: './design-system.fig' }
      })
    ).toEqual({ error: 'Source component "missing-card" not found in source graph' })
  })
})
