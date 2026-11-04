import type { userActionSchema } from '#marketplace/accounts/schema'
import type * as v from 'valibot'

export type UserAction = v.InferOutput<typeof userActionSchema>
export const userActionLabels: Record<UserAction, string> = {
  disable: '禁用用户',
  enable: '启用用户',
  delete: '删除用户（移入回收站）',
  restore: '恢复为禁用状态'
}
