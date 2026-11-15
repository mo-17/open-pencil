import type { Effect, Fill, Stroke } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { makeSceneGraph } from '@open-pencil/test-support/scene'

export function addThemeVariables() {
  const graph = makeSceneGraph()
  graph.addCollection({
    id: 'col-theme',
    name: 'Brand Theme',
    modes: [
      { modeId: 'light', name: 'Light' },
      { modeId: 'dark', name: 'Dark' }
    ],
    defaultModeId: 'light',
    variableIds: ['var-primary', 'var-radius', 'var-alias', 'var-opacity']
  })
  graph.addVariable({
    id: 'var-primary',
    name: 'color/primary',
    type: 'COLOR',
    collectionId: 'col-theme',
    valuesByMode: {
      light: { r: 0.2, g: 0.4, b: 0.8, a: 1 } satisfies Color,
      dark: { r: 0.8, g: 0.9, b: 1, a: 1 } satisfies Color
    },
    description: '',
    hiddenFromPublishing: false
  })
  graph.addVariable({
    id: 'var-radius',
    name: 'radius/base',
    type: 'FLOAT',
    collectionId: 'col-theme',
    valuesByMode: { light: 8, dark: 10 },
    description: '',
    hiddenFromPublishing: false
  })
  graph.addVariable({
    id: 'var-alias',
    name: 'color/accent',
    type: 'COLOR',
    collectionId: 'col-theme',
    valuesByMode: {
      light: { aliasId: 'var-primary' },
      dark: { aliasId: 'var-primary' }
    },
    description: '',
    hiddenFromPublishing: false
  })
  graph.addVariable({
    id: 'var-opacity',
    name: 'opacity/muted',
    type: 'FLOAT',
    collectionId: 'col-theme',
    valuesByMode: { light: 0.48, dark: 0.72 },
    description: '',
    hiddenFromPublishing: false
  })
  return graph
}

export function addColorOnlyThemeVariables() {
  const graph = makeSceneGraph()
  graph.addCollection({
    id: 'col-theme',
    name: 'Brand Theme',
    modes: [{ modeId: 'light', name: 'Light' }],
    defaultModeId: 'light',
    variableIds: ['var-primary']
  })
  graph.addVariable({
    id: 'var-primary',
    name: 'color/primary',
    type: 'COLOR',
    collectionId: 'col-theme',
    valuesByMode: {
      light: { r: 0.2, g: 0.4, b: 0.8, a: 1 } satisfies Color
    },
    description: '',
    hiddenFromPublishing: false
  })
  return graph
}

export function addCrossCollectionAliasThemeVariables() {
  const graph = makeSceneGraph()
  graph.addCollection({
    id: 'col-palette',
    name: 'Palette',
    modes: [
      { modeId: 'palette-light', name: 'Light' },
      { modeId: 'palette-dark', name: 'Dark' }
    ],
    defaultModeId: 'palette-light',
    variableIds: ['var-palette-primary']
  })
  graph.addVariable({
    id: 'var-palette-primary',
    name: 'primary',
    type: 'COLOR',
    collectionId: 'col-palette',
    valuesByMode: {
      'palette-light': { r: 0.2, g: 0.4, b: 0.8, a: 1 } satisfies Color,
      'palette-dark': { r: 0.8, g: 0.9, b: 1, a: 1 } satisfies Color
    },
    description: '',
    hiddenFromPublishing: false
  })
  graph.addCollection({
    id: 'col-semantic',
    name: 'Semantic',
    modes: [
      { modeId: 'semantic-light', name: 'Light' },
      { modeId: 'semantic-dark', name: 'Dark' }
    ],
    defaultModeId: 'semantic-light',
    variableIds: ['var-semantic-accent']
  })
  graph.addVariable({
    id: 'var-semantic-accent',
    name: 'color/accent',
    type: 'COLOR',
    collectionId: 'col-semantic',
    valuesByMode: {
      'semantic-light': { aliasId: 'var-palette-primary' },
      'semantic-dark': { aliasId: 'var-palette-primary' }
    },
    description: '',
    hiddenFromPublishing: false
  })
  return graph
}

export function solidFill(color: Color, opacity = 1): Fill {
  return { type: 'SOLID', color, opacity, visible: true }
}

export function solidStroke(
  color: Color,
  opacity = 1,
  options: Partial<Pick<Stroke, 'weight' | 'align'>> = {}
): Stroke {
  return {
    color,
    opacity,
    visible: true,
    weight: options.weight ?? 2,
    align: options.align ?? 'INSIDE'
  }
}

export function dropShadow(): Effect {
  return {
    type: 'DROP_SHADOW',
    color: { r: 0, g: 0, b: 0, a: 0.2 },
    offset: { x: 0, y: 2 },
    radius: 8,
    spread: 0,
    visible: true
  }
}
