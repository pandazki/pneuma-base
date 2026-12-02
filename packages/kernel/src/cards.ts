// The cards of presented items on a page: each place of a directory item a plugin presents carries
// that plugin's card, whichever page lists it, so its tile and thumbnail are the same everywhere.
import type { Block, Context, FeedGroup, ItemCard, LibraryPath, RowPlace } from '@pneuma-base/sdk'
import { pluginContext } from './pipeline.js'
import { presenterOf } from './presented.js'

/** The card of the plugin that presents the bundle at `path`, asked with that plugin's context; null when none presents it, it gives none or it fails. */
async function cardOf(ctx: Context, path: LibraryPath): Promise<ItemCard | null> {
  const at = presenterOf(ctx.library, path)
  return at?.kind.card === undefined ? null : await at.kind.card(path, pluginContext(ctx, at.plugin.name)).catch(() => null)
}

const wants = (place: RowPlace | undefined): place is RowPlace => place !== undefined && place.kind === 'bundle' && place.card === undefined

function placesIn(blocks: readonly Block[]): RowPlace[] {
  const ofGroup = (g: FeedGroup): RowPlace[] => [...g.rows.flatMap((r) => (wants(r.place) ? [r.place] : [])), ...(g.groups ?? []).flatMap(ofGroup)]
  return blocks.flatMap((b) =>
    b.kind === 'section' ? placesIn(b.blocks) : b.kind === 'table' ? b.rows.flatMap((r) => (wants(r.place) ? [r.place] : [])) : b.kind === 'feed' ? b.groups.flatMap(ofGroup) : [],
  )
}

/** The page's blocks with each place of a presented item that has no card carrying its plugin's; each item is asked once. */
export async function withCards(ctx: Context, blocks: Block[]): Promise<Block[]> {
  const paths = [...new Set(placesIn(blocks).map((p) => p.path))]
  if (paths.length === 0) return blocks
  const found = new Map((await Promise.all(paths.map(async (path) => [path, await cardOf(ctx, path)] as const))).flatMap(([path, card]) => (card === null ? [] : [[path, card] as const])))
  if (found.size === 0) return blocks
  const carded = <T extends { place?: RowPlace }>(row: T): T => {
    const card = wants(row.place) ? found.get(row.place.path) : undefined
    return card === undefined || row.place === undefined ? row : { ...row, place: { ...row.place, card } }
  }
  const group = (g: FeedGroup): FeedGroup => ({ ...g, rows: g.rows.map(carded), ...(g.groups ? { groups: g.groups.map(group) } : {}) })
  const each = (b: Block): Block =>
    b.kind === 'section' ? { ...b, blocks: b.blocks.map(each) } : b.kind === 'table' ? { ...b, rows: b.rows.map(carded) } : b.kind === 'feed' ? { ...b, groups: b.groups.map(group) } : b
  return blocks.map(each)
}
