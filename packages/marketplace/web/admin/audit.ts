function localInstant(value: string): number {
  const date = new Date(value)
  const instant = date.getTime()
  if (!Number.isFinite(instant)) throw new Error('请选择有效的开始和结束时间。')
  const two = (part: number) => String(part).padStart(2, '0')
  const local = `${String(date.getFullYear()).padStart(4, '0')}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
  const supplied = value.length === 16 ? `${value}:00` : value
  if (local !== supplied) throw new Error('所选本地时间不存在，请重新选择。')
  return instant
}

/** Native datetime-local values are interpreted in this device's timezone, not the server's. */
export function auditFilterParameters(form: HTMLFormElement): URLSearchParams {
  const parameters = new URLSearchParams()
  let from: number | null = null
  let to: number | null = null
  for (const control of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
    'input, select'
  )) {
    if (!control.name) continue
    if (control.name === 'from' || control.name === 'to') {
      if (!control.value) continue
      const instant = localInstant(control.value)
      // The visible log timestamp has second precision; include the entire chosen end second.
      const value = control.name === 'to' ? instant + 999 : instant
      if (control.name === 'from') from = value
      else to = value
      parameters.set(control.name, String(value))
    } else parameters.set(control.name, control.value)
  }
  if (from !== null && to !== null && from > to) throw new Error('开始时间不能晚于结束时间。')
  return parameters
}

export function auditIdentity(name: string | null, email: string | null, id: string): string {
  if (name && email) return `${name} · ${email}`
  if (name) return name
  if (email) return email
  return `资料已不存在 · ${id}`
}
