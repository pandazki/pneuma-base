// 未读 on the ledger's pages: an item an agent added that the person viewing the page has neither opened
// since nor looked past with 全部标为已读 (model.ts isUnseen). One pass over a page's answer marks the
// place of each row whose item is 未读 to them; the page draws the mark. Agents are shown nothing.
import type { ActorId, Block, FeedGroup, LibraryPath, RowPlace, ViewAnswer } from '@pneuma-base/kernel'
import type { ItemId } from './facts.js'
import { isUnseen, type ItemRow } from './model.js'
import { getAll, lookOf } from './queries.js'
import type { Records } from './rows.js'

/** Every place a page's rows stand for: a feed's and a table's, in sections too. */
function placesIn(blocks: readonly Block[]): RowPlace[] {
  const ofGroup = (g: FeedGroup): RowPlace[] => [...g.rows.flatMap((r) => (r.place ? [r.place] : [])), ...(g.groups ?? []).flatMap(ofGroup)]
  return blocks.flatMap((b) => (b.kind === 'feed' ? b.groups.flatMap(ofGroup) : b.kind === 'table' ? b.rows.flatMap((r) => (r.place ? [r.place] : [])) : b.kind === 'section' ? placesIn(b.blocks) : []))
}

export async function markUnseen(answer: ViewAnswer, records: Pick<Records, 'get'>, viewer: ActorId | null): Promise<ViewAnswer> {
  if (viewer === null) return answer
  const places = placesIn(answer.blocks).filter((p) => p.kind === 'file' || p.kind === 'bundle')
  if (places.length === 0) return answer
  const held = await getAll<{ id: ItemId }>(records, 'paths', [...new Set(places.map((p) => p.path))])
  const items = await getAll<ItemRow>(records, 'items', [...new Set([...held.values()].map((h) => h.id))])
  const look = await lookOf(records, viewer)
  const unseen = (path: LibraryPath) => {
    const item = items.get(held.get(path)?.id ?? '')
    return item !== undefined && isUnseen(item, viewer, look)
  }
  for (const place of places) if (unseen(place.path)) place.unseen = true
  return answer
}
