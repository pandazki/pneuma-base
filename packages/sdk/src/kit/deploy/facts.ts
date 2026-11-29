// The deploy kit's records, in the plugin's `facts/`, and the pure fold that turns them into what is
// declared and what each target holds. The stored format, `thing` and `on` included, stays as it is:
// libraries already hold records in it.
import { randomBytes } from 'node:crypto'
import type { Instant, LibraryPath } from '../../types.js'
import type { Envelope } from '../records.js'
import type { ContentId, SiteName } from './model.js'
import { tr } from '../../tr.js'

export type ItemId = string & { readonly __brand: 'DeployItemId' }
/** Which target a publish went to (`Target.key`), so records of another target do not count. */
export type TargetKey = string & { readonly __brand: 'TargetKey' }

/** `fingerprint` is the content id the target was given: the kernel fingerprint unless the target has its own. */
export type FactBody =
  | { kind: 'declare'; thing: ItemId; path: LibraryPath; note: string | null }
  | { kind: 'switch'; thing: ItemId; on: boolean }
  | { kind: 'move'; thing: ItemId; from: LibraryPath; to: LibraryPath }
  | { kind: 'remove'; thing: ItemId }
  | { kind: 'publish'; thing: ItemId; target: TargetKey; site: SiteName; fingerprint: ContentId; url: string | null }
  | { kind: 'unpublish'; thing: ItemId; target: TargetKey; site: SiteName }

export type Fact = Envelope & FactBody

/** `decided`: the owner has set its switch, on or off, at least once; until then whether it is published waits on the owner. */
export type Declared = { id: ItemId; path: LibraryPath; on: boolean; decided: boolean; declaredAt: Instant; declaredBy: string; note: string | null }
export type OnTarget = { thing: ItemId; content: ContentId; url: string | null; at: Instant }

export type Deployments = {
  things: Map<ItemId, Declared>
  byPath: Map<LibraryPath, ItemId>
  sites: Map<TargetKey, Map<SiteName, OnTarget>>
  /** A path declared twice, as two machines may before they sync, is one item: the later id points at the first. */
  alias: Map<ItemId, ItemId>
  /** The id of the fact that declared each item: items are listed in that order. */
  declaration: Map<ItemId, string>
}

export const newItemId = () => `d_${randomBytes(5).toString('hex')}` as ItemId

/** A line's body, or why it is not a deploy record. Kinds this version does not know are kept and ignored by the fold. */
export function parseFact(raw: Record<string, unknown>): FactBody | string {
  return typeof raw.kind === 'string' && typeof raw.thing === 'string' ? (raw as unknown as FactBody) : tr`缺少 kind 或 thing`
}

function sitesOn(d: Deployments, target: TargetKey): Map<SiteName, OnTarget> {
  const sites = d.sites.get(target) ?? new Map<SiteName, OnTarget>()
  d.sites.set(target, sites)
  return sites
}

/** Applies one fact. A path names at most one declared item: an item moved onto a declared path replaces that declaration. */
export function apply(d: Deployments, f: Fact): void {
  const id = d.alias.get(f.thing) ?? f.thing
  const item = d.things.get(id)
  switch (f.kind) {
    case 'declare': {
      const there = d.byPath.get(f.path)
      if (there !== undefined) {
        if (there !== f.thing) d.alias.set(f.thing, there)
        return
      }
      d.things.set(f.thing, { id: f.thing, path: f.path, on: false, decided: false, declaredAt: f.at, declaredBy: f.actor.name, note: f.note })
      d.byPath.set(f.path, f.thing)
      d.declaration.set(f.thing, f.id)
      return
    }
    case 'switch':
      if (item) Object.assign(item, { on: f.on, decided: true })
      return
    case 'move': {
      if (!item) return
      const displaced = d.byPath.get(f.to)
      if (displaced !== undefined && displaced !== id) {
        d.things.delete(displaced)
        d.declaration.delete(displaced)
      }
      if (d.byPath.get(item.path) === id) d.byPath.delete(item.path)
      item.path = f.to
      d.byPath.set(f.to, id)
      return
    }
    case 'remove':
      if (!item) return
      d.things.delete(id)
      d.declaration.delete(id)
      if (d.byPath.get(item.path) === id) d.byPath.delete(item.path)
      return
    case 'publish':
      sitesOn(d, f.target).set(f.site, { thing: id, content: f.fingerprint, url: f.url, at: f.at })
      return
    case 'unpublish':
      sitesOn(d, f.target).delete(f.site)
  }
}

/** Applies the facts in the order given, which is the store's id order: by time, then by writer and order within it. */
export function fold(facts: readonly Fact[]): Deployments {
  const d: Deployments = { things: new Map(), byPath: new Map(), sites: new Map(), alias: new Map(), declaration: new Map() }
  for (const f of facts) apply(d, f)
  return d
}
