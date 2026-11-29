// What the management UI shows, in the kernel's block types only: its section of the item
// panel, and the page of every versioned item. Pure.
import { formOf, type Action, type Block, type Cell, type ItemSection, type LibraryPath, type Link, type Paging, type Tag, type TableRow, type ViewAnswer, type ViewDecl } from '@pneuma-base/kernel'
import { VERSION_EXPORT, VERSION_PRUNE, VERSION_RESTORE } from './commands.js'
import { latest, type Item, type Version } from './model.js'
import { aboutVersion, archived, minute, whoText } from './text.js'

/** The owner as the pages name it, which the owner reads; text an agent or the command line reads says 所有者. */
const ME = tr`我`
import type { DiskState } from './versions.js'
import { tr } from './tr.js'

export const ITEMS_VIEW: ViewDecl = {
  id: 'version.items',
  title: tr`版本管理`,
  icon: 'git-branch',
  nav: true,
  filters: [{ name: 'archived', label: tr`已归档`, options: [{ value: 'hide', label: tr`使用中` }, { value: 'show', label: tr`包含已归档` }], default: 'hide' }],
}

const itemLink = (path: string): Link => ({ view: 'item', params: { path }, target: 'panel' })

function versionTag(item: Item, v: Version, state: DiskState): Tag | null {
  if (v.pruned) return { text: tr`已清除`, tone: 'neutral' }
  // The latest is the current one: said only where there are others to tell it from.
  if (v === latest(item) && state === 'current') return item.versions.length > 1 ? { text: tr`当前`, tone: 'neutral' } : null
  if (v.via === 'outside') return { text: tr`外部修改`, tone: 'warn' }
  return null
}

/** The versions whose content is kept, newest first, as a choice; the one before the latest is chosen. */
function versionChoice(item: Item) {
  const kept = item.versions.filter((v) => !v.pruned).toReversed()
  return {
    values: { version: String((kept[1] ?? kept[0])?.n ?? '') },
    choices: { version: kept.map((v) => ({ value: String(v.n), label: tr`版本 ${v.n} · ${minute(v.at)}${v.note ? ` · ${v.note}` : ''}` })) },
  }
}

function actions(item: Item): Action[] {
  const fixed = { path: item.path }
  const exported: Action = { label: tr`导出`, tone: 'default', confirm: null, ...formOf(VERSION_EXPORT, { fixed, ...versionChoice(item) }) }
  const restored: Action = {
    label: tr`恢复此版本`,
    tone: 'default',
    confirm: tr`将所选版本恢复到 ${item.path}，并记录为新版本。当前内容已是一个版本，不会丢失。`,
    ...formOf(VERSION_RESTORE, { fixed, ...versionChoice(item) }),
  }
  // 「为当前版本添加说明」 writes the current version's note, as the command line's say version does.
  const noted: Action = {
    label: tr`为当前版本添加说明`,
    tone: 'default',
    confirm: null,
    inputs: [{ name: 'note', label: tr`说明`, placeholder: tr`此版本修改的内容`, value: latest(item)?.note ?? null, options: null }],
    call: { face: 'agent', verb: 'say', request: { kind: 'version', about: item.path, text: '{note}', args: {} } },
  }
  const kept = item.versions.filter((v) => !v.pruned).length
  const pruned: Action = {
    label: tr`仅保留最近版本`,
    tone: 'danger',
    confirm: tr`将清除 ${item.path} 更早的版本，仅属于这些版本的内容一并删除，此操作不可撤销。`,
    ...formOf(VERSION_PRUNE, { fixed, values: { keep: String(Math.max(1, Math.min(kept, 3))) } }),
  }
  return archived(item) ? [exported, pruned] : [exported, restored, noted, pruned]
}

const STATE_NOTE: Record<Exclude<DiskState, 'current'>, string> = {
  changed: tr`当前内容已被外部修改，尚未记录为版本；Agent 执行 check 时记录。`,
  missing: tr`此路径当前不存在；可恢复任一版本。`,
}

/** A declared item: its versions newest first, with export and restore. */
export function itemSection(item: Item, state: DiskState): ItemSection {
  const timeline: Block = {
    kind: 'timeline',
    entries: item.versions.toReversed().map((v) => ({ at: v.at, title: { text: tr`版本 ${v.n}` }, lines: aboutVersion(v, ME), tag: versionTag(item, v, state) })),
  }
  const note: Block[] = state === 'current' ? [] : [{ kind: 'text', tone: 'warn', text: STATE_NOTE[state] }]
  return { title: tr`版本`, blocks: [...note, timeline, { kind: 'actions', actions: actions(item) }] }
}

/** An item nobody declared: what that means, and the declaration as a button. */
export function undeclaredSection(path: LibraryPath): ItemSection {
  const declare: Action = {
    label: tr`启用版本管理`,
    tone: 'default',
    confirm: null,
    inputs: [],
    call: { face: 'agent', verb: 'say', request: { kind: 'versioned', about: path, text: null, args: {} } },
  }
  return {
    title: tr`版本`,
    blocks: [
      { kind: 'text', tone: 'neutral', text: tr`未启用版本管理：添加新内容时，不保留旧版本。` },
      { kind: 'actions', actions: [declare] },
    ],
  }
}

function stateTag(item: Item, state: DiskState): Tag {
  if (state === 'missing') return { text: tr`已缺失`, tone: 'bad' }
  if (archived(item)) return { text: tr`已归档`, tone: 'neutral' }
  return state === 'changed' ? { text: tr`有未记录的修改`, tone: 'warn' } : { text: tr`已记录`, tone: 'good' }
}

/** Every change written down is the usual state: the page leaves it unsaid, the text form says it. */
const stateCell = (item: Item, state: DiskState): Cell => {
  const tag = stateTag(item, state)
  return state !== 'missing' && state !== 'changed' && !archived(item) ? { text: tag.text, muted: true, normal: true } : { text: '', tag }
}

/** A page of the items declared versioned that are in the library. */
export function itemsPage(items: { thing: Item; state: DiskState }[], page: Paging): ViewAnswer {
  const rows: TableRow[] = items.map(({ thing: item, state }) => {
    const last = latest(item)
    return {
      key: item.id,
      cells: {
        path: { text: item.path, mono: true, link: itemLink(item.path) },
        versions: { text: tr`${item.versions.length} 个版本`, muted: true },
        note: { text: last?.note ?? '', muted: true },
        by: { text: last ? whoText(last.by, ME) : '', muted: true },
        latest: last ? { text: minute(last.at), at: last.at, muted: true } : { text: '' },
        state: stateCell(item, state),
      },
      link: itemLink(item.path),
      actions: [],
    }
  })
  const columns = [
    { key: 'path', label: tr`路径` },
    { key: 'versions', label: tr`版本` },
    { key: 'note', label: tr`最新版本说明` },
    { key: 'by', label: tr`执行者` },
    { key: 'latest', label: tr`时间` },
    { key: 'state', label: tr`状态` },
  ]
  const empty = tr`暂无受版本管理的条目。可在条目面板中启用版本管理。`
  return { title: ITEMS_VIEW.title, subtitle: null, blocks: [{ kind: 'table', columns, rows, empty, page }] }
}
