import type { IRAttrValue, IRElement } from '#compiler/ir/types'

import type { KitEmitCtx, UIKitAdapter, UIKitMapping } from '../types'
import { nativeControlFallbackReason } from './control-attrs'
import {
  emitProgress,
  emitAvatar,
  emitTabs,
  emitAccordion,
  emitToggle,
  emitSelect,
  emitRadioGroup,
  emitCheckboxGroup
} from './render'
import { templateClassCandidates } from './templates/classes'
import {
  ACCORDION_TSX,
  ALERT_TSX,
  AVATAR_TSX,
  BADGE_TSX,
  BUTTON_TSX,
  CARD_TSX,
  CHECKBOX_TSX,
  COMPONENTS_JSON,
  INPUT_TSX,
  LABEL_TSX,
  PROGRESS_TSX,
  RADIO_GROUP_TSX,
  SELECT_TSX,
  SEPARATOR_TSX,
  SHADCN_THEME_CSS,
  SKELETON_TSX,
  SWITCH_TSX,
  TABS_TSX,
  TEXTAREA_TSX,
  UTILS_TS
} from './templates'

/** Pinned dependency versions for the inlined shadcn components. */
const DEP_VERSIONS = {
  clsx: '^2.1.1',
  'tailwind-merge': '^2.5.5',
  'class-variance-authority': '^0.7.1',
  '@radix-ui/react-slot': '^1.1.1',
  '@radix-ui/react-label': '^2.1.1',
  '@radix-ui/react-checkbox': '^1.1.3',
  '@radix-ui/react-switch': '^1.1.2',
  '@radix-ui/react-radio-group': '^1.2.2',
  '@radix-ui/react-select': '^2.1.4',
  '@radix-ui/react-avatar': '^1.2.0',
  '@radix-ui/react-progress': '^1.1.10',
  '@radix-ui/react-separator': '^1.1.10',
  '@radix-ui/react-tabs': '^1.1.12',
  '@radix-ui/react-accordion': '^1.2.11'
} as const

interface ShadcnComponent {
  /** Output file path for the inlined source. */
  readonly file: string
  /** The component source. */
  readonly source: string
  /** npm deps this component pulls in (beyond the always-present clsx + tailwind-merge). */
  readonly deps: readonly (keyof typeof DEP_VERSIONS)[]
}

/** Registry of the Phase A interactive components, keyed by emitted name.
 *  `Partial` so an indexed lookup is `ShadcnComponent | undefined` (a missing
 *  key really can occur — `used` names come from `mapTag`). */
const COMPONENTS: Partial<Record<string, ShadcnComponent>> = {
  Button: {
    file: 'src/components/ui/button.tsx',
    source: BUTTON_TSX,
    deps: ['class-variance-authority', '@radix-ui/react-slot']
  },
  Input: { file: 'src/components/ui/input.tsx', source: INPUT_TSX, deps: [] },
  Textarea: { file: 'src/components/ui/textarea.tsx', source: TEXTAREA_TSX, deps: [] },
  Label: {
    file: 'src/components/ui/label.tsx',
    source: LABEL_TSX,
    deps: ['class-variance-authority', '@radix-ui/react-label']
  },
  // Phase B — Radix-composition controls.
  Checkbox: {
    file: 'src/components/ui/checkbox.tsx',
    source: CHECKBOX_TSX,
    deps: ['@radix-ui/react-checkbox']
  },
  Switch: {
    file: 'src/components/ui/switch.tsx',
    source: SWITCH_TSX,
    deps: ['@radix-ui/react-switch']
  },
  RadioGroup: {
    file: 'src/components/ui/radio-group.tsx',
    source: RADIO_GROUP_TSX,
    deps: ['@radix-ui/react-radio-group']
  },
  Select: {
    file: 'src/components/ui/select.tsx',
    source: SELECT_TSX,
    deps: ['@radix-ui/react-select']
  },
  // Phase 4 §15.1 — Card is a plain styled `<div>` (cn() only), no Radix dep.
  Card: { file: 'src/components/ui/card.tsx', source: CARD_TSX, deps: [] },
  // Phase 4 §22 — display primitives.
  Badge: {
    file: 'src/components/ui/badge.tsx',
    source: BADGE_TSX,
    deps: ['class-variance-authority']
  },
  Alert: {
    file: 'src/components/ui/alert.tsx',
    source: ALERT_TSX,
    deps: ['class-variance-authority']
  },
  Separator: {
    file: 'src/components/ui/separator.tsx',
    source: SEPARATOR_TSX,
    deps: ['@radix-ui/react-separator']
  },
  Skeleton: { file: 'src/components/ui/skeleton.tsx', source: SKELETON_TSX, deps: [] },
  Progress: {
    file: 'src/components/ui/progress.tsx',
    source: PROGRESS_TSX,
    deps: ['@radix-ui/react-progress']
  },
  Avatar: {
    file: 'src/components/ui/avatar.tsx',
    source: AVATAR_TSX,
    deps: ['@radix-ui/react-avatar']
  },
  Tabs: {
    file: 'src/components/ui/tabs.tsx',
    source: TABS_TSX,
    deps: ['@radix-ui/react-tabs']
  },
  Accordion: {
    file: 'src/components/ui/accordion.tsx',
    source: ACCORDION_TSX,
    deps: ['@radix-ui/react-accordion']
  }
}

