import {
  TEAM_MOTION_LIBRARY_FORMAT,
  TEAM_MOTION_LIBRARY_SCHEMA_VERSION,
  exportTeamMotionPublicKey,
  serializeTeamMotionLibraryManifest,
  signTeamMotionLibraryManifest,
  type TeamMotionLibraryPayload
} from '@open-pencil/scene-graph/motion'

import { expect, test } from '#tests/e2e/fixtures'
import { chooseAppSelect, propertySection } from '#tests/helpers/properties'

import { useMotionPanelSetup } from './fixtures'

const { editor, createRectangles, selectedMotion, selectedMotionSpec, reloadMotionFixture } =
  useMotionPanelSetup()

async function signedTeamMotionFixture(libraryId: string) {
  const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
  const payload: TeamMotionLibraryPayload = {
    format: TEAM_MOTION_LIBRARY_FORMAT,
    schemaVersion: TEAM_MOTION_LIBRARY_SCHEMA_VERSION,
    publisher: { id: 'e2e-motion-team', name: 'E2E Motion Team', keyId: 'e2e-motion-key' },
    library: { id: libraryId, name: 'E2E Team Motion' },
    version: '1.0.0',
    engineRange: '>=0.13.0 <1.0.0',
    source: { kind: 'url', ref: 'https://example.com/e2e-team-motion.json' },
    entries: [
      {
        kind: 'preset',
        preset: {
          id: 'user-e2e-team-rise',
          revision: 1,
          name: 'Team rise',
          category: 'entrance',
          motion: {
            version: 3,
            tracks: [
              {
                id: 'team-rise',
                trigger: 'mount',
                keyframes: [
                  { offset: 0, y: 24, opacity: 0 },
                  { offset: 1, y: 0, opacity: 1 }
                ],
                timing: { durationMs: 420 },
                composition: { mode: 'replace' }
              }
            ]
          }
        }
      }
    ]
  }
  const manifest = await signTeamMotionLibraryManifest(payload, keyPair.privateKey)
  return {
    manifestJson: serializeTeamMotionLibraryManifest(manifest),
    publicKeyPem: await exportTeamMotionPublicKey(keyPair.publicKey)
  }
}

