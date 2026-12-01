import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import * as v from 'valibot'

import { appendAll } from '@open-pencil/std/arrays'
import { repoPath } from '@open-pencil/test-support/paths'

import type { AppMenuEntry } from '@/app/shell/menu/schema'
import { APP_MENU_SCHEMA, PLUGIN_MENU_ACTION_IDS } from '@/app/shell/menu/schema'

const NativeMenuEntrySchema: v.GenericSchema<AppMenuEntry> = v.lazy(() =>
  v.union([
    v.object({ type: v.literal('separator') }),
    v.object({
      type: v.optional(v.literal('item')),
      id: v.string(),
      label: v.string(),
      sub: v.optional(v.array(NativeMenuEntrySchema))
    })
  ])
)

function readGeneratedMenu() {
  return v.parse(
    v.pipe(
      v.string(),
      v.parseJson(),
      v.array(v.object({ label: v.string(), items: v.array(NativeMenuEntrySchema) }))
    ),
    readFileSync(repoPath('desktop/generated/menu.json'), 'utf8')
  )
}

function actionItems(entries: readonly AppMenuEntry[]): AppMenuEntry[] {
  const result: AppMenuEntry[] = []
  for (const entry of entries) {
    if ('type' in entry && entry.type === 'separator') continue
    result.push(entry)
    if (entry.sub) appendAll(result, actionItems(entry.sub))
  }
  return result
}

