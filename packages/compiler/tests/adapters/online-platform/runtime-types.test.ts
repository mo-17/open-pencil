import { expect, test } from 'bun:test'
import { resolve } from 'node:path'

import { COURSE_PLAYER_RUNTIME_SOURCE } from '#compiler/adapters/course-player/source'
import { MARKETPLACE_CATALOG_RUNTIME_SOURCE } from '#compiler/adapters/marketplace-catalog/source'
import ts from 'typescript'

for (const [name, source] of [
  ['catalog', MARKETPLACE_CATALOG_RUNTIME_SOURCE],
  ['course', COURSE_PLAYER_RUNTIME_SOURCE]
]) {
  test(`${name} emitted runtime typechecks against the exported project's ES2022 browser libraries`, () => {
    const emittedSource =
      name === 'course'
        ? source +
          '\nconst readonlyConfig = {title:"Course",src:"",poster:"",resourceUrl:"",resourceLabel:"",remember:true,progressKey:"lesson",accentColor:"#17695B",chapters:[{title:"Start",seconds:0}]} as const; const accepted: CoursePlayerConfig = readonlyConfig;'
        : source
    const path = resolve(`virtual-${name}-runtime.ts`)
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      types: []
    }
    const host = ts.createCompilerHost(options)
    const readSource = host.getSourceFile.bind(host)
    host.getSourceFile = (file, language, error, create) =>
      file === path
        ? ts.createSourceFile(file, emittedSource, language, true)
        : readSource(file, language, error, create)
    const program = ts.createProgram([path], options, host)
    expect(
      ts
        .getPreEmitDiagnostics(program)
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
    ).toEqual([])
  })
}
