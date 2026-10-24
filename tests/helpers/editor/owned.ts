import { createEditor, type Editor } from '@open-pencil/core'

const editors = new Set<Editor>()

/** Large application fixtures own their editors until their test file has finished. */
export function createOwnedEditor(options?: Parameters<typeof createEditor>[0]): Editor {
  const editor = createEditor(options)
  editors.add(editor)
  return editor
}

export function disposeOwnedEditors(): void {
  if (editors.size === 0) return
  for (const editor of editors) {
    editor.dispose()
    editor.releaseGraphResources()
  }
  editors.clear()
  Bun.gc(true)
}
