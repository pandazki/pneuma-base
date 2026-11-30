// The kinds of directory item the enabled plugins present (`presents`): by the end of an item's name,
// which plugin shows it, with what icon, and on which of its views.
import type { Library, LibraryPath, Link, Plugin, PresentedKind } from '@pneuma-base/sdk'

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** The enabled plugin that presents the bundle at `path`, by the end of its name, and as what kind; null when none does. */
export function presenterOf(library: Library, path: string): { plugin: Plugin; kind: PresentedKind } | null {
  const name = nameOf(path)
  for (const plugin of library.plugins) for (const kind of plugin.presents ?? []) if (name.endsWith(kind.suffix) && name.length > kind.suffix.length) return { plugin, kind }
  return null
}

export const presentedAt = (library: Library, path: string): PresentedKind | null => presenterOf(library, path)?.kind ?? null

/** Where opening a bundle a plugin presents goes: the plugin's view of it. */
export const presentedLink = (kind: PresentedKind, path: LibraryPath): Link => ({ view: kind.view, params: { path }, target: 'main' })
