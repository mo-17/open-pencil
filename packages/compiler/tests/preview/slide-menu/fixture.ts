import { expect } from 'bun:test'

import { expect as playwrightExpect, type Page } from '@playwright/test'

import { compile, withDefaults } from '@open-pencil/compiler'
import { type PreviewServer } from '@open-pencil/compiler/dev-server'
import {
  createSlideMenuModuleFrameOverrides,
  createSlideMenuModuleInstance
} from '@open-pencil/core/plugins'
import { firstPageId, makeSceneGraph } from '@open-pencil/test-support/scene'

export type SlideMenuPresentation = 'menu' | 'dialog'

export type SlideMenuDirection = 'left' | 'right' | 'top' | 'bottom'

const BASE_CONFIG = {
  presentation: 'menu' as SlideMenuPresentation,
  direction: 'left' as SlideMenuDirection,
  triggerLabel: 'Open navigation',
  title: 'Navigation',
  description: 'Choose a destination.',
  items: [
    { label: 'First destination', href: '#first' },
    { label: 'Last destination', href: '#last' }
  ],
  closeOnBackdrop: true,
  showCloseButton: true,
  panelSize: 320,
  panelBackground: '#FFFFFF',
  textColor: '#111827',
  overlayOpacity: 0.45
}

type SlideMenuConfigOverrides = Partial<typeof BASE_CONFIG> & {
  showTriggerIcon?: boolean
  showTriggerLabel?: boolean
}

export function buildSlideMenuFiles(
  overrides: SlideMenuConfigOverrides = {},
  instanceCount = 1,
  includeAuthoredTrigger = true,
  useDefaultFrameOverrides = false
) {
  const graph = makeSceneGraph()
  const pageId = firstPageId(graph)
  for (let index = 0; index < instanceCount; index += 1) {
    const config = {
      ...BASE_CONFIG,
      ...overrides,
      triggerLabel: `${overrides.triggerLabel ?? BASE_CONFIG.triggerLabel} ${index + 1}`
    }
    const frame = graph.createNode(
      'FRAME',
      pageId,
      useDefaultFrameOverrides
        ? {
            ...createSlideMenuModuleFrameOverrides(config),
            x: 40,
            y: 40 + index * 88
          }
        : {
            name: `Slide menu trigger ${index + 1}`,
            x: 40,
            y: 40 + index * 88,
            width: 240,
            height: 64,
            fills: [
              { type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 1, visible: true }
            ],
            interactiveProps: {
              module: createSlideMenuModuleInstance(config)
            }
          }
    )
    if (includeAuthoredTrigger) {
      graph.createNode('BUTTON', frame.id, {
        height: 40,
        interactiveProps: { text: `Authored trigger ${index + 1}` },
        width: 180,
        x: 12,
        y: 12
      })
    }
  }
  return compile({
    graph,
    pageIds: [pageId],
    options: withDefaults({ packageName: 'slide-menu-runtime-browser', devMode: false })
  }).files
}

export async function loadFixture(
  server: PreviewServer,
  page: Page,
  overrides: SlideMenuConfigOverrides = {},
  instanceCount = 1,
  includeAuthoredTrigger = true
): Promise<void> {
  server.updateFiles(buildSlideMenuFiles(overrides, instanceCount, includeAuthoredTrigger))
  await page.goto(server.url, { waitUntil: 'networkidle' })
}

export async function openPanel(page: Page) {
  const trigger = page.locator('[data-openpencil-slide-menu-trigger]')
  await trigger.click()
  const panel = page.locator('[data-openpencil-slide-menu-panel]')
  await panel.waitFor({ state: 'visible' })
  await playwrightExpect(panel).toHaveAttribute('data-state', 'open')
  return { panel, trigger }
}

export async function waitForOverlayToClose(page: Page): Promise<void> {
  await page.locator('[data-openpencil-slide-menu-overlay]').waitFor({ state: 'detached' })
}

export function expectClosedDirection(
  transform: string,
  presentation: SlideMenuPresentation,
  direction: SlideMenuDirection
): void {
  if (presentation === 'menu') {
    const expected = {
      left: '-100%',
      right: '100%',
      top: '-100%',
      bottom: '100%'
    }[direction]
    expect(transform).toContain(expected)
    return
  }
  const expected = {
    left: '- 48px',
    right: '+ 48px',
    top: '- 48px',
    bottom: '+ 48px'
  }[direction]
  expect(transform).toContain(expected)
}
