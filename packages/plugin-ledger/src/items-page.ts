// The library page: the items of a kind in a folder, a page at a time, with the tree of the open
// folders and the closed directories right in the folder; and the query that reads its rows (`itemsPage`).
import { pageAt, pagingOf, placeActions, probeWords, type Block, type Cell, type Grant, type LibraryPath, type PluginContext, type Probe, type Tag, type TableRow, type TreeNode, type ViewAnswer } from '@pneuma-base/kernel'
import type { How, ItemId } from './facts.js'
import { archived, stateOfRow, type ItemRow, type OriginLike } from './model.js'
import { counters, getAll, statusList } from './queries.js'
import { pagesOf } from './rows.js'
import { actorCell, counted, folderLink, ITEMS_VIEW, itemLink, MARK_TONE, moment, originCell, pathCell, SHOWS, shownPath, STATE_TONE, STATUS_VIEW } from './ui.js'
import { closedActions, closedLooks } from './unowned.js'
import { MARK_LABEL, originLabel, STATE_LABEL, type ItemView } from './views.js'
import { storedOrigin } from './words.js'
import { records } from './writing.js'
import { tr } from './tr.js'

// In the library's table, generated is what most items are and goes unsaid; imported is said, and who imported it is in the next column.
export const originColumnCell = (origin: OriginLike, how: How): Cell =>
  origin.kind === 'made' && how !== 'observed' ? { text: originLabel(origin, how), muted: true, normal: true } : origin.kind === 'brought' && how !== 'observed' ? { text: tr`导入`, muted: true } : originCell(origin, how)
const stateText = (state: ItemView['state']) => (state.kind === 'moved' ? tr`已移动到 ${state.to}` : STATE_LABEL[state.kind])
const stateTag = (state: ItemView['state']): Tag => ({ text: stateText(state), tone: STATE_TONE[state.kind] })

/** A normal state is grey words; a departure from it is a tag, the worst mark on the basis before the state. */
function stateCell(item: ItemRow): Cell {
  const gone = item.marks.some((k) => k.startsWith('gone:'))
  const stale = item.marks.some((k) => k.startsWith('stale:'))
  if (gone || stale) return { text: '', tag: { text: MARK_LABEL[gone ? 'source-gone' : 'stale'], tone: MARK_TONE[gone ? 'source-gone' : 'stale'] } }
  const state = stateOfRow(item)
  return state.kind === 'consistent' ? { text: STATE_LABEL.consistent, muted: true, normal: true } : { text: '', tag: stateTag(state) }
}

/** Where a path is: its folder, after `dir` it is shown in; '' for one right in `dir`. */
const folderIn = (path: string, dir: string): string => {
  const inside = dir === '' ? path : path.slice(dir.length + 1)
  const cut = inside.lastIndexOf('/')
  return cut < 0 ? '' : inside.slice(0, cut)
}

/** The open directories as a tree: each with how many registered items lie under it, folders before their children, by name. */
function folderTree(dirs: readonly { path: string; count: number }[], strip = ''): TreeNode[] {
  type Folder = { count: number; children: Map<string, Folder> }
  const root: Folder = { count: 0, children: new Map() }
  for (const { path, count } of dirs) {
    let at = root
    const parts = path.slice(strip.length).split('/')
    for (const [i, part] of parts.entries()) {
      const next = at.children.get(part) ?? { count: 0, children: new Map() }
      at.children.set(part, next)
      if (i === parts.length - 1) next.count = count
      at = next
    }
  }
  const nodes = (folder: Folder, prefix: string): TreeNode[] =>
    [...folder.children]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([name, f]) => ({ value: `${prefix}${name}`, label: name, count: f.count, children: nodes(f, `${prefix}${name}/`) }))
  return nodes(root, '')
}

// Who and where it came from step aside first when the panel needs the room; the panel has both.
const COLUMNS = [
  { key: 'path', label: tr`路径` },
  { key: 'origin', label: tr`来源`, optional: true },
  { key: 'who', label: tr`执行者`, optional: true },
  { key: 'state', label: tr`状态` },
  { key: 'at', label: tr`时间` },
]

