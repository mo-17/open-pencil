import { join } from 'node:path'

import { buildOpenPencilCascaderComponent } from '#compiler/adapters/react/modules/cascader'
import { buildOpenPencilVueCascader } from '#compiler/adapters/vue/modules/cascader'

import { CASCADER_MODULE_DEFAULT_CONFIG } from '#core/plugins/cascader'

import { renderGeneratedReact, renderGeneratedVue, withGeneratedSSRProject } from '../generated-ssr'

export async function cascaderSSR(target: 'react' | 'vue', extra: Record<string, unknown> = {}) {
  return withGeneratedSSRProject('cascader', (directory) => {
    const props = { config: CASCADER_MODULE_DEFAULT_CONFIG, lang: 'en', ...extra }
    if (target === 'vue') {
      return renderGeneratedVue(
        join(directory, 'Cascader.ts'),
        buildOpenPencilVueCascader(),
        props,
        'cascader-ssr'
      )
    }
    return renderGeneratedReact(
      join(directory, 'Cascader.tsx'),
      buildOpenPencilCascaderComponent(),
      props
    )
  })
}
