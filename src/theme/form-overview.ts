export const formOverviewTheme = {
  slots: {
    root: 'space-y-2 border-b border-border px-3 py-2 text-[0.6875rem]',
    heading: 'font-medium text-surface',
    steps: 'grid gap-1',
    step: 'h-auto min-h-7 w-full justify-between gap-2 whitespace-normal px-2 py-1 text-start text-[0.6875rem]',
    hint: 'text-[0.625rem] leading-relaxed text-muted',
    stepLabel: 'block text-muted',
    count: 'shrink-0',
    details: 'cursor-pointer py-1 text-accent',
    fields: 'mt-1 max-h-64 space-y-2 overflow-y-auto',
    fieldName: 'block truncate text-surface',
    fieldActions: 'flex flex-wrap gap-x-2',
    link: 'h-auto whitespace-normal px-0 py-0.5 text-start text-[0.6875rem]',
    warning: 'space-y-1 text-muted'
  }
} as const
