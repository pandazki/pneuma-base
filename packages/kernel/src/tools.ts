// The kernel's helpers on a plugin's context, `PluginContext.tools`, bound to the operation's library:
// storage in its own words, at the places a plugin's records point, through the one door.
import { isFailure, type Context, type LibraryPath, type Pass, type Place, type PlaceReader, type PlaceStore, type PluginName, type PluginStorage, type PluginTools, type WriteSource } from '@pneuma-base/sdk'
import { witnessSyncRead } from './provenance.js'
import { registerPage } from './backfill.js'
import { changesWithin } from './changes.js'
import { archivedPath, originalPath, parseLibraryPath, regionOf } from './paths.js'
import { PLACE as REQUESTS } from './requests.js'
import { storageOf, type Area, type Source, type Storage, type StorageProgress } from './storage.js'
import { probedOf } from './probes.js'
import { pluginContext } from './pipeline.js'
import { presentedLink, presenterOf } from './presented.js'
import { loggedStorage } from './tool-log.js'
import { rankHits, searchTerms, SENTENCE_HITS } from './terms.js'
import { enclosingBundle, markBundle, ITEM_FILES, ITEM_RULE, whatIs } from './items.js'
import { tr } from './tr.js'

/** What storage is doing to a place while it reports progress. */
type StorageStep = 'read' | 'write'

/** Hears storage's progress on one read or write of the place, for the operation's named whole pass. */
type StorageHeard = (place: Place, step: StorageStep, progress: StorageProgress) => void

/** A step under way, in words: the place, and how many of its files are done. */
const STEP_WORDS: Record<StorageStep, (place: Place, p: StorageProgress) => string> = {
  read: (place, p) => tr`正在读取 ${place}：${p.files} / ${p.total_files} 个文件`,
  write: (place, p) => tr`正在写入 ${place}：${p.files} / ${p.total_files} 个文件`,
}

/**
 * The channel of a named whole pass as a plugin gets it: its own reports go through as they are, and
 * storage's progress on a read or write under way joins the last of them, so the pass keeps its count
 * and its line says which directory is being read and how far.
 */
export function relayedPass(pass: Pass): { pass: Pass; heard: StorageHeard } {
  let last = { done: 0, total: null as number | null, atLeast: false, text: '' }
  return {
    pass: {
      report(p) {
        last = { done: p.done, total: p.total, atLeast: p.atLeast === true, text: p.text }
        pass.report(p)
      },
      stopped: () => pass.stopped(),
    },
    heard(place, step, p) {
      if (p.total_files === null || p.total_files < 2) return
      const line = STEP_WORDS[step](place, p)
      pass.report({ done: last.done, total: last.total, ...(last.atLeast ? { atLeast: true } : {}), text: last.text === '' ? line : `${last.text} · ${line}` })
    },
  }
}

/** A deep look counts a directory's files as an item's content counts them, up to as many as an item may have. */
const DEEP = { rule: ITEM_RULE, limit: ITEM_FILES }

/** One area as a plugin sees it: a directory's content always counted by the rule items follow. */
function placeStore(area: Area, own: PluginName, heard?: StorageHeard): PlaceStore {
  const source = (from: WriteSource): Source => ('place' in from ? { place: from.place, ...(from.own ? { records: own } : {}) } : from)
  const progress = (place: Place, step: StorageStep) => (heard === undefined ? {} : { progress: (p: StorageProgress) => heard(place, step, p) })
  return {
    glance: (places) => area.glance(places),
    overview: (place, opts) => area.overview(place, opts),
    look: (places, opts = {}) => area.look(places, opts.deep ? { deep: DEEP } : {}),
    lookRows: (table, field, { deep, ...opts } = {}) => area.lookRows({ place: own, table, field }, { ...opts, ...(deep ? { deep: DEEP } : {}) }),
    content: (place, opts = {}) => area.content(place, { rule: ITEM_RULE, limit: opts.limit ?? ITEM_FILES, ...(opts.manifest === undefined ? {} : { manifest: opts.manifest }), ...progress(place, 'read') }),
    read: (place, opts) => area.read(place, opts),
    write: (place, from, expect, opts = {}) =>
      area.write(place, source(from), expect, { rule: ITEM_RULE, limit: opts.limit ?? ITEM_FILES, ...(opts.hold === undefined ? {} : { hold: opts.hold }), ...progress(place, 'write') }),
    move: (from, to, expect, opts) => area.move(from, to, expect, opts),
    remove: (place, expect, opts) => area.remove(place, expect, opts),
  }
}

