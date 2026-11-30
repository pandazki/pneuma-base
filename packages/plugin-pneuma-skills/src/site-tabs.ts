import { posix } from 'node:path'
import { isFailure, parseLibraryPath, type Block, type LibraryPath, type Link, type PluginContext } from '@pneuma-base/kernel'
import { binding, identity } from './ingest.js'
import { tr } from './tr.js'
import { workAt } from './work-files.js'
import { isWebcraftSite, type WorkManifest } from './work-manifest.js'

async function siteGroup(ctx: PluginContext, path: LibraryPath) {
  const key = await identity(ctx, path).read()
  if (!key) return undefined
  const { rows } = await ctx.tools.storage.records.get('sites', [key])
  return rows[0]?.fields?.group
}

export async function siteTabs(ctx: PluginContext, path: LibraryPath, work: WorkManifest, target: Link['target']): Promise<Block[]> {
  if (!isWebcraftSite(work) || ctx.tools.regionOf(path) !== 'content') return []
  const group = await siteGroup(ctx, path)
  const candidates = new Set<LibraryPath>([path])
  if (group) {
    let after: string | undefined
    do {
      const page = await ctx.tools.storage.records.where('sites', 'group', group, { after, limit: 500 })
      for (const row of page.rows) {
        const peer = await binding(ctx, row.key).read()
        if (peer && ctx.tools.regionOf(peer) === 'content') candidates.add(peer)
      }
      after = page.more?.after
    } while (after)
  }
  const folder = posix.dirname(path)
  // Libraries collected by an older plugin may have no site index and no live source on this Mac.
  if (!group && work.project && /^Pneuma Skills\/[^/]+$/.test(folder) && folder !== 'Pneuma Skills/Quick Sessions') {
    let after: string | undefined
    do {
      const page = await ctx.tools.storage.overview(folder, { after, limit: 500 })
      if (isFailure(page)) throw new Error(folder + ': ' + page.reason)
      for (const entry of page.entries) {
        if (entry.kind !== 'dir' || !entry.place.endsWith('.pneuma-skills')) continue
        const peer = parseLibraryPath(ctx.library.root, entry.place)
        if (peer) candidates.add(peer)
      }
      after = page.more?.after
    } while (after)
  }
  const sites: { path: LibraryPath; title: string }[] = []
  for (const peer of candidates) {
    const other = peer === path ? work : (await workAt(ctx, peer))?.work
    if (!other || !isWebcraftSite(other)) continue
    if (!group && other.project !== work.project && other.sessionKey !== work.sessionKey) continue
    sites.push({ path: peer, title: other.title })
  }
  if (sites.length < 2) return []
  sites.sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path))
  const titles = new Set<string>()
  const duplicates = new Set<string>()
  for (const site of sites) {
    if (titles.has(site.title)) duplicates.add(site.title)
    titles.add(site.title)
  }
  const tabs = sites.map(site => {
    const params = { path: site.path }
    const panel: Link = { view: 'item', params, target: 'panel' }
    const main: Link = { view: 'pneuma-skills.work', params, target: 'main' }
    const label = duplicates.has(site.title) ? posix.basename(site.path, '.pneuma-skills') + ' · ' + posix.dirname(site.path) : site.title
    return { key: site.path, label, link: target === 'panel' ? panel : main, counterpart: target === 'panel' ? main : panel }
  })
  return [{ kind: 'view-tabs', label: tr`站点`, selected: path, tabs }]
}
