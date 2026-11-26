import { describe, expect, test } from 'bun:test'

import { getTool, runTool, setupToolTest, type ToolResult } from '#core-tests/helpers/tools'
import * as v from 'valibot'

import { flushPendingLayout } from '@open-pencil/core/figma-api'
import { toolJSONSchema } from '@open-pencil/core/tools'
import { expectDefined } from '@open-pencil/test-support/assert'
/** The `render` tool answers with the rendered root and its child IDs. */
interface RenderToolResult extends ToolResult {
  children: string[]
}

describe('create_shape', () => {
  test('creates a frame', () => {
    const { figma } = setupToolTest()
    const tool = getTool('create_shape')
    const result = tool.execute(figma, {
      type: 'FRAME',
      x: 100,
      y: 200,
      width: 300,
      height: 400,
      name: 'Test Frame'
    }) as ToolResult
    expect(result.name).toBe('Test Frame')
    expect(result.type).toBe('FRAME')

    const node = expectDefined(
      figma.getNodeById(expectDefined(result.id, 'created node id')),
      'created node'
    )
    expect(node.x).toBe(100)
    expect(node.y).toBe(200)
    expect(node.width).toBe(300)
    expect(node.height).toBe(400)
  })

  async function createText(size: { width?: number; height?: number }, inAutoLayout = false) {
    const { figma } = setupToolTest()
    const frame = inAutoLayout ? figma.createFrame() : null
    if (frame) frame.layoutMode = 'VERTICAL'
    const parent = frame ? { parent_id: frame.id } : {}
    const args = { type: 'TEXT', x: 0, y: 0, ...size, ...parent }
    const result = (await runTool(figma, 'create_shape', args)) as ToolResult
    const id = expectDefined(result.id, 'created text id')
    return { figma, frame, node: expectDefined(figma.getNodeById(id), 'created text') }
  }

  function setLabel({ figma, node }: Awaited<ReturnType<typeof createText>>, text: string) {
    return runTool(figma, 'set_text', { id: node.id, text })
  }

  const LONG_LABEL = 'A label long enough to take more than one line when it wraps'

  test('text without a size grows with its characters', async () => {
    const created = await createText({})
    expect(created.node.textAutoResize).toBe('WIDTH_AND_HEIGHT')
    await setLabel(created, 'Hi')
    const { width, height } = created.node
    await setLabel(created, LONG_LABEL)
    expect(created.node.textAutoResize).toBe('WIDTH_AND_HEIGHT')
    expect(created.node.width).toBeGreaterThan(width)
    expect(created.node.height).toBe(height)
  })

  test('text given its initial height keeps that height', async () => {
    const { height } = setupToolTest().figma.createText()
    const created = await createText({ width: 80, height })
    expect(created.node.textAutoResize).toBe('NONE')
    await setLabel(created, LONG_LABEL)
    expect(created.node.width).toBe(80)
    expect(created.node.height).toBe(height)
  })

  test('text with only a width wraps in it', async () => {
    const created = await createText({ width: 120 })
    expect(created.node.textAutoResize).toBe('HEIGHT')
    await setLabel(created, 'Hi')
    const { height } = created.node
    await setLabel(created, LONG_LABEL)
    expect(created.node.width).toBe(120)
    expect(created.node.height).toBeGreaterThan(height)
  })

  test('text with a width and a height keeps both', async () => {
    const created = await createText({ width: 120, height: 30 })
    await setLabel(created, LONG_LABEL)
    expect(created.node.textAutoResize).toBe('NONE')
    expect([created.node.width, created.node.height]).toEqual([120, 30])
  })

  test('text without a size stays auto width in an auto layout frame', async () => {
    const created = await createText({}, true)
    await setLabel(created, 'Hi')
    expect(created.node.parent?.id).toBe(expectDefined(created.frame, 'parent frame').id)
    expect(created.node.textAutoResize).toBe('WIDTH_AND_HEIGHT')
    expect(created.node.width).toBeLessThan(100)
  })

  test.each([
    [{ type: 'TEXT', height: 30 }, 'width'],
    [{ type: 'RECTANGLE', height: 30 }, 'width'],
    [{ type: 'FRAME', width: 30 }, 'height'],
    [{ type: 'LINE' }, 'width']
  ])('refuses %j, naming the missing size, and creates nothing', (args, missing) => {
    const { figma } = setupToolTest()
    const result = getTool('create_shape').execute(figma, { x: 0, y: 0, ...args })
    expect(result).toMatchObject({ error: expect.stringContaining(`needs a ${missing}`) })
    expect(figma.currentPage.children).toHaveLength(0)
  })

  test('names every supported node type in the tool description', () => {
    const tool = getTool('create_shape')
    const property = toolJSONSchema(tool.input, { typeMode: 'input' }).properties?.type
    const supportedTypes = v.parse(
      v.array(v.string()),
      typeof property === 'object' ? property.enum : undefined
    )

    expect(supportedTypes.length).toBeGreaterThan(0)
    expect(supportedTypes.filter((type) => !tool.description.includes(type))).toEqual([])
  })

  test('creates nested inside parent', () => {
    const { figma } = setupToolTest()
    const tool = getTool('create_shape')
    const parent = tool.execute(figma, {
      type: 'FRAME',
      x: 0,
      y: 0,
      width: 500,
      height: 500,
      name: 'Parent'
    }) as ToolResult
    const child = tool.execute(figma, {
      type: 'RECTANGLE',
      x: 10,
      y: 10,
      width: 50,
      height: 50,
      parent_id: parent.id
    }) as ToolResult

    const parentNode = expectDefined(
      figma.getNodeById(expectDefined(parent.id, 'created parent id')),
      'created parent node'
    )
    expect(parentNode.children.some((c) => c.id === child.id)).toBe(true)
  })
})

