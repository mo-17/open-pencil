import { expect, test } from 'bun:test'
import { runInNewContext } from 'node:vm'

import { emitEventHandler } from '#compiler/adapters/react/emit/event'
import type { IRStateDecl, ValueUpdateMode } from '#compiler/ir/types'

import { parseExpression } from '@open-pencil/lowcode'

const cases: { type: IRStateDecl['type']; accepted: unknown; rejected: unknown }[] = [
  { type: 'string', accepted: 'Customer', rejected: 42 },
  { type: 'number', accepted: 42, rejected: '42' },
  { type: 'boolean', accepted: false, rejected: 'false' },
  { type: 'array', accepted: ['customer'], rejected: { customer: true } },
  { type: 'object', accepted: { customer: true }, rejected: ['customer'] }
]

for (const mode of ['absolute', 'functional'] as const satisfies readonly ValueUpdateMode[])
  test.each(cases)(
    `${mode} $type state rejects incompatible record values without mutation`,
    ({ type, accepted, rejected }) => {
      const parsed = parseExpression(
        mode === 'functional' ? 'prev ? record.value : record.value' : 'record.value'
      )
      if (!parsed.ok) throw new Error('Invalid fixture expression')
      const source = emitEventHandler([
        {
          kind: 'setState',
          stateName: 'destination',
          validatedType: type,
          mode,
          ast: parsed.ast,
          references: ['record']
        }
      ])
      const javascript = new Bun.Transpiler({ loader: 'ts' }).transformSync(`(${source})()`)
      let current: unknown
      const update = (value: unknown) =>
        runInNewContext(javascript, {
          Object,
          Array,
          record: { value },
          setDestination(next: unknown) {
            current = typeof next === 'function' ? Reflect.apply(next, undefined, [current]) : next
          }
        })
      update(accepted)
      expect(current).toEqual(accepted)
      expect(() => update(rejected)).toThrow('State value does not match its declared type.')
      expect(current).toEqual(accepted)
      expect(() => update(null)).toThrow('State value does not match its declared type.')
      expect(current).toEqual(accepted)
    }
  )
