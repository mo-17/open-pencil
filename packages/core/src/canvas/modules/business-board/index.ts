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
  BUSINESS_BOARD_PLUGIN_ID,
  MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID,
  BUSINESS_BOARD_MODULE_TYPE,
  businessBoardDays,
  businessBoardTotal,
  resolveBusinessBoardModule,
  resolveMarketplaceBusinessBoardModule
} from '#core/plugins/business-board/index'

export function renderBusinessBoardModulePreview(
  renderer: SkiaRenderer,
  canvas: Canvas,
  node: SceneNode
): boolean {
  return renderResolvedModulePreview(node, resolveBusinessBoardPresentation, (frame) => {
    const { config, width } = frame
    const language =
      typeof node.interactiveProps?.lang === 'string'
        ? node.interactiveProps.lang
        : (node.textLanguage ?? 'en')
    const zh = language.startsWith('zh')
    const statuses = zh ? ['待处理', '进行中', '已完成'] : ['To do', 'In progress', 'Done']
    const keys = ['todo', 'doing', 'done']
    const money = (value: number) =>
      new Intl.NumberFormat(zh ? 'zh-CN' : 'en-US', {
        style: 'currency',
        currency: config.currency
      }).format(value / 100)
    withModulePreviewSurface(renderer, canvas, frame, '#FFFFFF', () => {
      withModulePreviewFont(renderer, 14, () => {
        const rect = (x: number, y: number, w: number, h: number, color: string) => {
          configureModulePreviewPaint(renderer, color)
          canvas.drawRRect(
            renderer.ck.RRectXY(renderer.ck.LTRBRect(x, y, x + Math.max(0, w), y + h), 6, 6),
            renderer.fillPaint
          )
        }
        const text = (value: string, x: number, y: number, w: number, color = '#172B4D') =>
          drawModuleLabel(renderer, canvas, node, {
            text: value,
            x,
            baseline: y,
            maxWidth: Math.max(0, w),
            color,
            locale: language
          })
        text(config.label, 20, 30, width - 40)
        text(
          zh
            ? '明细表  ·  看板  ·  排期日历  ·  甘特图'
            : 'Line items  ·  Kanban  ·  Calendar  ·  Gantt',
          20,
          62,
          width - 40,
          config.accentColor
        )
        text(
          `${config.records.length} ${zh ? '条记录 · 本地工作区' : 'records · local workspace'}`,
          20,
          88,
          width - 40,
          '#64748B'
        )
        if (config.view === 'table') {
          rect(20, 104, width - 40, 34, '#EFF6FF')
          text(zh ? '项目 / 商品' : 'Item', 32, 127, width * 0.35)
          text(zh ? '数量 × 单价' : 'Quantity × unit price', width * 0.48, 127, width * 0.25)
          text(zh ? '金额' : 'Amount', width * 0.78, 127, width * 0.18)
          config.records.forEach((row, index) => {
            const y = 146 + index * 44
            rect(20, y - 4, width - 40, 40, index % 2 ? '#F8FAFC' : '#FFFFFF')
            text(row.title, 32, y + 20, width * 0.4)
            text(
              `${row.quantity} × ${money(row.unitPriceCents)}`,
              width * 0.48,
              y + 20,
              width * 0.25
            )
            text(money(row.quantity * row.unitPriceCents), width * 0.78, y + 20, width * 0.18)
          })
          text(
            `${zh ? '合计' : 'Total'}  ${money(businessBoardTotal(config.records))}`,
            32,
            176 + config.records.length * 44,
            width - 64,
            config.accentColor
          )
        } else if (config.view === 'kanban') {
          const columnWidth = (width - 64) / 3
          keys.forEach((status, column) => {
            const x = 20 + column * (columnWidth + 12)
            rect(x, 104, columnWidth, Math.max(64, frame.height - 124), '#F8FAFC')
            const rows = config.records.filter((row) => row.status === status)
            text(
              `${statuses[column]} · ${rows.length}`,
              x + 12,
              130,
              columnWidth - 24,
              config.accentColor
            )
            rows.forEach((row, index) => {
              const y = 146 + index * 102
              rect(x + 8, y, columnWidth - 16, 90, '#FFFFFF')
              text(row.title, x + 18, y + 25, columnWidth - 36)
              text(row.owner, x + 18, y + 50, columnWidth - 36, '#64748B')
              text(`${row.start} → ${row.end}`, x + 18, y + 73, columnWidth - 36, '#64748B')
            })
          })
        } else {
          const days = businessBoardDays(config.startDate)
          if (config.view === 'calendar') {
            const cellWidth = (width - 40) / 7
            const cellHeight = Math.max(82, (frame.height - 124) / 4)
            days.forEach((day, index) => {
              const x = 20 + (index % 7) * cellWidth
              const y = 104 + Math.floor(index / 7) * cellHeight
              rect(x + 2, y + 2, cellWidth - 4, cellHeight - 4, '#F8FAFC')
              text(day.slice(5), x + 8, y + 23, cellWidth - 16, '#64748B')
              const rows = config.records.filter((row) => row.start <= day && row.end >= day)
              rows
                .slice(0, 2)
                .forEach((row, i) =>
                  text(row.title, x + 8, y + 47 + i * 20, cellWidth - 16, config.accentColor)
                )
              if (rows.length > 2) text(`+${rows.length - 2}`, x + 8, y + 87, cellWidth - 16)
            })
          } else {
            const left = Math.min(260, width * 0.3)
            const dayWidth = (width - left - 20) / 28
            days.forEach((day, index) => text(day.slice(8), left + index * dayWidth, 128, dayWidth))
            config.records.forEach((row, index) => {
              const y = 148 + index * 48
              text(row.title, 20, y + 25, left - 30)
              const first = days.findIndex((day) => day >= row.start)
              const last = days.findLastIndex((day) => day <= row.end)
              if (first !== -1 && last >= first)
                rect(
                  left + first * dayWidth,
                  y + 4,
                  (last - first + 1) * dayWidth - 2,
                  30,
                  config.accentColor
                )
            })
          }
        }
        if (!config.records.length)
          text(
            zh
              ? '暂无记录，请在属性面板添加。'
              : 'No records. Add records in the properties panel.',
            32,
            180,
            width - 64,
            '#64748B'
          )
      })
    })
  })
}
export const BUSINESS_BOARD_MODULE_CANVAS_ADAPTER: ModuleCanvasAdapter = Object.freeze({
  pluginId: BUSINESS_BOARD_PLUGIN_ID,
  moduleType: BUSINESS_BOARD_MODULE_TYPE,
  render: renderBusinessBoardModulePreview
})
function resolveBusinessBoardPresentation(value: unknown) {
  return resolveBusinessBoardModule(value) ?? resolveMarketplaceBusinessBoardModule(value)
}
export const MARKETPLACE_BUSINESS_BOARD_MODULE_CANVAS_ADAPTER: ModuleCanvasAdapter = Object.freeze({
  ...BUSINESS_BOARD_MODULE_CANVAS_ADAPTER,
  pluginId: MARKETPLACE_BUSINESS_BOARD_PLUGIN_ID
})
