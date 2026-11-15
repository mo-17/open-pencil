/** Keep object-valued built-ins stable across renders while retaining first reference order. */
export function reactiveDependencies(references: Iterable<string>): string[] {
  return Array.from(new Set(references), (ref) =>
    ref.startsWith('$') ? `JSON.stringify(${ref})` : ref
  )
}
