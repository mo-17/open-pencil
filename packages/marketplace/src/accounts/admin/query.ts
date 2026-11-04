import type { Database } from 'bun:sqlite'

export type DirectoryBindings = (string | number)[]

export function searchPattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`
}

export function countDirectoryRows(
  database: Database,
  from: string,
  bindings: DirectoryBindings
): number {
  return (
    database
      .query<{ count: number }, DirectoryBindings>(`SELECT COUNT(*) AS count ${from}`)
      .get(...bindings)?.count ?? 0
  )
}
