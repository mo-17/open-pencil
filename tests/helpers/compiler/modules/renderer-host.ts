interface RendererHost<Node> {
  text: string
  parent: Node | null
  children: Node[]
}

export function rendererHostOperations<Node extends RendererHost<Node>>() {
  function remove(node: Node) {
    if (node.parent) {
      const index = node.parent.children.indexOf(node)
      if (index !== -1) node.parent.children.splice(index, 1)
    }
    node.parent = null
  }

  function insert(node: Node, parent: Node, anchor?: Node | null) {
    remove(node)
    node.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    if (index < 0) parent.children.push(node)
    else parent.children.splice(index, 0, node)
  }

  function setText(node: Node, text: string) {
    node.text = text
  }

  return {
    remove,
    insert,
    setText,
    setElementText: setText,
    parentNode: (node: Node) => node.parent,
    nextSibling: (node: Node) =>
      node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null
  }
}
