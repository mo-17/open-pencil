import { uniq } from 'es-toolkit/array'

import type { SceneGraph } from '@open-pencil/scene-graph'

import { throwIfAborted, yieldToHost } from './async-work'
import { elementProps, elementSchema } from './elements'
import { ENUM_PROPS } from './enums'
import * as React from './mini-react'
import { componentPropNames, type RenderResult, renderRoots, renderTree } from './renderer'
import { parseSafeDesignJSX } from './safe-render'
import { elementPropWarnings } from './schema'
import type { DesignJSXServices } from './services'
import { TEXT_CONTENT_NAMES } from './text-content'
import { isTreeNode, resolveToTreeAsync, type TreeNode } from './tree'
import type { RenderOptions as RenderJSXOptions } from './types'

const JSX_RENDER_ABORT_MESSAGE = 'JSX render cancelled'

function stripHTMLComments(jsxString: string): string {
  return jsxString.replace(/<!--[\s\S]*?-->/g, '')
}

async function unsupportedPropWarnings(
  graph: SceneGraph,
  tree: TreeNode,
  signal?: AbortSignal
): Promise<string[]> {
  const warnings: string[] = []
  const pending = [tree]
  let work = 0
  while (pending.length > 0) {
    throwIfAborted(signal, JSX_RENDER_ABORT_MESSAGE)
    const current = pending.pop()
    if (!current) continue
    const supported = elementProps(current.type)
    const schema = elementSchema(current.type)
    if (schema)
      warnings.push(
        ...elementPropWarnings(
          schema,
          current.props,
          TEXT_CONTENT_NAMES[current.type] ?? current.type
        )
      )
    const properties = componentPropNames(graph, current.props)
    for (const [key, value] of Object.entries(current.props)) {
      if (!supported.has(key) && !properties.includes(key)) {
        const element = TEXT_CONTENT_NAMES[current.type] ?? current.type
        warnings.push(`Unsupported prop "${key}" on <${element}> is ignored.`)
      }
      const values = ENUM_PROPS[key]
      if (values && typeof value === 'string' && values.parse(value) === undefined)
        warnings.push(
          `Unknown ${key} "${value}" on <${current.type}> is ignored; expected ${values.names.join(', ')}.`
        )
    }

    // SVG descendants are parsed as markup by renderSVGNode rather than as
    // Design JSX nodes. Only the SVG root participates in prop diagnostics.
    if (current.type !== 'svg') {
      for (let index = current.children.length - 1; index >= 0; index--) {
        const child = current.children[index]
        if (isTreeNode(child)) pending.push(child)
      }
    }
    if (++work % 32 === 0) await yieldToHost(signal, JSX_RENDER_ABORT_MESSAGE)
  }
  throwIfAborted(signal, JSX_RENDER_ABORT_MESSAGE)
  return warnings
}

/**
 * Build a component function from the approved declarative JSX expressions.
 * Works in both Node/Bun and the browser (no native bindings).
 */
export function buildComponent(jsxString: string, warnings: string[] = []): React.ComponentType {
  const trimmed = stripHTMLComments(jsxString).trim()
  const value = parseSafeDesignJSX(trimmed, warnings)
  return () => value as React.ReactNode
}

/**
 * Render a JSX string into the scene graph.
 * Works in both Node/Bun and the browser.
 */
async function renderJSX<Artwork>(
  services: DesignJSXServices<Artwork>,
  graph: SceneGraph,
  jsxString: string,
  options?: RenderJSXOptions
): Promise<RenderResult[]> {
  throwIfAborted(options?.signal, JSX_RENDER_ABORT_MESSAGE)
  const helperWarnings: string[] = []
  const Component = buildComponent(jsxString, helperWarnings)
  throwIfAborted(options?.signal, JSX_RENDER_ABORT_MESSAGE)
  const element = React.createElement(Component, null)
  throwIfAborted(options?.signal, JSX_RENDER_ABORT_MESSAGE)
  const tree = await resolveToTreeAsync(element, { signal: options?.signal })
  throwIfAborted(options?.signal, JSX_RENDER_ABORT_MESSAGE)

  if (!tree) {
    throw new Error('JSX must return a Figma element (Frame, Text, etc)')
  }

  const results = await renderRoots(services, graph, tree, options)
  // After rendering, so an instance's component set drawn in the same JSX names its variants.
  // A helper called in a loop reports each ignored option once.
  // Prop warnings come first, then the render's own, such as a connector end naming no layer.
  const warnings = uniq([
    ...(await unsupportedPropWarnings(graph, tree, options?.signal)),
    ...helperWarnings,
    ...(results[0].warnings ?? [])
  ])
  if (warnings.length > 0) results[0].warnings = warnings
  return results
}

/**
 * A Design JSX renderer bound to an engine. Rendering needs `services` for icons, inline
 * SVG, and layout; OpenPencil's engine provides them through `@open-pencil/core/design-jsx`.
 */
export function createDesignJSXRenderer<Artwork>(services: DesignJSXServices<Artwork>) {
  return {
    /** Render a Design JSX string into the graph, one result per top-level element. */
    renderJSX: (graph: SceneGraph, jsxString: string, options?: RenderJSXOptions) =>
      renderJSX(services, graph, jsxString, options),
    /** Render a tree built with the element functions into the graph. */
    renderTree: (graph: SceneGraph, tree: TreeNode, options?: RenderJSXOptions) =>
      renderTree(services, graph, tree, options)
  }
}

export type DesignJSXRenderer = ReturnType<typeof createDesignJSXRenderer>
