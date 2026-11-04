import { expect, test } from 'bun:test'
import { resolve } from 'node:path'

import { BUSINESS_BOARD_CONFIG_SOURCE } from '#compiler/adapters/business-board/source'
import ts from 'typescript'

test('business workspace runtime accepts readonly compiler payloads with ES2022 libraries', () => {
  const path = resolve('virtual-business-board-runtime.ts')
  const source =
    BUSINESS_BOARD_CONFIG_SOURCE +
    `
const authored = {label:'Schedule',startDate:'2026-10-26',view:'table',currency:'CNY',editable:true,accentColor:'#1E40AF',records:[{id:'one',title:'Item',owner:'Owner',status:'todo',start:'2026-10-26',end:'2026-10-27',quantity:1,unitPriceCents:101}],days:['2026-10-26','2026-10-27']} as const
const config:BoardConfig = authored
const rows = cloneBoardRows(config.records)
rows.push({...authored.records[0],id:'two'})
boardBar(rows[0],config.days)
boardTotal(rows)
`
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: []
  }
  const host = ts.createCompilerHost(options)
  const readSource = host.getSourceFile.bind(host)
  host.getSourceFile = (file, language, error, create) =>
    file === path
      ? ts.createSourceFile(file, source, language, true)
      : readSource(file, language, error, create)
  const program = ts.createProgram([path], options, host)
  expect(
    ts
      .getPreEmitDiagnostics(program)
      .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
  ).toEqual([])
})