/** Phase 4 §15.1 — `containerKind` → the kit mapping for a card-like container
 *  FRAME. Card only renames the tag (`<div>` → `<Card>`) and keeps its children;
 *  no composed markup / extra imports. */
const CONTAINER_TO_MAPPING: Partial<Record<NonNullable<IRElement['containerKind']>, UIKitMapping>> =
  {
    card: { component: 'Card', from: '@/components/ui/card' }
  }

const DISPLAY_TO_MAPPING: Partial<Record<NonNullable<IRElement['displayKind']>, UIKitMapping>> = {
  badge: { component: 'Badge', from: '@/components/ui/badge' },
  alert: { component: 'Alert', from: '@/components/ui/alert' },
  separator: { component: 'Separator', from: '@/components/ui/separator' },
  skeleton: { component: 'Skeleton', from: '@/components/ui/skeleton' },
  progress: { component: 'Progress', from: '@/components/ui/progress' },
  avatar: {
    component: 'Avatar',
    from: '@/components/ui/avatar',
    imports: ['Avatar', 'AvatarFallback', 'AvatarImage']
  },
  tabs: {
    component: 'Tabs',
    from: '@/components/ui/tabs',
    imports: ['Tabs', 'TabsContent', 'TabsList', 'TabsTrigger']
  },
  accordion: {
    component: 'Accordion',
    from: '@/components/ui/accordion',
    imports: ['Accordion', 'AccordionContent', 'AccordionItem', 'AccordionTrigger']
  }
}

/** Phase B — `controlKind` → the kit mapping for a composed form control. The
 *  composed Select/RadioGroup pull several named exports from one module. */
const CONTROL_TO_MAPPING: Partial<Record<NonNullable<IRElement['controlKind']>, UIKitMapping>> = {
  checkbox: { component: 'Checkbox', from: '@/components/ui/checkbox' },
  // Phase 4 §15 Phase C — the array multi-select group reuses the single
  // Checkbox component (one `<Checkbox>` per option); no native group component.
  'checkbox-group': { component: 'Checkbox', from: '@/components/ui/checkbox' },
  switch: { component: 'Switch', from: '@/components/ui/switch' },
  'radio-group': {
    component: 'RadioGroup',
    from: '@/components/ui/radio-group',
    imports: ['RadioGroup', 'RadioGroupItem']
  },
  select: {
    component: 'Select',
    from: '@/components/ui/select',
    imports: ['Select', 'SelectContent', 'SelectItem', 'SelectTrigger', 'SelectValue']
  }
}

/** tag → kit component (the `from` is fixed because every component lives under
 *  `@/components/ui/<lower>`). `input` is resolved separately in `mapTag` so
 *  checkbox/radio inputs stay plain HTML. */
const TAG_TO_COMPONENT: Partial<Record<string, string>> = {
  button: 'Button',
  input: 'Input',
  textarea: 'Textarea',
  label: 'Label'
}

function mappingFor(name: string): UIKitMapping {
  const lower = name.toLowerCase()
  return { component: name, from: `@/components/ui/${lower}` }
}

/** The component templates store the `@/` path alias as `__AT__/…` so the
 *  arch-rule's text scan doesn't read the emitted-code `import … from "@/…"`
 *  strings as real app-layer imports of THIS package. Restore it at emit time. */
function restoreAlias(source: string): string {
  return source.replaceAll('__AT__/', '@/')
}

function scopeSelectPortal(source: string): string {
  return source
    .replace(
      'import { cn } from "@/lib/utils"',
      'import { cn } from "@/lib/utils"\nimport { microfrontendPortalTarget } from "../../__microfrontend-context"'
    )
    .replace(
      '<SelectPrimitive.Portal>',
      '<SelectPrimitive.Portal container={microfrontendPortalTarget() ?? undefined}>'
    )
}

/** Phase 3 §15 — the shadcn/ui adapter. Phase A maps BUTTON/text-INPUT/
 *  TEXTAREA/LABEL via `mapTag`; Phase B maps the Radix-composition controls
 *  (Select/Checkbox/Switch/RadioGroup) via `mapControl` + `emitControl` (their
 *  distinct event APIs + composed markup). Phase 4 §15 Phase C adds the array
 *  multi-select checkbox-group (N `<Checkbox>` rows + manual array toggle, since
 *  shadcn has no native group component). */
