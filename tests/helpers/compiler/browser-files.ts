import { execFileSync } from 'node:child_process'

import * as v from 'valibot'

export const browserFileEntriesSchema = v.array(v.tuple([v.string(), v.string()]))
const generatedBrowserFilesSchema = v.pipe(v.string(), v.parseJson(), browserFileEntriesSchema)

export function runGeneratedBrowserFixture(source: string, maxBuffer = 16 * 1024 * 1024) {
  return execFileSync('bun', ['-e', source], {
    cwd: process.cwd(),
    encoding: 'utf8',
    maxBuffer
  })
}

export function readGeneratedBrowserFiles(source: string, maxBuffer?: number) {
  return v.parse(generatedBrowserFilesSchema, runGeneratedBrowserFixture(source, maxBuffer))
}
