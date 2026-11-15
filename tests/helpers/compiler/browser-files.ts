import { execFileSync } from 'node:child_process'

import * as v from 'valibot'

const generatedBrowserFilesSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(v.tuple([v.string(), v.string()]))
)

export function readGeneratedBrowserFiles(source: string, maxBuffer = 16 * 1024 * 1024) {
  const output = execFileSync('bun', ['-e', source], {
    cwd: process.cwd(),
    encoding: 'utf8',
    maxBuffer
  })
  return v.parse(generatedBrowserFilesSchema, output)
}
