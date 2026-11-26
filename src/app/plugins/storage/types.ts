export interface AppPluginStateStorage {
  revision(): Promise<number>
  list(): Promise<unknown[]>
  put(record: unknown): Promise<void>
  delete(pluginId: string): Promise<void>
}

export interface PluginRecordStorage {
  get(key: string): Promise<unknown>
  list(): Promise<unknown[]>
  put(record: unknown): Promise<void>
  delete(key: string): Promise<void>
}
