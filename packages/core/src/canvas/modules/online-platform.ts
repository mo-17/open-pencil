import type { Canvas } from '@open-pencil/canvaskit'
import type { SceneNode } from '@open-pencil/scene-graph'

import { drawModuleLabel } from '#core/canvas/modules/label'
import {
  configureModulePreviewPaint,
  renderResolvedModulePreview,
  withModulePreviewFont,
  withModulePreviewSurface
} from '#core/canvas/modules/preview'
import type { ModuleCanvasAdapter } from '#core/canvas/modules/types'
import type { SkiaRenderer } from '#core/canvas/renderer/skia'
import {
  COURSE_PLAYER_PLUGIN_ID,
  REMOTE_COURSE_PLAYER_PLUGIN_ID,
  resolveRemoteCoursePlayerModule,
  COURSE_PLAYER_MODULE_TYPE,
  resolveCoursePlayerModule
} from '#core/plugins/course-player'
import {
  MARKETPLACE_CATALOG_PLUGIN_ID,
  REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID,
  resolveRemoteMarketplaceCatalogModule,
  MARKETPLACE_CATALOG_MODULE_TYPE,
  resolveMarketplaceCatalogModule
} from '#core/plugins/marketplace-catalog'

function painter(renderer: SkiaRenderer, canvas: Canvas, node: SceneNode) {
  return {
    rect(x: number, y: number, width: number, height: number, color: string) {
      configureModulePreviewPaint(renderer, color)
      canvas.drawRRect(
        renderer.ck.RRectXY(
          renderer.ck.LTRBRect(x, y, x + Math.max(0, width), y + Math.max(0, height)),
          8,
          8
        ),
        renderer.fillPaint
      )
    },
    text(text: string, x: number, y: number, width: number, color = '#192D2A') {
      drawModuleLabel(renderer, canvas, node, {
        text,
        x,
        baseline: y,
        maxWidth: Math.max(0, width),
        color,
        locale: 'zh-CN'
      })
    }
  }
}
export function renderMarketplaceCatalogModulePreview(
  renderer: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode
): boolean {
  return renderResolvedModulePreview(
    node,
    (value) =>
      resolveMarketplaceCatalogModule(value) ?? resolveRemoteMarketplaceCatalogModule(value),
    (frame) => {
      withModulePreviewSurface(renderer, canvas, frame, '#F5F6F3', () =>
        withModulePreviewFont(renderer, 16, () => {
          const p = painter(renderer, canvas, node)
          const width = frame.width
          p.text(frame.config.title, 24, 42, width - 48, frame.config.accentColor)
          p.text('公开插件目录 · 运行后读取配置的数据源', 24, 74, width - 48, '#68766F')
          p.rect(24, 98, width - 48, 48, '#FFFFFF')
          p.text('搜索插件名称、简介或发布者…', 40, 129, width - 80, '#68766F')
          let cols = 1
          if (width >= 800) cols = 3
          else if (width >= 500) cols = 2
          const gap = 16
          const cardWidth = (width - 48 - (cols - 1) * gap) / cols
          const samples = [
            '文档与协作',
            '设计检查',
            '业务控件',
            '数据与表格',
            '组件工具',
            '导出与运行'
          ]
          samples.forEach((title, index) => {
            const x = 24 + (index % cols) * (cardWidth + gap)
            const y = 170 + Math.floor(index / cols) * 190
            if (y > frame.height - 50) return
            p.rect(x, y, cardWidth, 170, '#FFFFFF')
            p.rect(x + 16, y + 18, 86, 25, '#E7EFE5')
            p.text('设计占位', x + 23, y + 36, 76, frame.config.accentColor)
            p.text(title, x + 16, y + 77, cardWidth - 32)
            p.text('真实列表在导出运行后加载', x + 16, y + 109, cardWidth - 32, '#68766F')
            p.text('查看详情 →', x + 16, y + 145, cardWidth - 32, frame.config.accentColor)
          })
        })
      )
    }
  )
}
export function renderCoursePlayerModulePreview(
  renderer: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode
): boolean {
  return renderResolvedModulePreview(
    node,
    (value) => resolveCoursePlayerModule(value) ?? resolveRemoteCoursePlayerModule(value),
    (frame) => {
      withModulePreviewSurface(renderer, canvas, frame, '#F5F6F3', () =>
        withModulePreviewFont(renderer, 16, () => {
          const p = painter(renderer, canvas, node)
          const width = frame.width
          const wide = width >= 800
          const videoWidth = wide ? width - 330 : width - 48
          const videoHeight = Math.min((videoWidth * 9) / 16, frame.height - 150)
          p.text(frame.config.title, 24, 42, width - 48, frame.config.accentColor)
          p.rect(24, 68, videoWidth, videoHeight, '#DFE8DD')
          p.text('视频播放区域', 48, 98, videoWidth - 48, frame.config.accentColor)
          p.text(
            frame.config.src ? '已配置公开视频 · 运行后播放' : '请在属性面板填写视频 URL',
            48,
            132,
            videoWidth - 48,
            '#52685B'
          )
          p.rect(48, videoHeight + 85, 145, 38, frame.config.accentColor)
          p.text('播放 / 继续学习', 61, videoHeight + 109, 125, '#FFFFFF')
          const x = wide ? width - 282 : 24
          const y = wide ? 68 : videoHeight + 145
          p.text('课程章节 · ' + frame.config.chapters.length, x, y + 25, 250)
          frame.config.chapters.slice(0, 8).forEach((chapter, index) => {
            const top = y + 45 + index * 48
            if (top > frame.height - 30) return
            p.rect(x, top, wide ? 258 : videoWidth, 42, index === 0 ? '#E6EEE5' : '#FFFFFF')
            const seconds = Math.floor(chapter.seconds)
            const time =
              String(Math.floor(seconds / 60)).padStart(2, '0') +
              ':' +
              String(seconds % 60).padStart(2, '0')
            p.text(
              time + '  ' + chapter.title,
              x + 12,
              top + 26,
              (wide ? 258 : videoWidth) - 24,
              frame.config.accentColor
            )
          })
        })
      )
    }
  )
}
export const MARKETPLACE_CATALOG_MODULE_CANVAS_ADAPTER: ModuleCanvasAdapter = Object.freeze({
  pluginId: MARKETPLACE_CATALOG_PLUGIN_ID,
  moduleType: MARKETPLACE_CATALOG_MODULE_TYPE,
  render: renderMarketplaceCatalogModulePreview
})
export const COURSE_PLAYER_MODULE_CANVAS_ADAPTER: ModuleCanvasAdapter = Object.freeze({
  pluginId: COURSE_PLAYER_PLUGIN_ID,
  moduleType: COURSE_PLAYER_MODULE_TYPE,
  render: renderCoursePlayerModulePreview
})

export const REMOTE_COURSE_PLAYER_MODULE_CANVAS_ADAPTER: ModuleCanvasAdapter = Object.freeze({
  ...COURSE_PLAYER_MODULE_CANVAS_ADAPTER,
  pluginId: REMOTE_COURSE_PLAYER_PLUGIN_ID
})

export const REMOTE_MARKETPLACE_CATALOG_MODULE_CANVAS_ADAPTER: ModuleCanvasAdapter = Object.freeze({
  ...MARKETPLACE_CATALOG_MODULE_CANVAS_ADAPTER,
  pluginId: REMOTE_MARKETPLACE_CATALOG_PLUGIN_ID
})
