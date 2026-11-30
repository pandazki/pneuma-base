// The ledger's part of the desktop panel: the items that changed last, and the latest rows of what
// happened, seen or not. From the rows alone: no file is read.
import type { Block, FeedGroup, FeedRow, Grant, Instant, Link, PresentedKind, TableRow, ViewAnswer } from '@pneuma-base/kernel'
import type { ItemId } from './facts.js'
import { activityAnswer } from './feeds.js'
import { originColumnCell } from './items-page.js'
import type { ItemRow } from './model.js'
import { getAll } from './queries.js'
import type { Records } from './rows.js'
import { actorCell, counted, folderLink, moment, pathCell, previewLink, shownPath } from './ui.js'
import { tr } from './tr.js'

/** How many items, and how many rows of what happened, the panel is given: its large size shows them all, the smaller ones the first. */
const DESK_ITEMS = 6
const DESK_ROWS = 6

/** The items not archived, the one changed last first. */
export async function latestItems(recs: Records): Promise<ItemRow[]> {
  const page = await recs.where<{ id: ItemId }>('bytime', 'live', 'y', { limit: DESK_ITEMS })
  const rows = await getAll<ItemRow>(recs, 'items', page.rows.map((r) => r.value.id))
  return page.rows.flatMap((r) => rows.get(r.value.id) ?? [])
}

const COLUMNS = [
  { key: 'path', label: tr`路径` },
  { key: 'origin', label: tr`来源` },
  { key: 'who', label: tr`执行者` },
  { key: 'at', label: tr`时间` },
]

/** Where a directory item opens in the main window: the view of the plugin that presents its kind, else its first level. */
function bundleLink(path: ItemRow['path'], presented: readonly PresentedKind[]): Link {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const kind = presented.find((k) => name.endsWith(k.suffix) && name.length > k.suffix.length)
  return kind === undefined ? folderLink(path) : { view: kind.view, params: { path }, target: 'main' }
}

/**
 * The panel's two sections: the latest items, each a place the panel can drag out, and the latest rows
 * of the activity page. `presented`: the kinds of directory item the enabled plugins present.
 */
export async function deskAnswer(recs: Records, latest: readonly ItemRow[], grants: readonly Grant[], titles: ReadonlyMap<string, string>, now: Instant, presented: readonly PresentedKind[] = []): Promise<ViewAnswer> {
  const rows: TableRow[] = latest.map((item) => ({
    key: item.id,
    cells: { path: { ...pathCell(item), text: shownPath(item) }, origin: originColumnCell(item.origin, item.entered.how), who: actorCell(item.entered.actor, grants), at: moment(item.last.at) },
    // In the main window a file is shown on the library page at its folder, and a directory item opens to its first level or its plugin's view.
    link: item.bundle ? bundleLink(item.path, presented) : previewLink(item.path),
    actions: [],
    place: { path: item.path, kind: item.bundle ? 'bundle' : 'file', token: item.now?.token ?? item.token },
  }))
  const activity = await activityAnswer(recs, {}, grants, titles, now, [], DESK_ROWS)
  // The first rows, one list, newest first: the days, scenes and paging stay on the activity page.
  const found = activity.blocks.find((b): b is Extract<Block, { kind: 'feed' }> => b.kind === 'feed')
  const rowsOf = (g: FeedGroup): FeedRow[] => [...g.rows, ...(g.groups ?? []).flatMap(rowsOf)]
  const latestRows = (found?.groups ?? []).flatMap(rowsOf).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  const feed: Block = { kind: 'feed', groups: latestRows.length > 0 ? [{ title: '', count: null, rows: latestRows }] : [], empty: tr`暂无记录` }
  return {
    title: tr`桌面面板`,
    subtitle: null,
    blocks: [
      counted(tr`最新条目`, null, [{ kind: 'table', columns: COLUMNS, rows, empty: tr`暂无条目` }]),
      counted(tr`最近动态`, null, [feed]),
    ],
  }
}
