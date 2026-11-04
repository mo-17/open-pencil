import type { MarketPlugin } from './catalog'

export function marketplacePresentationText(
  plugin: Pick<MarketPlugin, 'pluginId' | 'summary' | 'presentationSource'>
) {
  const known = MARKETPLACE_PRESENTATION[plugin.pluginId]
  const summary =
    plugin.presentationSource === 'administrator'
      ? plugin.summary
      : (known?.summary ?? plugin.summary)
  return { summary, use: known && summary === known.summary ? known.use : summary }
}

export const MARKETPLACE_PRESENTATION: Partial<
  Record<
    string,
    {
      icon: 'document' | 'nodes' | 'styles' | 'variables' | 'plugin'
      color: string
      title: string
      summary: string
      use: string
    }
  >
> = {
  'example.document-summary': {
    icon: 'document',
    color: 'peach',
    title: '文档摘要 文档分析',
    summary: '一眼读懂当前文档。汇总页面、节点与选择信息，快速了解设计文件的全貌。',
    use: '适合开始接手文件、交接设计或检查文档结构时使用。运行后，在编辑器中查看当前文档的摘要。'
  },
  'example.node-type-counter': {
    icon: 'nodes',
    color: 'lilac',
    title: '节点类型统计 节点计数',
    summary: '让复杂图层变得清晰。按类型统计节点，快速掌握文件中各类设计元素的分布。',
    use: '适合梳理设计文件的组成。运行后，查看不同节点类型的数量，辅助检查文档结构。'
  },
  'example.style-usage': {
    icon: 'styles',
    color: 'mint',
    title: '样式使用 样式检查',
    summary: '梳理文件中的样式使用情况，为保持设计一致性、整理样式与检查文件提供线索。',
    use: '适合设计检查与样式整理。运行后，查看文件中的样式使用概览，了解现有设计的组织方式。'
  },
  'example.variable-overview': {
    icon: 'variables',
    color: 'blue',
    title: '变量概览 变量管理',
    summary: '把设计变量整理得井井有条。查看变量与集合概览，更快理解文件的设计基础。',
    use: '适合了解文件的变量体系。运行后，查看当前文档中变量与集合的概览。'
  }
}

export const MARKETPLACE_CATEGORY_LABELS: Partial<Record<string, string>> = {
  'design-tools': '设计工具',
  'developer-tools': '开发工具',
  accessibility: '无障碍',
  exporters: '导出工具',
  analysis: '设计分析',
  analytics: '设计分析',
  document: '文档工具',
  documents: '文档工具',
  productivity: '效率工具',
  design: '设计工具',
  utility: '实用工具',
  utilities: '实用工具',
  styles: '样式',
  variables: '变量',
  inspection: '设计检查',
  developer: '开发工具',
  examples: '示例插件',
  reporting: '统计报告'
}