/** The questions of a place store that change nothing. */
const reader = ({ glance, overview, look, lookRows, content, read }: PlaceStore): PlaceReader => ({ glance, overview, look, lookRows, content, read })

/**
 * What a plugin gets of storage: the content, its own record place and its content, holds, change
 * learned from the kernel's cursor, and the library's other record places by name (`places`, the
 * enabled plugins), to read, and to copy in as bytes. `heard` carries storage's progress on a
 * content read or write to a pass.
 */
function pluginStorage(ctx: Context, store: Storage, name: PluginName, places: readonly string[], heard?: StorageHeard): PluginStorage {
  const content = placeStore(store, name, heard)
  return {
    ...content,
    async content(path, opts) {
      const result = await content.content(path, opts)
      if (name === 'sync' && !isFailure(result)) await witnessSyncRead(ctx, path as LibraryPath, result)
      return result
    },
    probe: store.probe,
    async noise() {
      const { names, paths } = await store.noise.list()
      return { names, paths }
    },
    hold: (places, ttl) => store.hold(places, ttl),
    release: (hold) => store.release(hold),
    changed: (mark) => changesWithin(store, mark),
    own: placeStore(store.own(name), name),
    records: store.records(name),
    recordPlaces: async () => [REQUESTS, 'provenance', ...places],
    recordPlace(place) {
      if (place === 'kernel') throw new Error('The kernel journal is private')
      return { own: reader(placeStore(store.own(place), name)), facts: { since: store.records(place).since } }
    },
    carry(place) {
      if (place === 'kernel' || place === 'provenance' && name !== 'sync') throw new Error('Only sync may carry public provenance')
      const own = placeStore(store.own(place), name)
      return {
        copy: (at, from, expect) => own.write(at, { path: from }, expect),
        remove: (at, expect) => own.remove(at, expect),
        facts: (file, from) => store.carryFacts(place, file, from),
      }
    },
  }
}

/** The tools of the plugin `name` for the operation `ctx`; `heard` carries storage's progress to the operation's pass. */
export function pluginTools(ctx: Context, name: PluginName, heard?: StorageHeard): PluginTools {
  const root = ctx.library.root
  const store = storageOf(root)
  return {
    probed: (path) => probedOf(ctx, name, path),
    async presented(path) {
      const at = presenterOf(ctx.library, path)
      if (at === null) return null
      const card = at.kind.card === undefined ? null : await at.kind.card(path, pluginContext(ctx, at.plugin.name)).catch(() => null)
      return { icon: at.kind.icon, link: presentedLink(at.kind, path), card }
    },
    async resolve(input) {
      const path = parseLibraryPath(root, input)
      return path === null ? null : { path, region: regionOf(path), bundle: regionOf(path) === 'kernel' ? null : await enclosingBundle(store, path) }
    },
    regionOf,
    archivedPath,
    originalPath,
    what: async (paths) => (await whatIs(store, paths as LibraryPath[])).map(({ path, kind, entry }) => ({ path, kind, entry })),
    markBundle: (dir, opts = {}) => markBundle(store, dir, opts.hold),
    searchTerms,
    rankHits,
    sentenceHits: SENTENCE_HITS,
    async put(req) {
      // Imported when called: the agent face is built on the pipeline, which builds this context.
      const { agentFace } = await import('./agent.js')
      return agentFace.put(req, ctx)
    },
    registered: (opts = {}) => registerPage(ctx, opts),
    storage: loggedStorage(pluginStorage(ctx, store, name, ctx.library.config.plugins, heard), name),
  }
}
