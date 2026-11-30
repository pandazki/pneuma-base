// The pieces the kernel's own pages share: moments and sizes in words, links to an item's panel and to
// a folder's page, the buttons of the kernel's commands, and the answers to a directory nobody looked into.
import { isObject } from './call.js'
import type { KernelCommandName } from './claims.js'
import { KERNEL_COMMANDS } from './owner-commands.js'
import { when } from './requests.js'
import { formOf, type Action, type ActionInput, type Cell, type InputPick, type Description, type FixedValue, type Instant, type LibraryPath, type Link, type PresentedKind } from '@pneuma-base/sdk'
import { tr } from './tr.js'

// A moment in words is requests.ts's: that module cannot import this one, which reaches it.
export { when }

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let n = bytes / 1024
  let unit = 0
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024
    unit++
  }
  return `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[unit]}`
}

export const itemLink = (path: string): Link => ({ view: 'item', params: { path }, target: 'panel' })
export const folderLink = (dir: string): Link => ({ view: 'files', params: dir === '' ? {} : { dir }, target: 'main' })

export const nameOf = (place: string) => place.slice(place.lastIndexOf('/') + 1)
export const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)$/i
export const modified = (at: string | undefined): Cell => (at ? { text: when(at), muted: true, at: at as Instant } : { text: '' })

export const field = (name: string, label: string, opts: { placeholder?: string; value?: string; pick?: InputPick } = {}): ActionInput => ({
  name,
  label,
  placeholder: opts.placeholder ?? null,
  value: opts.value ?? null,
  options: null,
  ...(opts.pick === undefined ? {} : { pick: opts.pick }),
})

type FormOptions = { fixed?: Record<string, FixedValue>; values?: Record<string, string> }

/** The form of the kernel's command `name`, made from its `params`, so it asks for what the command line takes. */
export const kernelForm = (name: KernelCommandName, opts: FormOptions = {}) => formOf(KERNEL_COMMANDS.find((c) => c.name === name) ?? { name, params: {} }, opts)

export function kernelAction(name: KernelCommandName, label: string, opts: FormOptions & { tone?: Action['tone']; confirm?: string } = {}): Action {
  const { inputs, call } = kernelForm(name, opts)
  return { label, tone: opts.tone ?? 'default', confirm: opts.confirm ?? null, inputs, call }
}

/**
 * Deleting an item for good, from its 「···」. What the owner is asked first follows its kind: an item
 * whose plugin says what deleting one deletes (a link: what it points at stays) is deleted from the
 * library; anything else, a file or a directory, is gone for good.
 */
export function deleteAction(path: LibraryPath, kind: 'file' | 'bundle', presented: PresentedKind | null): Action {
  const name = nameOf(path)
  const confirm =
    presented?.deletes !== undefined
      ? tr`从资料库中删除 ${name}？${presented.deletes}`
      : kind === 'file'
        ? tr`永久删除 ${name}？文件将被删除，无法恢复。`
        : tr`永久删除 ${name}？目录及其中的全部内容将被删除，无法恢复。`
  return { ...kernelAction('delete', tr`删除`, { fixed: { path }, tone: 'danger', confirm }), as: 'menu', icon: 'trash-2' }
}

/** Registering a directory nobody looked into as one item the owner imported: put of what is already there. */
export const asOneItem = (path: LibraryPath): Action => ({
  label: tr`登记为条目`,
  tone: 'default',
  confirm: null,
  inputs: [],
  call: { face: 'agent', verb: 'put', request: { kind: 'register', path, origin: { kind: 'imported', source: null, by: 'owner' }, note: null } },
})

/** Ignoring a directory: it joins the library's ignore rules, so nothing mentions it again. */
export const ignoreAction = (path: LibraryPath): Action => kernelAction('ignore add', tr`忽略`, { fixed: { path, name: false } })

const PROVIDERS: Record<string, string> = { icloud: 'iCloud', dropbox: 'Dropbox', googledrive: 'Google Drive', onedrive: 'OneDrive', box: 'Box' }

/** The placeholder facet of a place whose content a sync service keeps elsewhere, else null. */
export const placeholderOf = (entry: Pick<Description, 'facets'>): Record<string, unknown> | null => {
  const facet = entry.facets?.placeholder
  return isObject(facet) ? facet : null
}

/** Where a placeholder's content is and how big it is there, from its facet. */
export const elsewhereText = (facet: Record<string, unknown>): string =>
  elsewhereWords(typeof facet.provider === 'string' ? facet.provider : null, typeof facet.size_elsewhere === 'number' ? facet.size_elsewhere : null)

/** Where content that is not on this machine is, by the sync service's name, and how big it is there. */
export function elsewhereWords(provider: string | null, size: number | null): string {
  const where = provider === null ? null : (PROVIDERS[provider] ?? provider)
  return [where === null ? tr`内容未下载` : tr`内容位于 ${where}`, size === null ? null : sizeText(size)].filter((s) => s !== null).join(tr`，`)
}

/**
 * What can be done with any item a table lists, said once for the table: archive it, move it, and
 * rename it in place, which is a move within its folder. `{path}` is the item, `{in}` its folder.
 */
export const placeActions = (): { actions: Action[]; rename: Action } => ({
  actions: [
    { label: tr`归档`, tone: 'default', confirm: null, inputs: [], call: { face: 'agent', verb: 'archive', request: { kind: 'archive', path: '{path}' } }, as: 'icon', icon: 'archive', key: 'e' },
    { label: tr`移动`, tone: 'default', confirm: null, inputs: [field('to', tr`新路径`, { value: '{path}', pick: 'place' })], call: { face: 'agent', verb: 'put', request: { kind: 'move', from: '{path}', to: '{to}' } }, as: 'icon', icon: 'folder-input', key: 'm' },
  ],
  rename: { label: tr`重命名`, tone: 'default', confirm: null, inputs: [field('name', tr`新名称`)], call: { face: 'agent', verb: 'put', request: { kind: 'move', from: '{path}', to: '{in}{name}' } }, as: 'icon', icon: 'pencil' },
})