/** One page of the library: the rows, the cursor of what follows, the counts and folders, the view's parameters and how many rows a page holds. */
export type ItemsPage = {
  show: string
  dir: string
  items: ItemRow[]
  after: string | null
  counts: Record<string, number>
  tree: { path: string; count: number }[]
  params: Record<string, string>
  size: number
  /** The closed directories right in the folder, the first of them with what a look into each found, and how many there are. */
  closed: { rows: { path: LibraryPath; look: Probe | null }[]; count: number }
}

/** The library page: the items `show` keeps in the folder `dir`, a page of them, with a tree of the open folders and how many each holds. */
export function itemsAnswer(page: ItemsPage, grants: readonly Grant[]): ViewAnswer {
  const { show, dir, items } = page
  // Rows stand under the folder they are in, said once: the name is all a row says of its path.
  const rows: TableRow[] = items.map((item) => {
    const path = shownPath(item)
    const group = folderIn(path, dir)
    return {
      key: item.id,
      cells: {
        path: { ...pathCell(item), text: group === '' ? path.slice(dir === '' ? 0 : dir.length + 1) : path.slice(path.lastIndexOf('/') + 1) },
        origin: originColumnCell(item.origin, item.entered.how),
        who: actorCell(item.entered.actor, grants),
        state: stateCell(item),
        at: moment(item.last.at),
      },
      link: itemLink(item.path),
      actions: [],
      ...(group === '' ? {} : { group: dir === '' ? group : `${dir}/${group}` }),
      place: { path: item.path, kind: item.bundle ? 'bundle' : 'file', token: item.now?.token ?? item.token },
    }
  })
  const empty =
    show !== '' || dir !== ''
      ? tr`暂无条目`
      : tr`暂无已登记条目。资料库中原有的文件列在「状态」页，可在该页登记为条目。`
  const shown = page.counts[show] ?? 0
  const tree: Block = { kind: 'tree', param: 'dir', selected: dir, nodes: [{ value: '', label: tr`全部`, count: null, children: folderTree(page.tree, show === 'archived' ? '_archive/' : '') }] }
  // A folder's count is of everything in it, so only the whole of it has an exact total; a kind of item in a folder counts as far as the page goes.
  const inFolder = page.tree.find((t) => t.path === (show === 'archived' ? `_archive/${dir}` : dir))?.count
  const exact = dir === '' ? shown : show === '' ? inFolder : undefined
  const at = { view: ITEMS_VIEW, params: page.params, rows: page.size, shown: rows.length, next: page.after }
  const paging = pagingOf(exact === undefined ? { ...at, total: rows.length + (page.after === null ? 0 : 1), atLeast: page.after !== null } : { ...at, total: exact })
  // Archived items are taken back one by one, from their own panel.
  const table: Block = { kind: 'table', columns: COLUMNS, rows, empty, page: paging, ...(show === 'archived' ? {} : { each: placeActions() }) }
  // How many: the tabs say it for the library, the tree for each folder.
  return { title: tr`资料库`, subtitle: null, blocks: [tree, table, ...closedBlocks(page.closed)], filters: [{ name: 'show', options: SHOWS.map((o) => ({ ...o, count: page.counts[o.value] ?? 0 })) }] }
}

/** The closed directories of a folder: each one row with what a look into it found and its three answers, opening to its first level. */
function closedBlocks(closed: ItemsPage['closed']): Block[] {
  if (closed.count === 0) return []
  const items = closed.rows.map(({ path, look }) => ({
    cell: { text: `${path.slice(path.lastIndexOf('/') + 1)}/`, mono: true, icon: 'folder-dot' as const, link: folderLink(path) },
    note: look === null ? null : probeWords(look),
    actions: closedActions(path, look),
  }))
  const all: Block[] = closed.count > closed.rows.length ? [{ kind: 'list', items: [{ cell: { text: tr`查看全部 ${closed.count} 个`, icon: 'list', link: { view: STATUS_VIEW, params: { kind: 'closed' }, target: 'main' } }, note: null, actions: [] }] }] : []
  return [counted(tr`未登记的目录`, closed.count, [{ kind: 'list', items }, ...all])]
}

