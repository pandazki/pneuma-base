// The ledger's part of the desktop panel: the items that changed last, and the latest rows of what
// happened, seen or not. From the rows alone: no file is read, except for a presented item's card,
// which the plugin that presents it reads.
import type { Block, FeedGroup, FeedRow, Grant, Instant, PluginTools, TableRow, ViewAnswer } from '@pneuma-base/kernel'
import type { ItemId } from './facts.js'
import { activityAnswer } from './feeds.js'
import { originColumnCell } from './items-page.js'
import { itemPlace, type ItemRow } from './model.js'
import { getAll } from './queries.js'
import type { Records } from './rows.js'
import { ACTIVITY_VIEW, actorCell, counted, ITEMS_VIEW, itemLink, moment, pathCell, shownPath } from './ui.js'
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

/** The pages the panel's rows open over: the library and the activity page, as they open, newest first. */
const LIBRARY = { view: ITEMS_VIEW, params: {} }
const ACTIVITY = { view: ACTIVITY_VIEW, params: {} }

const COLUMNS = [
  { key: 'path', label: tr`路径` },
  { key: 'origin', label: tr`来源` },
  { key: 'who', label: tr`执行者` },
  { key: 'at', label: tr`时间` },
]

/**
 * The panel's two sections: the latest items and the latest rows of the activity page. In the main
 * window each opens in the side panel over the page that lists it, the library or the activity page,
 * where it is among the first rows. `presented`: how the plugin that presents a directory item shows
 * it, if one does.
 */
export async function deskAnswer(recs: Records, latest: readonly ItemRow[], grants: readonly Grant[], titles: ReadonlyMap<string, string>, now: Instant, presented: PluginTools['presented']): Promise<ViewAnswer> {
  const rows: TableRow[] = await Promise.all(
    latest.map(async (item) => {
      const shown = item.bundle ? await presented(item.path) : null
      return {
        key: item.id,
        cells: { path: { ...pathCell(item), text: shownPath(item), ...(shown === null ? {} : { icon: shown.icon }) }, origin: originColumnCell(item.origin, item.entered.how), who: actorCell(item.entered.actor, grants), at: moment(item.last.at) },
        link: { ...itemLink(item.path), over: { ...LIBRARY, row: item.id } },
        actions: [],
        place: { ...itemPlace(item), ...(shown?.card ? { card: shown.card } : {}) },
      }
    }),
  )
  const activity = await activityAnswer(recs, {}, grants, titles, now, [], DESK_ROWS)
  // The first rows, one list, newest first: the days, scenes and paging stay on the activity page.
  const found = activity.blocks.find((b): b is Extract<Block, { kind: 'feed' }> => b.kind === 'feed')
  const rowsOf = (g: FeedGroup): FeedRow[] => [...g.rows, ...(g.groups ?? []).flatMap(rowsOf)]
  const latestRows = (found?.groups ?? [])
    .flatMap(rowsOf)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .map((row) => (row.link?.target === 'panel' ? { ...row, link: { ...row.link, over: { ...ACTIVITY, row: row.key } } } : row))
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
