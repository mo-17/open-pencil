import { timeInputFixture } from '../time/fixture'

export function dateTimeInputFixture(target: 'react' | 'vue') {
  return timeInputFixture(target, 'datetime-local')
}
