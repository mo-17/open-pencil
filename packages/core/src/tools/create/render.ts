import * as v from 'valibot'

import {
  finishRenderPlacement,
  renderPlacementSiblings,
  resolveRenderPlacement
} from '#core/design-jsx/placement'
import { graphOf } from '#core/figma-api/graph'
import { prepareSlotInsertion } from '#core/figma-api/slots'
import { computeAllLayoutsAsync } from '#core/layout'
import { defineTool, layoutPosition, toolNumber } from '#core/tools/schema'

export const render = defineTool({
  name: 'render',

  description:
    'Render JSX to design nodes, including real lowcode BUTTON/INPUT/SELECT/CHECKBOX/FORM/LIST/RADIO/TEXTAREA/DATEPICKER/SWITCH nodes through the matching PascalCase tags. Never use a Frame as a functional-control substitute. Lowcode tags accept direct control props plus a validated interactiveProps object; BUTTON/INPUT/TEXTAREA accept textColor and INPUT/TEXTAREA also accept placeholderColor as #RRGGBB values. Draw a custom shape with <Vector d="M2 12 L22 12" stroke="#000" />; inline <svg> is for copied artwork and excludes text. Supports inline SVG paths, including open stroked paths: <svg viewBox="0 0 24 24" size={24}><path d="M2 12 L22 12" stroke="#000" fill="none" /></svg>. Use update_lowcode_node after render for bindings/events. Use replace_id to replace a placeholder or edit matching layers in place. keepChildren preserves children when editing a layer from get_jsx. A JSX fragment inserts every root at the original sibling index. replace_id takes precedence over parent_id/insert_index. Example: <Form flex="col" gap={12}><Input placeholder="Email" textColor="#111827" placeholderColor="#6B7280" /><Button textColor="#F9FAFB">Submit</Button></Form>',
  execution: { kind: 'async', mutation: 'document' },
  input: v.strictObject({
    replace_id: v.optional(
      v.pipe(v.string(), v.description('Node ID to replace or edit in place'))
    ),
    parent_id: v.optional(v.pipe(v.string(), v.description('Parent node ID to render into'))),
    insert_index: v.optional(
      toolNumber(
        v.pipe(
          v.number(),
          v.description('Position among siblings (0 = first child). Omit to append at end.')
        )
      )
    ),
    x: v.optional(layoutPosition('X position of the root node')),
    y: v.optional(layoutPosition('Y position of the root node')),
    jsx: v.pipe(v.string(), v.description('JSX string to render'))
  }),
  execute: async (figma, args, context) => {
    const { designJSXRenderer } = await graphOf(figma).waitOutsideEdit(import('#core/design-jsx'))
    const { renderJSX } = designJSXRenderer(figma.icons)

    const placement = resolveRenderPlacement(graphOf(figma), args, figma.currentPageId)
    prepareSlotInsertion(graphOf(figma), placement.parentId, 'render')

    const rendered = await renderJSX(graphOf(figma), args.jsx, {
      ...placement,
      signal: context?.signal,
      layout: false
    })
    const results = finishRenderPlacement(graphOf(figma), rendered, placement, false)
    const result = results[0]
    const parent = graphOf(figma).getNode(placement.parentId)
    const indices = results.map((node) => parent?.childIds.indexOf(node.id) ?? -1)
    if (context?.deferLayout !== true) {
      await computeAllLayoutsAsync(graphOf(figma), placement.pageId, context?.signal)
    }
    const siblings = renderPlacementSiblings(results, {
      parentId: placement.parentId,
      index: indices[0] ?? -1,
      indices
    })
    return {
      id: result.id,
      name: result.name,
      type: result.type,
      children: result.childIds,
      parent_id: placement.parentId,
      index: indices[0],
      ...(placement.replaceId ? { replaced_id: placement.replaceId } : {}),
      ...(result.warnings ? { warnings: result.warnings } : {}),
      ...(siblings.length > 0 ? { siblings } : {})
    }
  }
})
