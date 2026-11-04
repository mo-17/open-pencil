/** A font's localized name, checking every platform's name table independently. */
export function localizedFontName(names: unknown, key: string): string | undefined {
  if (typeof names !== 'object' || names === null) return undefined
  for (const platform of ['windows', 'unicode', 'macintosh']) {
    const table: unknown = Reflect.get(names, platform)
    if (typeof table !== 'object' || table === null) continue
    const translations: unknown = Reflect.get(table, key)
    if (typeof translations !== 'object' || translations === null) continue
    const english: unknown = Reflect.get(translations, 'en')
    if (typeof english === 'string' && english) return english
    const translated: unknown = Object.values(translations).find(
      (value: unknown) => typeof value === 'string' && value
    )
    if (typeof translated === 'string') return translated
  }
  return undefined
}
