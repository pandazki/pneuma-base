import { isWithin, originalPath, parseLibraryPath, regionOf } from './paths.js'
import type { Context, LibraryPath } from '@pneuma-base/sdk'

type Writable = { ok: true; path: LibraryPath } | { ok: false; reason: 'outside-library' | 'outside-grant' }

/**
 * The gate for agent-face writes. A path must lie in the library's content (not the kernel's files,
 * not the archive) and inside the caller's grant: its area, and not read-only. A call without a
 * grant may write the whole library.
 */
export function writableContent(ctx: Context, input: string): Writable {
  const path = parseLibraryPath(ctx.library.root, input)
  if (path === null || regionOf(path) !== 'content') return { ok: false, reason: 'outside-library' }
  return mayWrite(ctx, path) ? { ok: true, path } : { ok: false, reason: 'outside-grant' }
}

export function mayWrite(ctx: Context, path: LibraryPath): boolean {
  const { actor } = ctx
  if (actor.kind !== 'agent' || actor.grant === null) return true
  const grant = ctx.library.config.grants.find((g) => g.id === actor.grant)
  if (!grant || grant.readOnly) return false
  return grant.area === null || isWithin(path, grant.area)
}

/**
 * Whether the caller may read an item's content: inside its grant's area, read-only or not; an
 * archived item by the path it came from. Facts are no content: every verb gives them, whatever the grant's area.
 */
export function mayRead(ctx: Context, path: LibraryPath): boolean {
  const { actor } = ctx
  if (actor.kind !== 'agent' || actor.grant === null) return true
  const grant = ctx.library.config.grants.find((g) => g.id === actor.grant)
  if (!grant) return false
  const content = regionOf(path) === 'archive' ? originalPath(path) : path
  return grant.area === null || (content !== null && isWithin(content, grant.area))
}
