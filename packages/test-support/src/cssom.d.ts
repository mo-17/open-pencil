declare module '@acemir/cssom' {
  export function parse(cssText: string): { cssRules: unknown[] }
  export interface CSSStyleRuleLike {
    selectorText: string
    style: {
      readonly length: number
      readonly [index: number]: string
      getPropertyValue(property: string): string
    }
  }
}
