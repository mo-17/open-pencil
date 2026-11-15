import { join } from 'node:path'

import { buildOpenPencilPaginationComponent } from '#compiler/adapters/react/modules/pagination'
import { buildOpenPencilVuePagination } from '#compiler/adapters/vue/modules/pagination'

import { PAGINATION_MODULE_DEFAULT_CONFIG } from '@open-pencil/core/plugins'

import { renderGeneratedReact, renderGeneratedVue, withGeneratedSSRProject } from '../generated-ssr'

export async function renderPaginationSSR(target: 'react' | 'vue', invalid = false) {
  return withGeneratedSSRProject('pagination', (directory) => {
    const props = {
      config: { ...PAGINATION_MODULE_DEFAULT_CONFIG, label: 'Pages <script>' },
      currentPageBound: true,
      currentPage: invalid ? undefined : 2,
      lang: 'en',
      onPageChange: () => {
        throw new Error('SSR must not write state')
      }
    }
    if (target === 'vue') {
      return renderGeneratedVue(
        join(directory, 'Pagination.ts'),
        buildOpenPencilVuePagination(),
        props,
        'pagination-ssr'
      )
    }
    return renderGeneratedReact(
      join(directory, 'Pagination.tsx'),
      buildOpenPencilPaginationComponent(),
      props
    )
  })
}
