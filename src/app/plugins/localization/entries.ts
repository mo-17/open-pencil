export interface AppPluginLocalizedContributionText {
  readonly name: string
  readonly description: string
}

export interface AppPluginLocalizedText extends AppPluginLocalizedContributionText {
  readonly contributions: Readonly<Record<string, AppPluginLocalizedContributionText>>
}

export const contribution = (
  name: string,
  description: string
): AppPluginLocalizedContributionText => Object.freeze({ name, description })

export const plugin = (
  name: string,
  description: string,
  contributions: Readonly<Record<string, AppPluginLocalizedContributionText>>
): AppPluginLocalizedText =>
  Object.freeze({
    name,
    description,
    contributions: Object.freeze({ ...contributions })
  })
