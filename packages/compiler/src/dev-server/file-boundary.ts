import { realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import process from 'node:process'

import type { Plugin } from 'vite'

/**
 * The preview serves generated files from memory. Disk access is needed only
 * for its planted tsconfig and installed dependencies; the workspace itself
 * must not become readable through Vite's `/@fs/` endpoint.
 */
export function previewFileSystemAllowlist(workspaceRoot: string, scanRoot: string): string[] {
  return [
    scanRoot,
    join(workspaceRoot, 'node_modules'),
    join(workspaceRoot, 'packages/compiler/node_modules')
  ]
}

/**
 * Vite's dependency roots contain workspace symlinks under `@open-pencil`.
 * `server.fs.strict` alone therefore cannot distinguish an installed package
 * from private workspace source after symlink resolution. Reject those
 * workspace-package URLs before Vite can resolve them. Do not reject `/@fs/`
 * itself: Vite 8 legitimately uses it for optimized dependencies outside the
 * virtual app root, and its own strict allowlist rejects every other path.
 */
function decodePreviewRequestPathname(requestURL: string | undefined): string | null {
  if (!requestURL) return ''
  let pathname: string
  try {
    pathname = new URL(requestURL, 'http://preview.invalid').pathname
  } catch {
    return null
  }

  for (let pass = 0; pass < 4; pass++) {
    const normalized = pathname.replaceAll('\\', '/')
    let decoded: string
    try {
      decoded = decodeURIComponent(normalized)
    } catch {
      return null
    }
    if (decoded === normalized) return normalized
    pathname = decoded
  }
  return null
}

export function isForbiddenPreviewFileRequest(requestURL: string | undefined): boolean {
  const pathname = decodePreviewRequestPathname(requestURL)
  return pathname === null || pathname.toLowerCase().includes('@open-pencil')
}

function previewFileSystemPath(requestURL: string | undefined): string | null {
  const pathname = decodePreviewRequestPathname(requestURL)
  if (pathname === null || !pathname.toLowerCase().startsWith('/@fs/')) return null
  const filePath = pathname.slice('/@fs'.length)
  // Vite encodes Windows drive paths as `/@fs/C:/…`.
  return process.platform === 'win32' && /^\/[a-z]:\//i.test(filePath)
    ? filePath.slice(1)
    : filePath
}

function isPathWithin(root: string, target: string): boolean {
  const pathFromRoot = relative(root, target)
  return (
    pathFromRoot === '' ||
    (pathFromRoot !== '..' && !pathFromRoot.startsWith(`..${sep}`) && !isAbsolute(pathFromRoot))
  )
}

function canonicalizePreviewRequestPath(filePath: string): string {
  let candidate = filePath
  const missingSegments: string[] = []
  for (;;) {
    try {
      return resolve(realpathSync.native(candidate), ...missingSegments)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
      const parent = dirname(candidate)
      if (parent === candidate) throw error
      missingSegments.unshift(basename(candidate))
      candidate = parent
    }
  }
}

export function previewFileBoundaryPlugin(allowlist: readonly string[]): Plugin {
  const canonicalRoots = allowlist.map((root) => realpathSync.native(root))
  return {
    name: 'openpencil-preview-file-boundary',
    enforce: 'pre',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const filePath = previewFileSystemPath(request.url)
        let forbidden = isForbiddenPreviewFileRequest(request.url)
        if (!forbidden && filePath !== null) {
          try {
            const canonicalTarget = canonicalizePreviewRequestPath(filePath)
            forbidden = !canonicalRoots.some((root) => isPathWithin(root, canonicalTarget))
          } catch {
            forbidden = true
          }
        }
        if (!forbidden) {
          next()
          return
        }
        response.statusCode = 403
        response.setHeader('Content-Type', 'text/plain; charset=utf-8')
        response.end('Preview filesystem access is forbidden')
      })
    }
  }
}
