import type { mock } from 'bun:test'

export type DisposableMock<T> = T & { delete: ReturnType<typeof mock> }
