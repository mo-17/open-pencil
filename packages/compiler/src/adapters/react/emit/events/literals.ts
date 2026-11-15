/** Build a `{ k: v, ... }` object-literal string from the entries whose value is
 *  defined, or '' when none are. Shared by the toast / confirm option emitters
 *  (Phase 3 §10 v5) so the two stay clone-free. Values are pre-serialized. */
export function objectLiteral(entries: readonly [string, string | undefined][]): string {
  const present = entries.filter((e): e is [string, string] => e[1] !== undefined)
  if (present.length === 0) return ''
  return `{ ${present.map(([k, v]) => `${k}: ${v}`).join(', ')} }`
}