test('preset library searches, persists favorites, and exchanges Chinese personal presets', async () => {
  await createRectangles(1)
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  const search = section.getByTestId('motion-preset-search')
  await search.fill('slide')
  await expect(section.locator('[data-slot="motion-preset"]')).toHaveCount(1)
  await section
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="builtin:slide-up"]'
    )
    .click()

  await search.fill('')
  await section
    .locator(
      '[data-slot="motion-preset-action"][data-command="toggle-preset-favorite"][data-preset-key="builtin:slide-up"]'
    )
    .click()
  await chooseAppSelect(editor.page, section.getByTestId('motion-preset-category'), 'Favorites')
  await expect(
    section.locator('[data-slot="motion-preset"][data-preset-key="builtin:slide-up"]')
  ).toBeVisible()
  expect(
    await editor.page.evaluate(() => {
      const storageName = 'localStorage'
      return window[storageName].getItem('open-pencil:motion-preset-library:v1') ?? ''
    })
  ).toContain('builtin:slide-up')

  await section.getByTestId('motion-preset-save-current').click()
  const dialog = editor.page.getByTestId('motion-preset-custom-dialog')
  await dialog.getByTestId('motion-preset-custom-name').fill('卡片入场')
  await dialog.getByTestId('motion-preset-custom-submit').click()

  await chooseAppSelect(editor.page, section.getByTestId('motion-preset-category'), 'My presets')
  const userCard = section.locator('[data-slot="motion-preset"][data-preset-key^="user:user-"]')
  await expect(userCard).toHaveCount(1)
  await expect(userCard).toContainText('卡片入场')

  await section.getByTestId('motion-preset-json-toggle').click()
  await section.getByTestId('motion-preset-export-json').click()
  const exported = await section.getByTestId('motion-preset-export-output').inputValue()
  expect(exported).toContain('卡片入场')
  expect(exported).toContain('openpencil-motion-presets')
  expect(JSON.parse(exported)).not.toHaveProperty('favorites')

  await editor.page.evaluate(() => {
    Object.defineProperty(window, 'showSaveFilePicker', {
      value: undefined,
      configurable: true
    })
  })
  const [download] = await Promise.all([
    editor.page.waitForEvent('download'),
    section.getByTestId('motion-preset-export-file').click()
  ])
  expect(download.suggestedFilename()).toBe('openpencil-motion-presets.json')

  await reloadMotionFixture()
  await createRectangles(1)
  await editor.canvas.waitForRender()

  const restoredSection = propertySection(editor.page, 'Motion')
  await restoredSection.scrollIntoViewIfNeeded()
  await chooseAppSelect(
    editor.page,
    restoredSection.getByTestId('motion-preset-category'),
    'Favorites'
  )
  await expect(
    restoredSection.locator('[data-slot="motion-preset"][data-preset-key="builtin:slide-up"]')
  ).toBeVisible()
  await chooseAppSelect(
    editor.page,
    restoredSection.getByTestId('motion-preset-category'),
    'My presets'
  )
  const restoredUserCard = restoredSection.locator(
    '[data-slot="motion-preset"][data-preset-key^="user:user-"]'
  )
  await expect(restoredUserCard).toContainText('卡片入场')
  await restoredUserCard
    .locator('[data-slot="motion-preset-action"][data-command="apply-preset"]')
    .click()
  const appliedSnapshot = (await selectedMotion())[0]
  expect(appliedSnapshot?.preset?.id).toMatch(/^user-/)

  await restoredUserCard
    .locator('[data-slot="motion-preset-action"][data-command="rename-preset"]')
    .click()
  await dialog.getByTestId('motion-preset-custom-name').fill('卡片入场 2')
  await dialog.getByTestId('motion-preset-custom-description').fill('用于共享卡片的强调动效')
  await chooseAppSelect(
    editor.page,
    dialog.getByTestId('motion-preset-custom-category'),
    'Emphasis'
  )
  await dialog.getByTestId('motion-preset-custom-submit').click()
  await expect(restoredUserCard).toContainText('卡片入场 2')
  await expect(restoredUserCard).toContainText('用于共享卡片的强调动效')

  await editor.page.evaluate(() => {
    if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')

    const store = window.openPencil?.getStore?.()
    const id = store ? [...store.state.selectedIds][0] : undefined
    const node = id ? store?.graph.getNode(id) : undefined
    const motion = node?.motion
    const track = motion?.tracks[0]
    if (!store || !node || !motion || !track) throw new Error('Expected selected motion')
    store.graph.updateNode(node.id, {
      motion: { ...motion, tracks: [{ ...track, timing: { ...track.timing, durationMs: 777 } }] }
    })
    store.requestRender()
  })
  await restoredUserCard
    .locator('[data-slot="motion-preset-action"][data-command="update-preset"]')
    .click()
  await restoredUserCard
    .locator('[data-slot="motion-preset-action"][data-command="apply-preset"]')
    .click()
  expect((await selectedMotion())[0]?.tracks[0]?.timing.durationMs).toBe(777)
  const updatedAppliedSnapshot = (await selectedMotion())[0]

  await restoredSection.getByTestId('motion-preset-json-toggle').click()
  await restoredSection.getByTestId('motion-preset-export-json').click()
  const editedExport = await restoredSection.getByTestId('motion-preset-export-output').inputValue()
  expect(editedExport).toContain('用于共享卡片的强调动效')
  expect(editedExport).toContain('"category": "emphasis"')

  await restoredUserCard
    .locator('[data-slot="motion-preset-action"][data-command="delete-preset"]')
    .click()
  await editor.page.getByTestId('motion-preset-delete-confirm').click()
  await expect(restoredUserCard).toHaveCount(0)
  expect((await selectedMotion())[0]).toEqual(updatedAppliedSnapshot)

  await restoredSection.getByTestId('motion-preset-json-input').fill('{"unexpected":true}')
  await restoredSection.getByTestId('motion-preset-import-json').click()
  await expect(restoredSection.getByRole('alert')).toContainText(/motion preset/i)
  await expect(restoredUserCard).toHaveCount(0)

  await restoredSection.getByTestId('motion-preset-import-file-input').setInputFiles({
    name: 'openpencil-motion-presets.json',
    mimeType: 'application/json',
    buffer: Buffer.from(exported)
  })
  await expect(
    restoredSection.locator('[data-slot="motion-preset"][data-preset-key^="user:user-"]')
  ).toContainText('卡片入场')
  expect((await selectedMotion())[0]).toEqual(updatedAppliedSnapshot)
})

