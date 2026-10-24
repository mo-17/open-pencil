import type { EditorStore } from '@/app/editor/active-store'
import { captureClipboardContext } from '@/app/editor/clipboard/context'
import { pasteClipboardHTML } from '@/app/editor/clipboard/paste/content'
import { readClipboardHTML } from '@/app/editor/clipboard/read'
import { notificationMessages } from '@/app/i18n/notifications'
import { toast } from '@/app/shell/ui'

export async function pasteClipboardToReplace(
  store: EditorStore,
  readHTML: () => Promise<string | null> = readClipboardHTML
) {
  const isCurrent = captureClipboardContext(store)
  try {
    const html = await readHTML()
    if (!isCurrent()) return
    if (!html) {
      toast.error(notificationMessages.get().clipboardMissingDesignData)
      return
    }
    await pasteClipboardHTML(store, html, undefined, { replaceSelection: true })
  } catch (error) {
    if (!isCurrent()) return
    console.warn('Paste to replace failed', error)
    toast.error(notificationMessages.get().clipboardAccessBlocked)
  }
}
