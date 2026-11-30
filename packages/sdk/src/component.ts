// A plugin's own component, `@pneuma-base/sdk/component`: an ES module in the plugin's `ui` directory
// that the page imports and draws in place, with no frame, for a `component` block and for an item the
// plugin presents (`PresentedKind.preview`). The page gives it an element inside a shadow root of its
// own, so styles keep to their side, and the design tokens of /plugin-kit/frame.css (`FRAME_TOKENS`) are
// inherited into it. For completions in a plain JS module:
//   /** @type {import('@pneuma-base/sdk/component').ComponentMount<MyData>} */
//   export function mount(root, host) { … }
import type { Locale } from './i18n.js'
import type { LibraryPath } from './types.js'

/**
 * Where the component is drawn: `page`, a plugin's view in the main area; `panel`, the item panel;
 * `desk`, the Mac app's desk panel, a glass panel 336 to 536 points wide on a transparent ground,
 * where the component fills the room it is given.
 */
export type ComponentWhere = 'page' | 'panel' | 'desk'

/**
 * What the component is mounted and updated with. `data`: what the plugin gave it, written with `tr`, so
 * it carries every word the component shows, labels for buttons and regions too. `text`: the same in
 * words, what screen readers and the command line get. `path`: the item it draws, or null. `lang` and
 * `scheme`: the product's language and the page's colour scheme now. `webRoot`: the read-only base
 * address of the item's web root (`PresentedKind.webRoot`), ending in a slash, or null when the block
 * has no `path` or the kind has no web root; the pages under it are authored content, which the
 * component shows only in `<iframe sandbox="allow-scripts">`. `fileUrl(path)`: the address the page
 * reads a library file at, for an `<img>` or a `<video>`.
 */
export type ComponentHost<T = unknown> = {
  readonly data: T
  readonly text: string
  readonly path: LibraryPath | null
  readonly where: ComponentWhere
  readonly lang: Locale
  readonly scheme: 'light' | 'dark'
  readonly webRoot: Promise<string | null>
  fileUrl(path: string): string
}

/**
 * What `mount` answers: `update(next)`, called with a new host when the view was fetched again or the
 * scheme or the language changed; `unmount()`, called when the block goes. Without `update` the page
 * unmounts the component and mounts it again.
 */
export type ComponentHandle<T = unknown> = { update?(next: ComponentHost<T>): void; unmount?(): void }

/** The page's `HTMLElement` where the DOM's types are loaded, as in a page's code; the sdk itself compiles without them. */
export type ComponentRoot = typeof globalThis extends { HTMLElement: { prototype: infer E } } ? E : object

/**
 * The module's one export: draws into `root`, an element inside an open shadow root the page made for
 * it, and answers how to update and remove what it drew. A mount that throws, or a module that cannot be
 * loaded, leaves the block's `text` in its place.
 */
export type ComponentMount<T = unknown> = (root: ComponentRoot, host: ComponentHost<T>) => ComponentHandle<T> | void

/** The module as the page imports it. */
export type ComponentModule<T = unknown> = { mount: ComponentMount<T> }
