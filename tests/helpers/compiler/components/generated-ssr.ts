import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import type * as React from 'react'
import type * as ReactDOMServer from 'react-dom/server'
import { createSSRApp, h, type Component } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'

export async function withGeneratedSSRProject(
  fixture: string,
  render: (directory: string) => Promise<string>
): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), `openpencil-${fixture}-ssr-`))
  try {
    await mkdir(join(directory, 'node_modules'))
    await symlink(
      resolve('packages/compiler/node_modules/react'),
      join(directory, 'node_modules/react'),
      'dir'
    )
    await symlink(resolve('node_modules/vue'), join(directory, 'node_modules/vue'), 'dir')
    return await render(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export async function renderGeneratedVue(
  path: string,
  source: string,
  props: Record<string, unknown>,
  id: string
): Promise<string> {
  const parsed = parse(source)
  if (parsed.errors.length) throw new Error(`Invalid generated SFC for ${id}`)
  await writeFile(path, compileScript(parsed.descriptor, { id, inlineTemplate: true }).content)
  const component = (await import(pathToFileURL(path).href)) as { default: Component }
  return renderToString(createSSRApp({ render: () => h(component.default, props) }))
}

export async function renderGeneratedReact(
  path: string,
  source: string,
  props: Record<string, unknown>,
  exportName = 'default'
): Promise<string> {
  await writeFile(path, source)
  const components = (await import(pathToFileURL(path).href)) as Record<
    string,
    React.ComponentType<typeof props>
  >
  const component = components[exportName]
  if (!component) throw new Error(`Missing generated React export ${exportName}`)
  const compilerPackage = pathToFileURL(resolve('packages/compiler/package.json')).href
  const react = (await import(import.meta.resolve('react', compilerPackage))) as typeof React
  const renderer = (await import(
    import.meta.resolve('react-dom/server', compilerPackage)
  )) as typeof ReactDOMServer
  return renderer.renderToStaticMarkup(react.createElement(component, props))
}
