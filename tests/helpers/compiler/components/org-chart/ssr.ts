import { join } from 'node:path'

import { buildOpenPencilOrgChartComponent } from '#compiler/adapters/react/modules/org-chart'
import { buildOpenPencilVueOrgChart } from '#compiler/adapters/vue/modules/org-chart'

import { ORG_CHART_MODULE_DEFAULT_CONFIG } from '@open-pencil/core/plugins'

import { renderGeneratedReact, renderGeneratedVue, withGeneratedSSRProject } from '../generated-ssr'

export async function renderOrgChartSSR(target: 'react' | 'vue') {
  return withGeneratedSSRProject('org-chart', (directory) => {
    const props = {
      config: {
        ...ORG_CHART_MODULE_DEFAULT_CONFIG,
        label: 'Organization <script>',
        initialCollapsedIds: ['root'],
        items: [
          { id: 'root', parentId: '', label: 'CEO <script>', description: 'Leadership & design' },
          { id: 'child', parentId: 'root', label: 'Hidden child', description: '' }
        ]
      },
      lang: 'en'
    }
    if (target === 'vue') {
      return renderGeneratedVue(
        join(directory, 'OrgChart.ts'),
        buildOpenPencilVueOrgChart(),
        props,
        'org-chart-ssr'
      )
    }
    return renderGeneratedReact(
      join(directory, 'OrgChart.tsx'),
      buildOpenPencilOrgChartComponent(),
      props
    )
  })
}
