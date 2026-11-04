export function adminElement<Type extends HTMLElement>(
  selector: string,
  type: new () => Type
): Type {
  const node = document.querySelector(selector)
  if (!(node instanceof type)) throw new Error('后台页面加载不完整。')
  return node
}
