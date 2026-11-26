export interface AppAIToolFixture {
  inputSchema: unknown
  execute(
    args: Record<string, unknown>,
    execution?: { abortSignal?: AbortSignal }
  ): Promise<Record<string, unknown>>
}
