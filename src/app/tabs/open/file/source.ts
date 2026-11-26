import type { DesignViewport } from '@open-pencil/dom-css'

/** A page fetched from the web: the address it came from and what its document is called. */
export interface OpenedWebPage {
  url: string
  title: string
  /** The window the page is laid out in; a desktop browser's when not given. */
  viewport?: DesignViewport
  /** Renders the page in the desktop app first, so its scripts build it. */
  render?: boolean
  /** The page has no HTML but what rendering it gives, as when its site let only a browser in. */
  rendersOnly?: boolean
}

export interface OpenInTabOptions {
  /** The file the browser granted, which saving writes back to. */
  handle?: FileSystemFileHandle
  /** Where the file lives: a desktop path, or the address a browser document came from. */
  path?: string
  /**
   * Opens the file as this web page: as HTML, whatever its name, its stylesheets and pictures
   * read from where it lives, and its document called by the page's title.
   */
  webPage?: OpenedWebPage
  /** Cancels the open, as the user cancelling it does: the tab it was opening closes. */
  signal?: AbortSignal
}

export interface DeferredOpenFile {
  name: string
  type?: string
  size?: number | (() => number | Promise<number>)
  read: () => Promise<Uint8Array>
}

export type OpenFileSource = File | DeferredOpenFile

export function isDeferredOpenFile(source: OpenFileSource): source is DeferredOpenFile {
  return 'read' in source
}

export function exactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer
  }
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}
