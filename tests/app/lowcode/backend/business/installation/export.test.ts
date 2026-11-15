import { afterAll, describe, expect, test } from 'bun:test'

import { withDefaults } from '@open-pencil/compiler'
import { parseFigFile } from '@open-pencil/core/io'
import { exportFigFile } from '@open-pencil/core/io/formats/fig'
import { initCodec } from '@open-pencil/kiwi/fig/codec'

import { prepareBusinessModuleInstallation } from '@/app/lowcode/backend/business/installation'
import { readBackendProviderDocumentRequest } from '@/app/lowcode/backend/document'
import { compileAppBackendProviderDocument } from '@/app/plugins/host/backend-provider'

import { disposeOwnedEditors } from '#tests/helpers/editor/owned'

import { BOUNDED_BUSINESS_GROUPS } from '#tests/helpers/lowcode/backend/business/composition/helpers'
import { moduleInstallationFixture } from '#tests/helpers/lowcode/backend/business/installation/helpers'

afterAll(disposeOwnedEditors)

describe('combined application persistence and export', () => {
  test.each([...BOUNDED_BUSINESS_GROUPS])(
    'round-trips $name and exports every route to React and Vue',
    async ({ kinds }) => {
      const fixture = await moduleInstallationFixture()
      for (const kind of kinds.slice(1))
        prepareBusinessModuleInstallation({ ...fixture, kind }).apply()
      const request = readBackendProviderDocumentRequest(fixture.editor.graph)
      expect(request?.application.modules?.modules).toHaveLength(kinds.length + 1)
      await initCodec()
      const bytes = await exportFigFile(fixture.editor.graph)
      const graph = await parseFigFile(bytes.slice().buffer)
      expect(readBackendProviderDocumentRequest(graph)).toEqual(request)
      const pages = graph
        .getPages()
        .filter((page) => !page.internalOnly && page.lowcodeRoutePattern)
      expect(new Set(pages.map((page) => page.lowcodeRoutePattern)).size).toBe(pages.length)
      expect(
        pages.filter((page) => page.lowcodeRoutePattern === fixture.pages.paths.login)
      ).toHaveLength(1)
      expect(
        pages.filter((page) => page.lowcodeRoutePattern === fixture.pages.paths.account)
      ).toHaveLength(1)
      for (const target of ['react', 'vue'] as const) {
        const output = compileAppBackendProviderDocument(fixture.store, {
          graph,
          pageIds: pages.map((page) => page.id),
          options: withDefaults({
            devMode: false,
            target,
            router: target === 'vue' ? 'vue-router-v4' : 'react-router-v6'
          })
        })
        expect(output.warnings).toEqual([])
        expect(output.files.has('backend/nestjs/module-manifest.json')).toBe(true)
        expect(output.files.has('backend/nestjs/src/command-kernel.module.ts')).toBe(true)
        expect(output.files.has('backend/nestjs/src/command.controller.ts')).toBe(false)
        for (const kind of kinds)
          expect(output.files.has(`backend/nestjs/src/modules/${kind}/module.ts`)).toBe(true)
        expect(output.files.get('src/lowcode-backend-auth.ts')).toContain(
          'calculatePKCECodeChallenge'
        )
        const sources = [...output.files.entries()]
          .filter(([path]) => path.startsWith('src/'))
          .map(([, source]) => source)
          .join('\n')
        for (const page of pages) expect(sources).toContain(page.lowcodeRoutePattern ?? '')
      }
    },
    30000
  )
})