describe('APP_MENU_SCHEMA', () => {
  test('does not duplicate shortcuts for command-backed entries', () => {
    const duplicated = APP_MENU_SCHEMA.flatMap((group) =>
      actionItems(group.items).filter(
        (entry) => !('type' in entry) && entry.command && entry.shortcut
      )
    )

    expect(duplicated).toEqual([])
  })

  test('exposes every menu-backed editor command to shared dispatch', () => {
    const commandIds = actionItems(
      APP_MENU_SCHEMA.flatMap<AppMenuEntry>((group) => group.items)
    ).flatMap((entry) => {
      if ('type' in entry || !entry.command) return []
      return [entry.command]
    })

    expect(commandIds).toContain('selection.frameSelection')
    expect(commandIds).toContain('selection.toggleMask')
    expect(commandIds).toContain('selection.toggleVisibility')
    expect(commandIds).toContain('selection.toggleLock')
    expect(commandIds).toContain('selection.flipHorizontal')
    expect(commandIds).toContain('selection.flipVertical')
    expect(commandIds).toContain('selection.createInstance')
    expect(commandIds).toContain('selection.goToMainComponent')
    expect(commandIds).toContain('selection.moveToPage')
  })

  test('marks route-neutral native actions for shell dispatch', () => {
    const shellEntries = actionItems(
      APP_MENU_SCHEMA.flatMap<AppMenuEntry>((group) => group.items)
    ).filter((entry) => !('type' in entry) && entry.handler === 'shell')

    expect(shellEntries.map((entry) => ('type' in entry ? '' : entry.id))).toEqual([
      'browse-files',
      'open-storage-workspace',
      'settings',
      'view-minimap',
      'view-design-issues',
      'theme-light',
      'theme-dark',
      'theme-auto',
      'snap-geometry',
      'snap-objects',
      'snap-pixel-grid',
      'help-docs',
      'help-shortcuts',
      'help-whats-new',
      'open-tour',
      'check-updates',
      'report-problem',
      'diagnostics',
      'help-community',
      'help-github',
      'support-openpencil'
    ])
  })

  test('keeps direct file delivery choices browser-only and source-download opt-in', () => {
    const items = actionItems(APP_MENU_SCHEMA.flatMap<AppMenuEntry>((group) => group.items))
    expect(items).toContainEqual(
      expect.objectContaining({ id: 'download-fig-copy', target: 'browser', feature: 'document' })
    )
    expect(items).toContainEqual(
      expect.objectContaining({
        id: 'browser-export-download',
        target: 'browser',
        feature: 'document',
        checkbox: true
      })
    )
  })

  test('browses and saves to places from one File menu item each', () => {
    const fileMenu = APP_MENU_SCHEMA.find((group) => group.label === 'File')
    const ids = (fileMenu ? actionItems(fileMenu.items) : []).map((entry) =>
      'type' in entry ? '' : entry.id
    )

    expect(ids.slice(0, 4)).toEqual(['new', 'new-board', 'new-tab', 'open'])
    expect(ids.filter((id) => id === 'browse-files')).toHaveLength(1)
    expect(ids).toContain('save-to')
    expect(ids).not.toContain('save-to-cloud')
  })

  // Last on every platform, as each one expects; getting help is never a File command.
  test('ends with a Help menu holding guides, updates, reporting, and the community', () => {
    const help = APP_MENU_SCHEMA.at(-1)
    const ids = (help ? actionItems(help.items) : []).map((entry) =>
      'type' in entry ? '' : entry.id
    )

    expect(help?.label).toBe('Help')
    expect(help?.feature).toBeUndefined()
    expect(ids).toEqual([
      'help-docs',
      'help-shortcuts',
      'help-whats-new',
      'open-tour',
      'application-runtime-guide',
      'check-updates',
      'report-problem',
      'diagnostics',
      'help-community',
      'help-github',
      'support-openpencil'
    ])
    const fileMenu = APP_MENU_SCHEMA.find((group) => group.label === 'File')
    const fileIds = (fileMenu ? actionItems(fileMenu.items) : []).map((entry) =>
      'type' in entry ? '' : entry.id
    )
    for (const id of ids) expect(fileIds).not.toContain(id)
    // Only where the app installs its own updates; macOS keeps it in the application menu.
    expect(
      help?.items.find((entry) => 'id' in entry && entry.id === 'check-updates')
    ).toMatchObject({
      feature: 'self-update'
    })
  })

  test('exposes recent files through the native File menu', () => {
    const fileMenu = APP_MENU_SCHEMA.find((group) => group.label === 'File')
    const entries = fileMenu ? actionItems(fileMenu.items) : []

    expect(entries).toContainEqual(
      expect.objectContaining({ id: 'open-recent', label: 'Open Recent', target: 'native' })
    )
  })

  test('exposes cloud storage copy actions only in the native File menu', () => {
    const fileMenu = APP_MENU_SCHEMA.find((group) => group.label === 'File')
    const entries = fileMenu ? actionItems(fileMenu.items) : []

    expect(entries).toContainEqual(
      expect.objectContaining({
        id: 'save-copy-google-drive',
        label: 'Save Copy to Google Drive',
        target: 'native'
      })
    )
    expect(entries).toContainEqual(
      expect.objectContaining({
        id: 'save-copy-onedrive',
        label: 'Save Copy to OneDrive',
        target: 'native'
      })
    )
    expect(entries).toContainEqual(
      expect.objectContaining({
        id: 'save-copy-aliyun-drive',
        label: 'Save Copy to Aliyun Drive',
        target: 'native'
      })
    )
    expect(entries).toContainEqual(
      expect.objectContaining({
        id: 'save-copy-baidu-netdisk',
        label: 'Save Copy to Baidu Netdisk',
        target: 'native'
      })
    )

    const generated = readGeneratedMenu()
    const nativeFile = generated.find((group) => group.label === 'File')
    const nativeIds = nativeFile
      ? actionItems(nativeFile.items).map((entry) => ('type' in entry ? null : entry.id))
      : []
    expect(nativeIds).toContain('save-copy-google-drive')
    expect(nativeIds).toContain('save-copy-onedrive')
    expect(nativeIds).toContain('save-copy-aliyun-drive')
    expect(nativeIds).toContain('save-copy-baidu-netdisk')
  })

  // Home and a New file tab hold no document: the menus keep what starts, opens, and switches
  // documents, and the app's own settings, and leave out what edits or shows one.
  test('shows only document-free menus and items while no document is in front', () => {
    const shownIds = (items: readonly AppMenuEntry[]) =>
      items.flatMap((entry) =>
        entry.type === 'separator' || entry.feature === 'document' ? [] : [entry.id]
      )
    const shown = new Map(
      APP_MENU_SCHEMA.filter((group) => group.feature !== 'document').map((group) => [
        group.label,
        shownIds(group.items)
      ])
    )

    expect([...shown.keys()]).toEqual(['File', 'Edit', 'View', 'Help'])
    expect(shown.get('File')).toEqual(expect.arrayContaining(['new', 'open', 'settings']))
    expect(shown.get('Edit')).toEqual(expect.arrayContaining(['copy', 'cut', 'paste']))
    const shownAnywhere = [...shown.values()].flat()
    for (const id of [
      'save',
      'export-selection',
      'edit.undo',
      'selection.selectAll',
      'view.zoomFit'
    ]) {
      expect(shownAnywhere).not.toContain(id)
    }
  })

  test('keeps move-to-page destination selection in the browser menu', () => {
    const objectMenu = APP_MENU_SCHEMA.find((group) => group.label === 'Object')
    const entries = objectMenu ? actionItems(objectMenu.items) : []
    const moveEntries = entries.filter(
      (entry) => !('type' in entry) && entry.id.startsWith('selection.moveToPage')
    )

    expect(moveEntries).toEqual([
      expect.objectContaining({ id: 'selection.moveToPage', target: 'browser' })
    ])
  })

  test('shares plugin command and exporter entries with the generated native menu', () => {
    const fileMenu = APP_MENU_SCHEMA.find((group) => group.label === 'File')
    const editMenu = APP_MENU_SCHEMA.find((group) => group.label === 'Edit')
    const fileEntries = fileMenu ? actionItems(fileMenu.items) : []
    const editEntries = editMenu ? actionItems(editMenu.items) : []

    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportTauriReact })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportExpoReactNative })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportFlutter })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportNextJs })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportVue })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportCapacitor })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportElectron })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportWechatMiniProgram })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportTaro })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportUniApp })
    )
    expect(fileEntries).toContainEqual(
      expect.objectContaining({ id: PLUGIN_MENU_ACTION_IDS.exportMpx })
    )
    expect(editEntries.map((entry) => ('type' in entry ? null : entry.id))).toEqual(
      expect.arrayContaining([
        PLUGIN_MENU_ACTION_IDS.clipboardText,
        PLUGIN_MENU_ACTION_IDS.clipboardSvg,
        PLUGIN_MENU_ACTION_IDS.clipboardJsx,
        PLUGIN_MENU_ACTION_IDS.clipboardPng
      ])
    )

    const generated = readGeneratedMenu()
    const nativeFile = generated.find((group) => group.label === 'File')
    const nativeEdit = generated.find((group) => group.label === 'Edit')
    const nativeIds = [nativeFile, nativeEdit].flatMap((group) =>
      group ? actionItems(group.items).map((entry) => ('type' in entry ? null : entry.id)) : []
    )

    expect(nativeIds).toEqual(
      expect.arrayContaining([
        PLUGIN_MENU_ACTION_IDS.exportTauriReact,
        PLUGIN_MENU_ACTION_IDS.exportExpoReactNative,
        PLUGIN_MENU_ACTION_IDS.exportFlutter,
        PLUGIN_MENU_ACTION_IDS.exportNextJs,
        PLUGIN_MENU_ACTION_IDS.exportVue,
        PLUGIN_MENU_ACTION_IDS.exportCapacitor,
        PLUGIN_MENU_ACTION_IDS.exportElectron,
        PLUGIN_MENU_ACTION_IDS.exportWechatMiniProgram,
        PLUGIN_MENU_ACTION_IDS.exportTaro,
        PLUGIN_MENU_ACTION_IDS.exportUniApp,
        PLUGIN_MENU_ACTION_IDS.exportMpx,
        PLUGIN_MENU_ACTION_IDS.clipboardText,
        PLUGIN_MENU_ACTION_IDS.clipboardSvg,
        PLUGIN_MENU_ACTION_IDS.clipboardJsx,
        PLUGIN_MENU_ACTION_IDS.clipboardPng
      ])
    )
  })

  test('exposes the Application Runtime guide in browser and generated native menus', () => {
    const helpMenu = APP_MENU_SCHEMA.find((group) => group.label === 'Help')
    const entry = helpMenu
      ? actionItems(helpMenu.items).find(
          (item) => !('type' in item) && item.id === 'application-runtime-guide'
        )
      : undefined

    expect(entry).toMatchObject({
      id: 'application-runtime-guide',
      label: 'Application Runtime Guide'
    })
    expect(helpMenu && 'target' in helpMenu ? helpMenu.target : undefined).toBeUndefined()
    expect(entry && 'target' in entry ? entry.target : undefined).toBeUndefined()

    const generated = readGeneratedMenu()
    const nativeHelp = generated.find((group) => group.label === 'Help')

    expect(nativeHelp?.items).toContainEqual({
      id: 'application-runtime-guide',
      label: 'Application Runtime Guide'
    })
  })
})
