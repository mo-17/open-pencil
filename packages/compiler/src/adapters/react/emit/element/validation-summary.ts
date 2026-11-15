import { VALIDATION_ERROR_CLASS } from '#compiler/adapters/react/lowcode/validation'

import { escapeJSXText } from './literals'

/** §19 follow-up: opt-in FORM-level aggregate over the same field errors used
 *  by the per-field messages. The individual fields remain the source of truth;
 *  this only improves submit-time scanability. */
export function emitValidationSummary(
  keys: readonly string[],
  title: string,
  indent: number,
  mountedOnly = false
): string {
  const pad = '  '.repeat(indent)
  const innerPad = '  '.repeat(indent + 1)
  const itemPad = '  '.repeat(indent + 2)
  const ids = keys.map((k) => JSON.stringify(k)).join(', ')
  if (mountedOnly) {
    return `${pad}<__OpenPencilMountedValidationSummary fieldKeys={[${ids}]} errors={__fieldErrors} title={${JSON.stringify(title)}} />`
  }
  return [
    `${pad}{[${ids}].some((id) => __fieldErrors[id]) && (`,
    `${innerPad}<div className="${VALIDATION_ERROR_CLASS}" role="alert">`,
    `${itemPad}<p>${escapeJSXText(title)}</p>`,
    `${itemPad}<ul>`,
    `${itemPad}  {[${ids}].filter((id) => __fieldErrors[id]).map((id) => (`,
    `${itemPad}    <li key={id}>{__fieldErrors[id]}</li>`,
    `${itemPad}  ))}`,
    `${itemPad}</ul>`,
    `${innerPad}</div>`,
    `${pad})}`
  ].join('\n')
}