describe('combine_as_variants', () => {
  test('rejects components from different parents', () => {
    const { figma } = setupToolTest()
    const firstParent = figma.createFrame()
    const secondParent = figma.createFrame()
    const first = figma.createComponent()
    const second = figma.createComponent()
    firstParent.appendChild(first)
    secondParent.appendChild(second)

    const result = getTool('combine_as_variants').execute(figma, {
      ids: [first.id, second.id]
    }) as ToolResult

    expect(result.error).toBe('combineAsVariants requires components to share a parent')
    expect(first.parent?.id).toBe(firstParent.id)
    expect(second.parent?.id).toBe(secondParent.id)
  })
})

describe('render', () => {
  test('renders JSX string', async () => {
    const { figma } = setupToolTest()
    const tool = getTool('render')
    const result = (await tool.execute(figma, {
      jsx: '<Frame name="Card" w={200} h={100} bg="#FFF"><Text>Hello</Text></Frame>'
    })) as RenderToolResult
    expect(result.name).toBe('Card')
    expect(result.type).toBe('FRAME')
    expect(result.children.length).toBeGreaterThan(0)
  })

  test('returns JSX warnings', async () => {
    const { figma } = setupToolTest()
    const tool = getTool('render')
    const result = (await tool.execute(figma, {
      jsx: '<Frame name="Card" w={200} h={100} mt={8} />'
    })) as ToolResult
    expect(result.warnings).toEqual(['Unsupported prop "mt" on <frame> is ignored.'])
  })

  test('rejects missing and non-container parents before creating roots', async () => {
    const { figma } = setupToolTest()
    const tool = getTool('render')
    const shapeParent = figma.createRectangle()
    const beforeIds = figma.currentPage.children.map((node) => node.id)

    await expect(
      tool.execute(figma, { parent_id: 'missing', jsx: '<Rectangle name="Orphan" />' })
    ).rejects.toThrow('Render parent "missing" not found')
    await expect(
      tool.execute(figma, {
        parent_id: shapeParent.id,
        jsx: '<Rectangle name="Invalid child" />'
      })
    ).rejects.toThrow('cannot contain children')

    expect(figma.currentPage.children.map((node) => node.id)).toEqual(beforeIds)
    expect(figma.currentPage.findAll((node) => node.name === 'Orphan')).toHaveLength(0)
    expect(figma.currentPage.findAll((node) => node.name === 'Invalid child')).toHaveLength(0)
  })

  test('rejects a missing replacement instead of silently appending the result', async () => {
    const { figma } = setupToolTest()
    const beforeIds = figma.currentPage.children.map((node) => node.id)

    await expect(
      getTool('render').execute(figma, {
        replace_id: 'missing',
        jsx: '<Rectangle name="Must not append" />'
      })
    ).rejects.toThrow('Replace target "missing" not found')

    expect(figma.currentPage.children.map((node) => node.id)).toEqual(beforeIds)
  })

  test('inserts every fragment root as one contiguous block', async () => {
    const { figma, graph } = setupToolTest()
    const before = figma.createRectangle()
    const after = figma.createRectangle()

    const result = (await getTool('render').execute(figma, {
      insert_index: 1,
      jsx: '<><Rectangle name="First root" /><Rectangle name="Second root" /></>'
    })) as ToolResult
    const siblings = result.siblings as Array<{ id: string; index: number }>

    expect<unknown>(graph.getNode(figma.currentPage.id)?.childIds).toEqual([
      before.id,
      result.id,
      siblings[0]?.id,
      after.id
    ])
    expect(result.index).toBe(1)
    expect<unknown>(siblings).toEqual([
      { id: siblings[0]?.id, name: 'Second root', type: 'RECTANGLE', index: 2 }
    ])
  })

  test('replaces one target with the complete fragment and ignores explicit placement', async () => {
    const { figma, graph } = setupToolTest()
    const target = figma.createRectangle()
    const after = figma.createRectangle()
    const ignoredParent = figma.createFrame()

    const result = (await getTool('render').execute(figma, {
      replace_id: target.id,
      parent_id: ignoredParent.id,
      insert_index: 99,
      jsx: '<><Rectangle name="Replacement A" /><Rectangle name="Replacement B" /></>'
    })) as ToolResult
    const siblings = result.siblings as Array<{ id: string; index: number }>

    expect(result.id).toBe(target.id)
    expect(graph.getNode(target.id)?.name).toBe('Replacement A')
    expect<unknown>(graph.getNode(figma.currentPage.id)?.childIds).toEqual([
      result.id,
      siblings[0]?.id,
      after.id,
      ignoredParent.id
    ])
    expect(result).toMatchObject({
      parent_id: figma.currentPage.id,
      index: 0,
      replaced_id: target.id
    })
    expect(siblings[0]?.index).toBe(1)
    expect(graph.getNode(ignoredParent.id)?.childIds).toEqual([])
  })

  test('defers render layout when the host owns the post-tool pass', async () => {
    const { figma, graph } = setupToolTest()
    const tool = getTool('render')
    const result = (await tool.execute(
      figma,
      {
        jsx: '<Frame name="Deferred" flex="row" p={24}><Rectangle name="Child" w={20} h={20} /></Frame>'
      },
      { deferLayout: true }
    )) as ToolResult
    const childId = expectDefined((result.children as string[])[0], 'rendered child id')
    const child = expectDefined(graph.getNode(childId), 'rendered child')

    expect(child.x).toBe(0)
    expect(child.y).toBe(0)
    // Script-visible geometry reads flush the API's pending layout by design.
    flushPendingLayout(graph)
    expect([child.x, child.y]).toEqual([24, 24])
  })

  test('accepts SVG markup attributes without hiding invalid root props', async () => {
    const { figma } = setupToolTest()
    const render = getTool('render')
    const valid = (await render.execute(figma, {
      jsx: '<svg name="Boat" viewBox="0 0 640 700" size={600}><path d="M380 40 L380 560" stroke="#021A3B" stroke-width="6" fill="none" /></svg>'
    })) as ToolResult
    const invalid = (await render.execute(figma, {
      jsx: '<svg viewBox="0 0 1 1" mt={8}><path d="M0 0 L1 1" /></svg>'
    })) as ToolResult

    expect(valid.warnings).toBeUndefined()
    expect(invalid.warnings).toEqual(['Unsupported prop "mt" on <svg> is ignored.'])
  })

  test('get_node exposes text style fields', async () => {
    const { figma } = setupToolTest()
    const render = getTool('render')
    const card = (await render.execute(figma, {
      jsx: '<Frame name="Card" w={200} h={100}><Text name="Title" size={24} weight={700} font="Inter" color="#111" textAlign="center">Hello</Text></Frame>'
    })) as ToolResult
    const textId = (card.children as string[])[0]
    const getNode = getTool('get_node')
    const result = (await getNode.execute(figma, { id: textId, depth: 0 })) as ToolResult

    expect(result.characters).toBe('Hello')
    expect(result.fontFamily).toBe('Inter')
    expect(result.fontSize).toBe(24)
    expect(result.fontWeight).toBe(700)
    expect(result.textAlignHorizontal).toBe('CENTER')
  })
})

