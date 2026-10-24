import { describe, expect, test } from 'bun:test'

import { entryExportDiagnostics, type EntryExport } from '#package-quality/checks/exports'

function row(entry: string, name: string, declaration: string, declaringPackage = '@x/a') {
  return { packageName: '@x/a', entry, name, declaration, declaringPackage } satisfies EntryExport
}

describe('entry exports', () => {
  test('retains only the exact existing compatibility entries', () => {
    const retained = new Set(['@x/a::.::mix', '@x/a::./color::mix'])
    const existing = [
      row('.', 'mix', 'b.ts#mix', '@x/b'),
      row('./color', 'mix', 'b.ts#mix', '@x/b')
    ]
    expect(entryExportDiagnostics(existing, retained)).toEqual([])
    const added = row('./new-color', 'mix', 'b.ts#mix', '@x/b')
    expect(entryExportDiagnostics([...existing, added], retained)).toHaveLength(2)
  })

  test('a retained entry cannot forward a newly introduced name', () => {
    const retained = new Set(['@x/a::.::mix'])
    expect(
      entryExportDiagnostics([row('.', 'newMix', 'b.ts#newMix', '@x/b')], retained)
    ).toHaveLength(1)
  })

  test('a name exported from one entry passes', () => {
    expect(
      entryExportDiagnostics([row('.', 'Graph', 'a.ts#Graph'), row('./color', 'mix', 'c.ts#mix')])
    ).toEqual([])
  })

  test('different domain names for one helper are distinct API names', () => {
    expect(
      entryExportDiagnostics([
        row('./motion', 'exportTeamKey', 'key.ts#exportKey'),
        row('./keys', 'exportKey', 'key.ts#exportKey')
      ])
    ).toEqual([])
  })

  test('a name reachable from two entries fails', () => {
    expect(
      entryExportDiagnostics([row('.', 'mix', 'c.ts#mix'), row('./color', 'mix', 'c.ts#mix')])
    ).toEqual([
      {
        packageName: '@x/a',
        field: 'exports',
        message: 'mix is exported from ., ./color; keep one entry'
      }
    ])
  })

  test('the two JSX runtime entries may share their factories', () => {
    expect(
      entryExportDiagnostics([
        row('.', 'renderJSX', 'r.ts#renderJSX'),
        row('./jsx-runtime', 'jsx', 'r.ts#jsx'),
        row('./jsx-dev-runtime', 'jsx', 'r.ts#jsx')
      ])
    ).toEqual([])
  })

  test("another package's name fails", () => {
    expect(entryExportDiagnostics([row('.', 'Color', 'b.ts#Color', '@x/b')])).toEqual([
      {
        packageName: '@x/a',
        field: 'exports["."]',
        message: 're-exports Color from @x/b; import it from there'
      }
    ])
  })
})
