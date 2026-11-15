import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { autocompleteRuntimeSource } from '#compiler/adapters/autocomplete/runtime'
import { reactAutocompleteSource } from '#compiler/adapters/react/autocomplete/runtime'
import { buildVueAutocompleteComponent } from '#compiler/adapters/vue/autocomplete/component'

import { renderGeneratedReact, renderGeneratedVue, withGeneratedSSRProject } from '../generated-ssr'

export async function renderAutocompleteSSR(target: 'react' | 'vue') {
  return withGeneratedSSRProject('autocomplete', async (directory) => {
    await mkdir(join(directory, 'src/components/open-pencil'), { recursive: true })
    await mkdir(join(directory, 'src/lib'))
    await writeFile(
      join(directory, 'src/lib/open-pencil-autocomplete.ts'),
      autocompleteRuntimeSource()
    )
    const props = {
      suggestions: ['北京', '厦门'],
      defaultValue: '自由 <b>文本</b>',
      name: 'city',
      'aria-label': '城市'
    }
    if (target === 'vue') {
      return renderGeneratedVue(
        join(directory, 'src/components/open-pencil/Autocomplete.ts'),
        buildVueAutocompleteComponent(),
        props,
        'autocomplete-ssr'
      )
    }
    return renderGeneratedReact(
      join(directory, 'src/components/Autocomplete.tsx'),
      reactAutocompleteSource(),
      props,
      'OpenPencilAutocomplete'
    )
  })
}