export const shadcnAdapter: UIKitAdapter = {
  name: 'shadcn',

  mapTag(tag: string, attrs: Readonly<Record<string, IRAttrValue>>): UIKitMapping | null {
    const name = TAG_TO_COMPONENT[tag]
    if (name === undefined) return null
    // `input` covers text INPUT (mapped) plus CHECKBOX/SWITCH (type="checkbox")
    // and RADIO leaves (type="radio"); those are handled via `mapControl` on
    // their control root, so the leaf inputs themselves stay plain <input>.
    if (tag === 'input') {
      const type = attrs.type
      if (type === 'checkbox' || type === 'radio') return null
    }
    return mappingFor(name)
  },

  mapControl(kind: NonNullable<IRElement['controlKind']>, node?: IRElement): UIKitMapping | null {
    if (node?.selectFeatures) return null
    if (node && nativeControlFallbackReason(node)) return null
    return CONTROL_TO_MAPPING[kind] ?? null
  },

  controlWarning(node: IRElement) {
    if (node.selectFeatures) return undefined
    const reason = nativeControlFallbackReason(node)
    return reason
      ? {
          code: 'ui-kit-native-control-fallback',
          message: `This field uses a native HTML control instead of shadcn because ${reason}. Field behavior is preserved; its appearance can differ.`,
          nodeId: node.sourceId
        }
      : undefined
  },

  mapContainer(kind: NonNullable<IRElement['containerKind']>): UIKitMapping | null {
    return CONTAINER_TO_MAPPING[kind] ?? null
  },

  mapDisplay(kind: NonNullable<IRElement['displayKind']>): UIKitMapping | null {
    return DISPLAY_TO_MAPPING[kind] ?? null
  },

  emitDisplay(node: IRElement, ctx: KitEmitCtx): string | null {
    switch (node.displayKind) {
      case 'progress':
        return emitProgress(node, ctx)
      case 'avatar':
        return emitAvatar(node, ctx)
      case 'tabs':
        return emitTabs(node, ctx)
      case 'accordion':
        return emitAccordion(node, ctx)
      default:
        return null
    }
  },

  emitControl(node: IRElement, ctx: KitEmitCtx): string | null {
    if (node.selectFeatures) return null
    if (nativeControlFallbackReason(node)) return null
    switch (node.controlKind) {
      case 'checkbox':
        return emitToggle(node, ctx, 'Checkbox')
      case 'switch':
        return emitToggle(node, ctx, 'Switch')
      case 'select':
        return emitSelect(node, ctx)
      case 'radio-group':
        return emitRadioGroup(node, ctx)
      case 'checkbox-group':
        return emitCheckboxGroup(node, ctx)
      default:
        return null
    }
  },

  componentFiles(
    used: ReadonlySet<string>,
    options?: { readonly microfrontend?: boolean }
  ): Map<string, string> {
    const files = new Map<string, string>()
    for (const name of used) {
      const comp = COMPONENTS[name]
      if (comp) {
        const source = restoreAlias(comp.source)
        files.set(
          comp.file,
          name === 'Select' && options?.microfrontend ? scopeSelectPortal(source) : source
        )
      }
    }
    return files
  },

  sharedFiles(): Map<string, string> {
    return new Map<string, string>([
      ['src/lib/utils.ts', UTILS_TS],
      ['components.json', COMPONENTS_JSON]
    ])
  },

  deps(used: ReadonlySet<string>): Record<string, string> {
    const names = new Set<keyof typeof DEP_VERSIONS>(['clsx', 'tailwind-merge'])
    for (const name of used) {
      for (const dep of COMPONENTS[name]?.deps ?? []) names.add(dep)
    }
    const out: Record<string, string> = {}
    // Stable, sorted order so repeated emits are byte-identical.
    for (const dep of [...names].sort()) out[dep] = DEP_VERSIONS[dep]
    return out
  },

  optimizeDepsForFiles(files): readonly string[] {
    const used = new Set<string>()
    for (const [name, component] of Object.entries(COMPONENTS)) {
      if (component && files.has(component.file)) used.add(name)
    }
    if (used.size === 0 && !files.has('src/lib/utils.ts')) return []
    return Object.keys(shadcnAdapter.deps(used))
  },

  classNames(used: ReadonlySet<string>): string[] {
    return templateClassCandidates(
      [...used].flatMap((name) => {
        const component = COMPONENTS[name]
        return component ? [component.source] : []
      })
    )
  },

  themeCSS(): string {
    return SHADCN_THEME_CSS
  }
}
