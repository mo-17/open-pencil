import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import {
  importLibraryComponent,
  publishLibraryComponent,
  REMOTE_LIBRARY_IMAGE_LIMITS,
  validateLibraryArtifact
} from '@open-pencil/scene-graph/libraries'

import { pngBytes, patternFill, imageFill, jpegBytes, webpBytes, gifBytes } from './fixture'

describe('remote library artifact dependencies', () => {
  test('validates a complete artifact and rejects unsafe or inconsistent entries', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const external = graph.createNode('COMPONENT', page.id, { name: 'External' })
    const component = graph.createNode('COMPONENT', page.id, { name: 'Card' })
    const child = graph.createNode('RECTANGLE', component.id, {
      name: 'Hero',
      boundVariables: { fills: 'variable-id' },
      componentId: external.id,
      fills: [
        {
          type: 'IMAGE',
          color: { r: 0, g: 0, b: 0, a: 1 },
          visible: true,
          opacity: 1,
          imageHash: 'missing-image',
          imageScaleMode: 'FILL'
        }
      ]
    })
    const published = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'component-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return

    const invalid = validateLibraryArtifact(graph, {
      ...published.manifest,
      components: [
        { ...published.component, type: 'COMPONENT_SET', version: 'v1-tampered' },
        { ...published.component }
      ]
    })
    expect(invalid.ok).toBe(false)
    expect(invalid.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining([
        'duplicate-component-key',
        'type-mismatch',
        'version-mismatch',
        'missing-image',
        'bound-variables',
        'external-component-reference'
      ])
    )
    expect(invalid.issues.some((issue) => issue.nodeId === child.id)).toBe(true)

    graph.updateNode(child.id, { boundVariables: {}, componentId: component.id })
    graph.images.set('missing-image', pngBytes())
    const safe = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'component-card',
      source: { kind: 'file', ref: './design-system.fig' }
    })
    expect('error' in safe).toBe(false)
    if ('error' in safe) return
    expect(validateLibraryArtifact(graph, safe.manifest)).toEqual({ ok: true, issues: [] })
  })

  test('rejects active lowcode behavior and node references outside the component subtree', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const external = graph.createNode('FRAME', page.id, { name: 'Outside' })
    const component = graph.createNode('COMPONENT', page.id, { name: 'Remote card' })
    graph.createNode('BUTTON', component.id, {
      name: 'Unsafe button',
      events: {
        onClick: [
          {
            id: 'request',
            kind: 'apiCall',
            method: 'GET',
            url: 'https://api.example.com/data',
            targetName: 'result'
          }
        ]
      },
      prototype: {
        version: 1,
        connections: [
          {
            id: 'navigate-outside',
            trigger: { kind: 'click' },
            action: { kind: 'navigate', targetNodeId: external.id },
            transition: { kind: 'instant' }
          }
        ]
      },
      overrides: { [`${external.id}:opacity`]: 0.5 }
    })
    const published = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'remote-card'
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return

    const result = validateLibraryArtifact(graph, published.manifest)
    expect(result.ok).toBe(false)
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['active-lowcode-behavior', 'external-node-reference'])
    )
  })

  test('validates and remaps PATTERN and INSTANCE_SWAP dependencies inside the subtree', () => {
    const sourceGraph = new SceneGraph()
    const component = sourceGraph.createNode('COMPONENT', sourceGraph.getPages()[0].id, {
      name: 'Dependency card'
    })
    const patternSource = sourceGraph.createNode('FRAME', component.id, { name: 'Pattern source' })
    const swapTarget = sourceGraph.createNode('COMPONENT', component.id, { name: 'Swap target' })
    const definitionOwner = sourceGraph.createNode('COMPONENT', component.id, {
      name: 'Definition owner',
      componentPropertyDefinitions: [
        {
          id: 'swap-property',
          name: 'Icon',
          type: 'INSTANCE_SWAP',
          defaultValue: swapTarget.id
        },
        { id: 'plain-property', name: 'Label', type: 'TEXT', defaultValue: 'Label' }
      ]
    })
    sourceGraph.createNode('COMPONENT', component.id, {
      name: 'Unrelated collision',
      componentPropertyDefinitions: [
        {
          id: 'plain-property',
          name: 'Unrelated swap',
          type: 'INSTANCE_SWAP',
          defaultValue: swapTarget.id
        }
      ]
    })
    const owner = sourceGraph.createNode('INSTANCE', component.id, {
      name: 'Dependency owner',
      componentId: definitionOwner.id,
      fills: [patternFill(patternSource.id)],
      componentPropertyAssignments: {
        'swap-property': swapTarget.id,
        'plain-property': patternSource.id
      },
      overrides: {
        [`${patternSource.id}:componentId`]: swapTarget.id,
        [`${patternSource.id}:sourceComponentId`]: patternSource.id
      }
    })
    const published = publishLibraryComponent(sourceGraph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'dependency-card',
      source: { kind: 'file', ref: './dependency-card.fig' }
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return
    expect(validateLibraryArtifact(sourceGraph, published.manifest)).toEqual({
      ok: true,
      issues: []
    })

    const targetGraph = new SceneGraph()
    targetGraph.createNode('COMPONENT', targetGraph.getPages()[0].id, {
      componentPropertyDefinitions: [
        { id: 'plain-property', name: 'Collision', type: 'INSTANCE_SWAP', defaultValue: '' }
      ]
    })
    const imported = importLibraryComponent({
      sourceGraph,
      targetGraph,
      manifest: published.manifest,
      componentKey: 'dependency-card'
    })
    expect('error' in imported).toBe(false)
    if ('error' in imported) return
    const importedNodes = targetGraph.getChildren(imported.importedNodeId)
    const importedSource = importedNodes.find((node) => node.name === patternSource.name)
    const importedSwap = importedNodes.find((node) => node.name === swapTarget.name)
    const importedDefinitionOwner = importedNodes.find((node) => node.name === definitionOwner.name)
    const importedOwner = importedNodes.find((node) => node.name === owner.name)
    expect(importedOwner?.fills[0]?.sourceNodeId).toBe(importedSource?.id)
    expect(importedDefinitionOwner?.componentPropertyDefinitions[0]?.defaultValue).toBe(
      importedSwap?.id
    )
    expect(importedOwner?.componentPropertyAssignments['swap-property']).toBe(importedSwap?.id)
    expect(importedOwner?.componentPropertyAssignments['plain-property']).toBe(patternSource.id)
    expect(importedOwner?.overrides[`${importedSource?.id}:componentId`]).toBe(importedSwap?.id)
    expect(importedOwner?.overrides[`${importedSource?.id}:sourceComponentId`]).toBe(
      importedSource?.id
    )
  })

  test('rejects external, missing, or non-component paint and INSTANCE_SWAP dependencies', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0]
    const externalFrame = graph.createNode('FRAME', page.id, { name: 'External pattern' })
    const externalComponent = graph.createNode('COMPONENT', page.id, { name: 'External swap' })
    const component = graph.createNode('COMPONENT', page.id, {
      name: 'Unsafe dependencies',
      componentPropertyDefinitions: [
        {
          id: 'external-swap',
          name: 'External',
          type: 'INSTANCE_SWAP',
          defaultValue: externalComponent.id
        },
        {
          id: 'unresolved-swap',
          name: 'Unresolved',
          type: 'INSTANCE_SWAP',
          defaultValue: 'published-library-key'
        }
      ]
    })
    graph.createNode('INSTANCE', component.id, {
      name: 'Unsafe owner',
      componentId: component.id,
      fills: [patternFill(externalFrame.id)],
      componentPropertyAssignments: {
        'external-swap': externalComponent.id,
        'unresolved-swap': 'published-library-key'
      },
      overrides: {
        [`${component.id}:componentId`]: externalComponent.id,
        [`${component.id}:sourceComponentId`]: externalFrame.id
      }
    })
    const published = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'unsafe-dependencies'
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return
    const result = validateLibraryArtifact(graph, published.manifest)
    expect(result.ok).toBe(false)
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['external-node-reference', 'invalid-node-reference'])
    )
  })

  test('finds image assets in geometry and interaction-state paint carriers', () => {
    const graph = new SceneGraph()
    const component = graph.createNode('COMPONENT', graph.getPages()[0].id, {
      name: 'Paint card'
    })
    graph.createNode('RECTANGLE', component.id, {
      fillGeometry: [
        { windingRule: 'NONZERO', commandsBlob: new Uint8Array(), fills: [imageFill('fill-image')] }
      ],
      strokeGeometry: [
        {
          windingRule: 'NONZERO',
          commandsBlob: new Uint8Array(),
          fills: [imageFill('stroke-image')]
        }
      ],
      stateOverrides: { hover: { fills: [imageFill('state-image')] } }
    })
    for (const hash of ['fill-image', 'stroke-image', 'state-image']) {
      graph.images.set(hash, pngBytes())
    }
    const published = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'paint-card'
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return
    expect(validateLibraryArtifact(graph, published.manifest)).toEqual({ ok: true, issues: [] })

    graph.images.delete('stroke-image')
    const missing = validateLibraryArtifact(graph, published.manifest)
    expect(missing.ok).toBe(false)
    expect(missing.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'missing-image', imageHash: 'stroke-image' })
      ])
    )
  })

  test('accepts bounded PNG, JPEG, and WebP images and rejects unsafe image headers or dimensions', () => {
    const graph = new SceneGraph()
    const component = graph.createNode('COMPONENT', graph.getPages()[0].id, {
      name: 'Image card'
    })
    graph.createNode('RECTANGLE', component.id, { fills: [imageFill('remote-image')] })
    const published = publishLibraryComponent(graph, {
      componentId: component.id,
      libraryId: 'design-system',
      componentKey: 'image-card'
    })
    expect('error' in published).toBe(false)
    if ('error' in published) return

    for (const bytes of [pngBytes(10_000, 5_000), jpegBytes(), webpBytes()]) {
      graph.images.set('remote-image', bytes)
      expect(validateLibraryArtifact(graph, published.manifest)).toEqual({ ok: true, issues: [] })
    }

    const rejected: Array<{
      bytes: Uint8Array
      code: 'invalid-image' | 'oversized-image'
    }> = [
      { bytes: new Uint8Array([1, 2, 3]), code: 'invalid-image' },
      { bytes: gifBytes(), code: 'invalid-image' },
      {
        bytes: pngBytes(REMOTE_LIBRARY_IMAGE_LIMITS.maxSide + 1, 1),
        code: 'oversized-image'
      },
      { bytes: pngBytes(10_000, 5_001), code: 'oversized-image' }
    ]
    for (const { bytes, code } of rejected) {
      graph.images.set('remote-image', bytes)
      const result = validateLibraryArtifact(graph, published.manifest)
      expect(result.ok).toBe(false)
      expect(result.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ code, imageHash: 'remote-image' })])
      )
    }
  })
})
