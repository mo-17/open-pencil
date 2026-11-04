import type { EditorContext } from '#core/editor/types'
import { resolveEditorProfile } from '#core/editor/views'

import { createSelectionPresentation, isPresentedNode } from './presentation'

export function createSelectionContainerActions(ctx: EditorContext) {
  function validateEnteredContainer() {
    const enteredId = ctx.state.enteredContainerId
    if (!enteredId) return
    const node = ctx.graph.getNode(enteredId)
    if (
      !node ||
      !isPresentedNode(
        ctx.graph,
        node,
        createSelectionPresentation(ctx.graph, ctx.state.contentEdit?.rootId, ctx.state.tabsPreview)
      )
    ) {
      ctx.state.enteredContainerId = ctx.state.contentEdit?.rootId ?? null
    }
  }

  function enterContainer(id: string) {
    if (!ctx.state.contentEdit && !ctx.state.tabsPreview) {
      ctx.state.enteredContainerId = id
      return
    }
    const node = ctx.graph.getNode(id)
    if (
      !node ||
      !isPresentedNode(
        ctx.graph,
        node,
        createSelectionPresentation(ctx.graph, ctx.state.contentEdit?.rootId, ctx.state.tabsPreview)
      )
    )
      return
    ctx.state.enteredContainerId = id
  }

  function exitContainer() {
    const entered = ctx.state.enteredContainerId
    if (!entered || entered === ctx.state.contentEdit?.rootId) return
    const node = ctx.graph.getNode(entered)
    const parentId = node?.parentId
    if (parentId && parentId !== ctx.state.currentPageId) {
      ctx.state.enteredContainerId = parentId
    } else {
      ctx.state.enteredContainerId = ctx.state.contentEdit?.rootId ?? null
    }
    ctx.setSelectedIds(new Set(entered ? [entered] : []))
  }

  /**
   * Enters the container a click reached the layer through, as a double-click would have: its
   * parent, unless that is the page or a container a click looks into by itself (a top-level
   * frame in a design, a section, a component set), which is never entered.
   */
  function enterContainerOf(nodeId: string) {
    const parentId = ctx.graph.getNode(nodeId)?.parentId ?? null
    const { framesOpen } = resolveEditorProfile(ctx.state)
    const entered =
      parentId &&
      parentId !== ctx.state.currentPageId &&
      !ctx.graph.isOpenContainer(parentId, framesOpen)
    ctx.state.enteredContainerId = entered ? parentId : (ctx.state.contentEdit?.rootId ?? null)
  }

  /** Leaves every entered container; a press on nothing lands on the page, as in Figma. */
  function exitContainers() {
    ctx.state.enteredContainerId = ctx.state.contentEdit?.rootId ?? null
  }

  return {
    validateEnteredContainer,
    enterContainer,
    enterContainerOf,
    exitContainer,
    exitContainers
  }
}
