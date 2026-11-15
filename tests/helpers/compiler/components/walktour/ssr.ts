import { join } from 'node:path'

import { buildOpenPencilWalktourComponent } from '#compiler/adapters/react/modules/walktour'
import { buildOpenPencilVueWalktour } from '#compiler/adapters/vue/modules/walktour'

import { WALKTOUR_MODULE_DEFAULT_CONFIG } from '@open-pencil/core/plugins'

import { renderGeneratedReact, renderGeneratedVue, withGeneratedSSRProject } from '../generated-ssr'

export async function renderWalktourSSR(target: 'react' | 'vue') {
  return withGeneratedSSRProject('walktour', (directory) => {
    const props = {
      config: { ...WALKTOUR_MODULE_DEFAULT_CONFIG, triggerLabel: 'Start <script>' },
      lang: 'en'
    }
    if (target === 'vue') {
      return renderGeneratedVue(
        join(directory, 'Walktour.ts'),
        buildOpenPencilVueWalktour(),
        props,
        'walktour-ssr'
      )
    }
    return renderGeneratedReact(
      join(directory, 'Walktour.tsx'),
      buildOpenPencilWalktourComponent(),
      props
    )
  })
}