describe('create_instance', () => {
  test('creates directly inside the requested parent at the requested index', () => {
    const { figma } = setupToolTest()
    const component = figma.createComponent()
    component.name = 'Card'
    const parent = figma.createFrame()
    const before = figma.createRectangle()
    const after = figma.createRectangle()
    parent.appendChild(before)
    parent.appendChild(after)

    const result = getTool('create_instance').execute(figma, {
      component_id: component.id,
      parent_id: parent.id,
      insert_index: 1,
      x: 24,
      y: 32
    }) as ToolResult

    expect<unknown>(parent.children.map((child) => child.id)).toEqual([
      before.id,
      result.id,
      after.id
    ])
    const instance = expectDefined(
      figma.getNodeById(expectDefined(result.id, 'created instance id')),
      'created instance'
    )
    expect(instance.x).toBe(24)
    expect(instance.y).toBe(32)
    expect(result).toMatchObject({ parent_id: parent.id, index: 1 })
  })

  test('validates the parent before creating an instance', () => {
    const { figma } = setupToolTest()
    const component = figma.createComponent()
    const beforeCount = figma.currentPage.children.length

    const result = getTool('create_instance').execute(figma, {
      component_id: component.id,
      parent_id: 'missing'
    }) as ToolResult

    expect(result.error).toContain('missing')
    expect(figma.currentPage.children).toHaveLength(beforeCount)
  })

  test('rejects a component master as the parent of its own instance', () => {
    const { figma, graph } = setupToolTest()
    const component = figma.createComponent()

    const result = getTool('create_instance').execute(figma, {
      component_id: component.id,
      parent_id: component.id
    }) as ToolResult

    expect(result.error).toContain('component/instance reference cycle')
    expect(graph.getNode(component.id)?.childIds).toEqual([])
    expect(graph.getInstances(component.id)).toEqual([])
  })

  test('rejects a transitive component reference cycle before creating an instance', () => {
    const { figma, graph } = setupToolTest()
    const componentA = figma.createComponent()
    componentA.name = 'A'
    const componentB = figma.createComponent()
    componentB.name = 'B'
    const bInsideA = graph.createInstance(componentB.id, componentA.id)
    expect(bInsideA).toBeDefined()
    const beforeBChildren = [...(graph.getNode(componentB.id)?.childIds ?? [])]

    const result = getTool('create_instance').execute(figma, {
      component_id: componentA.id,
      parent_id: componentB.id
    }) as ToolResult

    expect(result.error).toContain('component/instance reference cycle')
    expect(graph.getNode(componentB.id)?.childIds).toEqual(beforeBChildren)
    expect(graph.getInstances(componentA.id)).toEqual([])
  })
})

