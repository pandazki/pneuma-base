// Library paths as the page handles them: relative to the library's root, with no leading slash.

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** The folder a path is in, without its slash; empty at the root. */
export const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/**
 * The library path `href` names, read from the folder `dir` as a link in a file there reads: null for a
 * URL, an absolute path, or one that climbs out of the library.
 */
export function resolvePath(dir: string, href: string): string | null {
  let target: string
  try {
    target = decodeURIComponent(href.split(/[?#]/)[0] ?? '')
  } catch {
    return null
  }
  if (target === '' || target.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null
  const parts = dir === '' ? [] : dir.split('/')
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.length === 0 ? null : parts.join('/')
}
