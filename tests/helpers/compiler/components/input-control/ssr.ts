import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { InputControlConfig } from '@open-pencil/lowcode'

import { renderGeneratedReact, renderGeneratedVue, withGeneratedSSRProject } from '../generated-ssr'
import { inputControlRuntimeFixture } from './runtime'

function inputControlSSRDefaults(kind: InputControlConfig['kind']): {
  config: InputControlConfig
  defaultValue: string
} {
  if (kind === 'color') return { config: { kind, readOnly: false }, defaultValue: '#2563eb' }
  if (kind === 'password') return { config: { kind }, defaultValue: '秘密 <b>text</b>' }
  return { config: { kind, showStepper: true, placement: 'end' }, defaultValue: '0.2' }
}

export async function renderInputControlSSR(
  target: 'react' | 'vue',
  kind: 'number' | 'password' | 'color'
) {
  return withGeneratedSSRProject('input-control', async (directory) => {
    const { files } = inputControlRuntimeFixture(target)
    await mkdir(join(directory, 'src/components/open-pencil'), { recursive: true })
    await mkdir(join(directory, 'src/lib'))
    const numericDraft = files.find(([name]) => name === 'src/lib/open-pencil-number-draft.ts')?.[1]
    if (typeof numericDraft !== 'string') throw new Error('Missing generated numeric-draft runtime')
    await writeFile(join(directory, 'src/lib/open-pencil-number-draft.ts'), numericDraft)
    const runtime = files.find(([name]) => name === 'src/lib/open-pencil-input-control.ts')?.[1]
    if (typeof runtime !== 'string') throw new Error('Missing generated native-input runtime')
    await writeFile(join(directory, 'src/lib/open-pencil-input-control.ts'), runtime)
    const props = {
      ...inputControlSSRDefaults(kind),
      name: 'field',
      id: 'field',
      form: 'external',
      'aria-label': '输入',
      'data-node-id': 'field-node',
      'data-business-key': 'field-key',
      min: '0.1',
      max: '1',
      step: '0.1'
    }
    if (target === 'vue') {
      const source = files.find(
        ([name]) => name === 'src/components/open-pencil/OpenPencilInputControl.vue'
      )?.[1]
      if (typeof source !== 'string')
        throw new Error('Missing generated Vue native-input component')
      return renderGeneratedVue(
        join(directory, 'src/components/open-pencil/Input.ts'),
        source,
        props,
        'input-control-ssr'
      )
    }
    const source = files.find(
      ([name]) => name === 'src/components/_open-pencil-input-control.tsx'
    )?.[1]
    if (typeof source !== 'string')
      throw new Error('Missing generated React native-input component')
    return renderGeneratedReact(
      join(directory, 'src/components/Input.tsx'),
      source,
      props,
      'OpenPencilInputControl'
    )
  })
}