// ---- the page's rows ----

const TREE_MAX = 2000

/** The library page's rows: by latest change for the whole library, by path within a folder, a page at a time. */
export async function itemsPage(ctx: PluginContext, params: Record<string, string>, size: number): Promise<ItemsPage> {
  const recs = records(ctx)
  const show = params.show ?? ''
  const dir = params.dir ?? ''
  const { after } = pageAt(params)
  const c = await counters(recs)
  const n = (k: string) => c[`class:${k}`] ?? 0
  const counts = { '': n('brought') + n('made') + n('adopted'), imported: n('brought'), generated: n('made'), archived: n('archived') }
  // The class the rows keep the page's word under; null for a word that names none, which shows nothing.
  const cls = show === '' || show === 'archived' ? show : storedOrigin(show)
  const inShow = (item: ItemRow) => cls !== null && (cls === 'archived' ? archived(item) : !archived(item) && (cls === '' || item.origin.kind === cls))
  let items: ItemRow[] = []
  let next: string | null = null
  if (dir === '') {
    const opts = { limit: size, ...(after === undefined ? {} : { after }) }
    const page = cls === null ? { rows: [], more: null } : cls === '' ? await recs.where<{ id: ItemId }>('bytime', 'live', 'y', opts) : await recs.where<{ id: ItemId }>('bytime', 'show', cls, opts)
    const rows = await getAll<ItemRow>(recs, 'items', page.rows.map((r) => r.value.id))
    items = page.rows.flatMap((r) => rows.get(r.value.id) ?? [])
    next = page.more?.after ?? null
  } else {
    const prefix = `${show === 'archived' ? ctx.tools.archivedPath(dir as LibraryPath) : dir}/`
    let at = after
    for (let pages = 0; items.length < size && pages < 5; pages++) {
      const page = await recs.under<{ id: ItemId }>('paths', prefix, { limit: size - items.length, ...(at === undefined ? {} : { after: at }) })
      const rows = await getAll<ItemRow>(recs, 'items', page.rows.map((r) => r.value.id))
      items.push(...page.rows.flatMap((r) => rows.get(r.value.id) ?? []).filter((i) => !i.removed && i.absorbedInto === null && inShow(i)))
      next = page.more?.after ?? null
      if (next === null) break
      at = next
    }
  }
  const tree: { path: string; count: number }[] = []
  for await (const page of pagesOf<number>(recs, 'dirs', show === 'archived' ? '_archive/' : '', 1000)) {
    tree.push(...page.filter((r) => (show === 'archived' ? true : r.key !== '_archive' && !r.key.startsWith('_archive/'))).map((r) => ({ path: r.key, count: r.value })))
    if (tree.length >= TREE_MAX) break
  }
  const closed = show === 'archived' ? { rows: [], count: 0 } : await closedIn(ctx, dir)
  return { show, dir, items, after: next, counts, tree, params, size, closed }
}

/** How many closed directories the library page lists in a folder before the way to all of them. */
const CLOSED_SHOWN = 20

/** The closed directories right inside `dir`, as the last looks marked them, the first of them with what a look into each found. */
async function closedIn(ctx: PluginContext, dir: string): Promise<ItemsPage['closed']> {
  const all = (await statusList(records(ctx), 'closed', false, 1000)).rows.filter((m) => (m.path.includes('/') ? m.path.slice(0, m.path.lastIndexOf('/')) : '') === dir)
  const first = all.slice(0, CLOSED_SHOWN).map((m) => m.path)
  const looks = await closedLooks(ctx, first)
  return { rows: first.map((path) => ({ path, look: looks.get(path) ?? null })), count: all.length }
}
