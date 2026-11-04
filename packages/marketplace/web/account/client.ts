import * as v from 'valibot'

const sessionSchema = v.object({
  user: v.nullable(
    v.object({
      name: v.string(),
      email: v.string(),
      emailVerified: v.literal(true),
      administrator: v.boolean()
    })
  )
})
const resultSchema = v.object({ message: v.string() })
export const ACCOUNT_API = '/marketplace/api/accounts'

export async function accountSession() {
  const response = await fetch(`${ACCOUNT_API}/session`, {
    credentials: 'same-origin',
    cache: 'no-store'
  })
  const result = v.safeParse(
    v.pipe(v.string(), v.parseJson(), sessionSchema),
    await response.text()
  )
  if (!response.ok || !result.success) throw new Error('账号服务尚未就绪，请稍后重试。')
  return result.output.user
}

export async function accountOperation(operation: string, body: Record<string, string>) {
  const response = await fetch(`${ACCOUNT_API}/${operation}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  const result = v.safeParse(v.pipe(v.string(), v.parseJson(), resultSchema), await response.text())
  if (!result.success) throw new Error('账号服务尚未就绪，请稍后重试。')
  if (!response.ok) throw new Error(result.output.message)
  return result.output.message
}
