import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { applyLiveAvailability } from '#marketplace-web/availability'
import { marketplacePresentationText } from '#marketplace-web/presentation'
import { suspendedMarketplaceReleaseKeys } from '#marketplace/moderation'
import { createSqliteMarketplaceRepository } from '#marketplace/sqlite-repository'
import { parseMarketplaceState } from '#marketplace/types'

import { fetchStub } from '@open-pencil/test-support/fetch'

import { publishedPluginFixture } from './plugin/fixture'

test('restoring the original summary also restores usage guidance without overriding edits', () => {
  const original = marketplacePresentationText({
    pluginId: 'example.document-summary',
    summary: 'Publisher summary'
  })
  expect(original.use).not.toBe(original.summary)
  expect(
    marketplacePresentationText({
      pluginId: 'example.document-summary',
      summary: original.summary,
      presentationSource: 'administrator'
    })
  ).toEqual(original)
  expect(
    marketplacePresentationText({
      pluginId: 'example.document-summary',
      summary: 'Administrator edited summary',
      presentationSource: 'administrator'
    })
  ).toEqual({ summary: 'Administrator edited summary', use: 'Administrator edited summary' })
  expect(
    marketplacePresentationText({ pluginId: 'unknown.plugin', summary: 'Publisher summary' })
  ).toEqual({ summary: 'Publisher summary', use: 'Publisher summary' })
})

test('SQLite serializes competing operators and persists moderation after reopen', async () => {
  const fixture = await publishedPluginFixture(),
    path = await mkdtemp(join(tmpdir(), 'op-moderation-'))
  const first = createSqliteMarketplaceRepository({
    path: join(path, 'state.sqlite'),
    initialState: await fixture.service.snapshot()
  })
  const second = createSqliteMarketplaceRepository({ path: join(path, 'state.sqlite') })
  try {
    const head = (await first.snapshot()).auditEvents.at(-1)?.eventHash
    if (!head) throw new Error('Fixture audit missing')
    const results = await Promise.allSettled(
      [first, second].map((repository) =>
        repository.transaction((tx) =>
          tx.moderateRelease(fixture.release.coordinate, true, head, {
            actor: 'admin:fixture',
            reason: 'Concurrent moderation test',
            time: fixture.NOW
          })
        )
      )
    )
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(
      suspendedMarketplaceReleaseKeys(await second.snapshot()).has(
        'cli-publisher.summary@1.0.0#stable'
      )
    ).toBe(true)
    const state = await first.snapshot(),
      tampered = structuredClone(state)
    const event = tampered.auditEvents.at(-1)
    if (!event) throw new Error('Missing moderation audit')
    expect(() =>
      parseMarketplaceState({
        ...state,
        auditContexts: state.auditContexts.filter((context) => context.sequence !== event.sequence)
      })
    ).toThrow()
  } finally {
    await first.close()
    await second.close()
  }
  const reopened = createSqliteMarketplaceRepository({ path: join(path, 'state.sqlite') })
  try {
    expect(suspendedMarketplaceReleaseKeys(await reopened.snapshot()).size).toBe(1)
  } finally {
    await reopened.close()
    await rm(path, { recursive: true, force: true })
  }
})

test('website availability only removes verified versions and fails closed on unavailable state', async () => {
  const fixture = await publishedPluginFixture(),
    plugins = await fixture.service.search()
  const fetchImpl = fetchStub(async (input, init) => {
    expect(input).toBe('/v1/plugins?view=availability')
    expect(init?.credentials).toBe('omit')
    return new Response(
      JSON.stringify({ schemaVersion: 1, unavailable: [fixture.release.coordinate] })
    )
  })
  expect(await applyLiveAvailability(plugins, fetchImpl)).toHaveLength(0)
  expect(
    await applyLiveAvailability(
      plugins,
      fetchStub(async () => new Response('{"schemaVersion":1,"unavailable":[]}'))
    )
  ).toEqual(plugins)
  expect(
    applyLiveAvailability(
      plugins,
      fetchStub(async () => new Response('{"schemaVersion":2,"unavailable":[]}'))
    )
  ).rejects.toThrow()
  expect(
    applyLiveAvailability(
      plugins,
      fetchStub(async () => new Response('', { status: 503 }))
    )
  ).rejects.toThrow()
})

test('website display changes never add plugin versions or replace package authority', async () => {
  const { applyCatalogDisplay } = await import('#marketplace-web/display')
  const fixture = await publishedPluginFixture(),
    plugins = await fixture.service.search()
  const entry = {
    pluginId: plugins[0]?.pluginId,
    publisherId: 'cli-publisher',
    name: '新展示名称',
    summary: '新的公开简介',
    categories: ['productivity'],
    revision: 1,
    updatedAt: Date.now()
  }
  const render = (entries: unknown) =>
    applyCatalogDisplay(
      plugins,
      fetchStub(async () => new Response(JSON.stringify({ schemaVersion: 1, entries })))
    )
  const changed = await render([entry])
  expect(changed[0]).toMatchObject({
    name: '新展示名称',
    summary: '新的公开简介',
    categories: ['productivity'],
    presentationSource: 'administrator'
  })
  expect(changed[0]?.releases).toEqual(plugins[0]?.releases)
  expect(changed[0]?.publisherId).toBe(plugins[0]?.publisherId)
  expect(await render([{ ...entry, publisherId: 'different.publisher' }])).toEqual(plugins)
  expect(await render([{ ...entry, pluginId: 'unknown.plugin' }])).toEqual(plugins)
  expect(render([{ ...entry, releases: [{ digest: 'forged' }] }])).rejects.toThrow()
  expect(render([{ ...entry, categories: ['<script>'] }])).rejects.toThrow()
})
