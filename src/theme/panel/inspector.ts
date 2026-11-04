import { tv } from 'tailwind-variants'

export const inspectorToolbar = tv({
  slots: {
    root: 'sticky top-0 z-10 bg-panel',
    navigation: 'flex flex-wrap gap-0.5 border-b border-border px-2 py-1',
    shortcut:
      'flex h-7 min-w-0 max-w-full flex-auto items-center justify-center rounded px-1 text-[10px] font-medium text-muted outline-none hover:bg-hover hover:text-surface focus-visible:bg-hover focus-visible:text-surface focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent'
  }
})

export const inspectorFilter = tv({
  slots: {
    root: 'border-b border-border px-2 py-2',
    field:
      'flex h-8 items-center gap-1.5 rounded border border-border bg-input px-2 text-muted focus-within:border-accent focus-within:ring-1 focus-within:ring-accent',
    input: 'min-w-0 flex-1 bg-transparent text-xs text-surface outline-none placeholder:text-muted',
    icon: 'size-3.5 shrink-0',
    clear:
      '-mr-1 flex size-6 shrink-0 items-center justify-center rounded text-muted outline-none hover:bg-hover hover:text-surface focus-visible:ring-1 focus-visible:ring-accent'
  }
})
