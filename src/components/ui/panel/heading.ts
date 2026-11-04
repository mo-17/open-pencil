import type { ComputedRef, InjectionKey } from 'vue'

export const panelSectionHeadingKey: InjectionKey<ComputedRef<string>> =
  Symbol('PanelSectionHeading')