test('shared presets expose source status and require explicit acceptance before updates', async () => {
  await createRectangles(1)
  await editor.canvas.waitForRender()

  const sourceURL = 'https://presets.example/travel-motion.json'
  const manifest = (sourceVersion: string, durationMs: number) => ({
    format: 'openpencil-shared-motion-presets',
    schemaVersion: 1,
    publisher: { id: 'design-team', name: '设计团队' },
    library: { id: 'travel-motion', name: '旅行产品动效' },
    source: { kind: 'url', ref: sourceURL },
    readonly: true,
    sourceVersion,
    presets: [
      {
        id: 'user-shared-enter',
        revision: sourceVersion === 'v1' ? 1 : 2,
        name: '共享进入',
        description: '团队只读预设',
        category: 'entrance',
        motion: {
          version: 1,
          tracks: [
            {
              id: 'shared-fade',
              trigger: 'mount',
              keyframes: [
                { offset: 0, opacity: 0 },
                { offset: 1, opacity: 1 }
              ],
              timing: { durationMs }
            }
          ]
        }
      }
    ]
  })

  const currentManifest = manifest('v2', 480)
  await editor.page.route(sourceURL, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentManifest)
    })
  })

  const section = propertySection(editor.page, 'Motion')
  await section.scrollIntoViewIfNeeded()
  await section.getByTestId('motion-shared-toggle').click()
  await section.getByTestId('motion-shared-json-input').fill(JSON.stringify(manifest('v1', 240)))
  await section.getByTestId('motion-shared-accept-json').click()

  const library = section.locator(
    '[data-slot="motion-shared-library"][data-library-id="travel-motion"]'
  )
  await expect(library).toContainText('旅行产品动效')
  await expect(
    section.locator('[data-slot="library-source"][data-library-id="travel-motion"]')
  ).toContainText(sourceURL)
  await expect(
    section.locator('[data-slot="library-status"][data-library-id="travel-motion"]')
  ).toContainText('Up to date')

  await chooseAppSelect(editor.page, section.getByTestId('motion-preset-category'), 'Shared')
  const card = section.locator(
    '[data-slot="motion-preset"][data-preset-key="shared:travel-motion:user-shared-enter"]'
  )
  await expect(card).toContainText('团队只读预设')
  await expect(card).toContainText('Read only')
  await expect(
    card.locator('[data-slot="motion-preset-action"][data-command="rename-preset"]')
  ).toHaveCount(0)
  await expect(
    card.locator('[data-slot="motion-preset-action"][data-command="update-preset"]')
  ).toHaveCount(0)
  await card
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="shared:travel-motion:user-shared-enter"]'
    )
    .click()
  expect((await selectedMotion())[0]).toMatchObject({
    preset: {
      id: 'user-shared-enter',
      parameters: { libraryId: 'travel-motion', sourceVersion: 'v1' }
    },
    tracks: [{ timing: { durationMs: 240 } }]
  })

  await section
    .locator(
      '[data-slot="library-action"][data-command="check-library"][data-library-id="travel-motion"]'
    )
    .click()
  await expect(
    section.locator('[data-slot="library-status"][data-library-id="travel-motion"]')
  ).toContainText('Update available')
  await card
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="shared:travel-motion:user-shared-enter"]'
    )
    .click()
  expect((await selectedMotion())[0]?.tracks[0]?.timing.durationMs).toBe(240)

  await section
    .locator(
      '[data-slot="library-action"][data-command="accept-library"][data-library-id="travel-motion"]'
    )
    .click()
  await expect(
    section.locator('[data-slot="library-status"][data-library-id="travel-motion"]')
  ).toContainText('Up to date')
  await card
    .locator(
      '[data-slot="motion-preset-action"][data-command="apply-preset"][data-preset-key="shared:travel-motion:user-shared-enter"]'
    )
    .click()
  expect((await selectedMotion())[0]).toMatchObject({
    preset: { parameters: { sourceVersion: 'v2' } },
    tracks: [{ timing: { durationMs: 480 } }]
  })

  await section
    .locator(
      '[data-slot="library-action"][data-command="remove-library"][data-library-id="travel-motion"]'
    )
    .click()
  await expect(card).toHaveCount(0)
  expect((await selectedMotion())[0]?.tracks[0]?.timing.durationMs).toBe(480)
})

test('verifies and applies a signed team Motion library from the panel', async () => {
  const libraryId = `e2eTeam${Date.now()}`
  const signed = await signedTeamMotionFixture(libraryId)
  await createRectangles(1)
  await editor.canvas.waitForRender()

  const section = propertySection(editor.page, 'Motion')
  const team = section.getByTestId('motion-team-libraries')
  await team.scrollIntoViewIfNeeded()
  await team.getByTestId('motion-team-toggle').click()
  await team.getByTestId('motion-team-manifest').fill(signed.manifestJson)
  await team.getByTestId('motion-team-public-key').fill(signed.publicKeyPem)
  await expect(team.getByTestId('motion-team-stage')).toBeEnabled()
  await team.getByTestId('motion-team-stage').click()

  const library = team.locator(`[data-slot="motion-team-library"][data-library-id="${libraryId}"]`)
  await expect(library).toBeVisible()
  await expect(library).toContainText('Verified')
  await library
    .locator(
      '[data-slot="motion-team-apply"][data-command="apply-library-entry"][data-entry-id="user-e2e-team-rise"]'
    )
    .click()
  expect((await selectedMotionSpec()).tracks[0]).toMatchObject({
    id: 'team-rise',
    timing: { durationMs: 420 }
  })
  expect(
    await editor.page.evaluate(() => {
      if (!window.openPencil?.getStore) throw new Error('Editor test API is unavailable')
      return window.openPencil?.getStore?.().undo.undoLabel
    })
  ).toBe('Apply motion preset')

  await editor.canvas.undo()
  expect((await selectedMotion())[0]).toBeUndefined()
  await library
    .locator(
      `[data-slot="library-action"][data-command="remove-library"][data-library-id="${libraryId}"]`
    )
    .click()
  await expect(library).toHaveCount(0)
})