describe('create_vector', () => {
  test('creates tightly bounded curved geometry from SVG path data', () => {
    const { figma, graph } = setupToolTest()
    const result = getTool('create_vector').execute(figma, {
      x: 100,
      y: 200,
      name: 'Curved outline',
      path: 'M10 20 C20 20 30 40 40 40 L10 40 Z'
    }) as ToolResult
    const node = expectDefined(
      graph.getNode(expectDefined(result.id, 'created vector id')),
      'created vector'
    )
    const network = expectDefined(node.vectorNetwork, 'SVG vector network')

    expect({ x: node.x, y: node.y, width: node.width, height: node.height }).toEqual({
      x: 100,
      y: 200,
      width: 30,
      height: 20
    })
    expect(network.vertices).toEqual([
      { x: 0, y: 0 },
      { x: 30, y: 20 },
      { x: 0, y: 20 }
    ])
    expect(network.segments[0]?.tangentStart).toEqual({ x: 10, y: 0 })
    expect(network.segments[0]?.tangentEnd).toEqual({ x: -10, y: 0 })
    expect(network.regions).toEqual([{ windingRule: 'NONZERO', loops: [[0, 1, 2]] }])
  })

  test('preserves complete VectorNetwork JSON topology', () => {
    const { figma, graph } = setupToolTest()
    const result = getTool('create_vector').execute(figma, {
      x: 0,
      y: 0,
      path: JSON.stringify({
        vertices: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 0, y: 10 }
        ],
        segments: [
          { start: 0, end: 1, tangentStart: { x: 1, y: 0 }, tangentEnd: { x: -1, y: 0 } },
          { start: 1, end: 2 },
          { start: 2, end: 0 }
        ],
        regions: [{ windingRule: 'EVENODD', loops: [[0, 1, 2]] }]
      })
    }) as ToolResult
    const node = expectDefined(
      graph.getNode(expectDefined(result.id, 'created vector id')),
      'created vector'
    )

    expect(node.vectorNetwork).toEqual({
      vertices: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 10 }
      ],
      segments: [
        {
          start: 0,
          end: 1,
          tangentStart: { x: 1, y: 0 },
          tangentEnd: { x: -1, y: 0 }
        },
        { start: 1, end: 2, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } },
        { start: 2, end: 0, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }
      ],
      regions: [{ windingRule: 'EVENODD', loops: [[0, 1, 2]] }]
    })
  })

  test('rejects invalid supplied paths before creating a node', () => {
    const { figma, graph } = setupToolTest()
    const tool = getTool('create_vector')
    const before = graph.nodes.size

    for (const path of ['', 'not a path', 'null', 'M0 0 L', 'M0 0 L0 0']) {
      const result = tool.execute(figma, { x: 0, y: 0, name: 'Ghost', path }) as ToolResult
      expect(result.error).toBeDefined()
      expect(graph.nodes.size).toBe(before)
    }
  })
})
