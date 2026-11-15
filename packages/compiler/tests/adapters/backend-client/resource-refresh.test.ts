import { expect, test } from 'bun:test'

import { browserApplication } from '#tests/helpers/compiler/backend/nestjs/browser-client/helpers'
import {
  runtimeFixture,
  tick
} from '#tests/helpers/compiler/backend/nestjs/browser-client/runtime/helpers'

for (const operation of ['create', 'update', 'delete'] as const)
  test(`${operation} refreshes sibling resource views of the changed entity only`, async () => {
    const application = browserApplication()
    const api = application.httpApi
    if (!api) throw new Error('Missing API fixture')
    const resource = api.resources[0]
    const entity = application.dataModel.entities[0]
    application.dataModel.entities.push({
      ...structuredClone(entity),
      id: 'unrelated',
      name: 'unrelated'
    })
    application.auth.ownership.push({
      ...structuredClone(application.auth.ownership[0]),
      entityId: 'unrelated'
    })
    api.resources.push(
      { ...structuredClone(resource), id: 'my-notes', path: '/my-notes', operations: ['list'] },
      {
        ...structuredClone(resource),
        id: 'unrelated-api',
        path: '/unrelated',
        entityId: 'unrelated',
        operations: ['list']
      }
    )
    const fixture = await runtimeFixture(false, application)
    try {
      fixture.auth.transition('writer')
      const rows: unknown[][] = []
      fixture.runtime.watchBackendResource({ resourceId: 'my-notes', operation: 'list' }, (value) =>
        rows.push(value)
      )
      fixture.runtime.watchBackendResource(
        { resourceId: 'unrelated-api', operation: 'list' },
        () => undefined
      )
      ;(await fixture.waitForRequest(0)).respond({ data: [], nextCursor: null })
      ;(await fixture.waitForRequest(1)).respond({ data: [], nextCursor: null })
      await tick()
      const failed = fixture.runtime.backendRequest({
        resourceId: resource.id,
        operation,
        id: '10000000-0000-4000-8000-000000000001',
        payload: { title: 'First' }
      })
      ;(await fixture.waitForRequest(2)).respond({ message: 'Rejected' }, 403)
      await expect(failed).rejects.toThrow()
      await tick()
      expect(fixture.pending).toHaveLength(3)
      const mutation = fixture.runtime.backendRequest({
        resourceId: resource.id,
        operation,
        id: '10000000-0000-4000-8000-000000000001',
        payload: { title: 'Saved' }
      })
      ;(await fixture.waitForRequest(3)).respond(
        operation === 'delete' ? { deleted: true } : { id: 'saved', title: 'Saved' }
      )
      await mutation
      const refreshed = await fixture.waitForRequest(4)
      expect(new URL(refreshed.call.url, 'https://fixture.test').pathname).toBe('/api/my-notes')
      const expected = operation === 'delete' ? [] : [{ id: 'saved', title: 'Saved' }]
      refreshed.respond({ data: expected, nextCursor: null })
      await tick()
      expect(rows.at(-1)).toEqual(expected)
      expect(fixture.pending).toHaveLength(5)
    } finally {
      fixture.dispose()
    }
  })
