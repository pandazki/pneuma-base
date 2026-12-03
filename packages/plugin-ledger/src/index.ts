// 溯源: the ledger plugin, on storage (plugin contract 2). Facts are appended through
// `tools.storage.records`; every answer is read from the rows derived from them, a page at a time; an
// item is known by its state token, and its content is read only where a fingerprint decides
// something or the owner names a whole pass. ARCHITECTURE.md「溯源与核对」.
import {
  CONTRACT,
  PNEUMA_BASE_VERSION,
  pageAt,
  pluginName,
  rowsOf,
  type Grant,
  type LibraryPath,
  type Plugin,
  type PluginContext,
  type PluginSection,
  type ViewAnswer,
  type ViewRequest,
} from '@pneuma-base/kernel'
import { exportAction, LEDGER_EXPORT, LEDGER_STATS } from './audit.js'
import { COGNITION } from './cognition.js'
import { conversationOf } from './conversation.js'
import { copiesAnswer } from './copies-page.js'
import { deskAnswer, latestItems } from './desk-page.js'
import { fact, factActor, LEDGER_ACTOR, sceneOf, writeFacts, type Fact, type ItemId } from './facts.js'
import { activityAnswer, homeAnswer, noSuchScene, sceneAnswer, scenesAnswer, titled } from './feeds.js'
import { findHits, foundHits } from './find.js'
import { copiesCommands, copiesPage, keep, keyOf } from './copies.js'
import { itemSection, partOfSection, unownedSection } from './item-panel.js'
import { itemsAnswer, itemsPage } from './items-page.js'
import { deepPass, movedItems, rebase, refresh, scopeOf, type Deep, type Listed } from './look.js'
import { isUnseen, type ActorRow, type ItemRow, type SceneRow } from './model.js'
import { markUnseen } from './unseen.js'
import { agentsOf, getAll, itemAtPath, itemNamed, itemViewOf, lookOf, lookupOf, newsSince, scenesNamed, statusList, statusLists, partialDirs } from './queries.js'
import { pagesOf } from './rows.js'
import { foldAll, stateOf } from './state.js'
import { DEFAULT_PERIOD, isPeriod, statsFrom } from './stats.js'
import { statsAnswer } from './stats-page.js'
import { isStatusKind, statusAnswer } from './status-page.js'
import { ACTIVITY_VIEW, COPIES_VIEW, DESK_VIEW, HOME_VIEW, ITEMS_VIEW, LEDGER_VIEWS, SCENE_VIEW, SCENES_VIEW, STATUS_VIEW, STATS_VIEW } from './ui.js'
import { closedLooks, DISMISS, REGISTER, unownedAsks } from './unowned.js'
import { ambiguousText, itemText, sceneText, sceneView, sinceText, sinceViewOf, spokenItem, spokenScene, statusSections, when, type ItemView } from './views.js'
import { flavorOf } from './words.js'
import { adopt, archiveSide, DELETING, purged, recordOf, recordPut, records, recordSay, rowAt, withDeclined, writing } from './writing.js'
import { tr } from './tr.js'
import { workContext } from './work-context.js'

/**
 * An agent by the grant it acts with, as `inspect @<grant>` names it: when it was last here, in how
 * many sessions, how many items it put in. Nothing for a name no grant of this library has.
 */
async function agentSections(ctx: PluginContext, name: string, grants: readonly Grant[]): Promise<PluginSection[]> {
  const grant = grants.find((g) => g.name === name)
  if (grant === undefined) return []
  const rows = (await records(ctx).where<ActorRow>('actors', 'grant', grant.id, { limit: 50 })).rows.map((r) => r.value)
  const last = rows.reduce<string | null>((at, r) => (at === null || r.last.at > at ? r.last.at : at), null)
  const scenes = rows.reduce((n, r) => n + r.scenes, 0)
  const put = rows.reduce((n, r) => n + r.put, 0)
  const body = last === null ? tr`暂无活动` : tr`最近访问：${when(last as never)}；${scenes} 次会话，添加 ${put} 个条目`
  return [{ title: tr`访问过`, body, data: { kind: 'agent', grant: name, last, scenes, put } }]
}

/** The item panel's view of the item at `path`: the one recorded there, or the one the look found moved there. */
async function panelItem(ctx: PluginContext, path: LibraryPath): Promise<ItemRow | undefined> {
  const named = await itemAtPath(records(ctx), ctx, path)
  if (named) return named
  const taken = (await getAll<{ id: ItemId }>(records(ctx), 'taken', [path])).get(path)
  return taken ? (await getAll<ItemRow>(records(ctx), 'items', [taken.id])).get(taken.id) : undefined
}

/** Whether an item is at a content or archive path, or at its archived copy. */
async function holdsItem(ctx: PluginContext, path: LibraryPath): Promise<boolean> {
  if (ctx.tools.regionOf(path) === 'kernel') return false
  const paths = ctx.tools.regionOf(path) === 'content' ? [path, ctx.tools.archivedPath(path)] : [path]
  return (await ctx.tools.what(paths)).some((t) => t.kind === 'file' || t.kind === 'bundle')
}

/** The text of the named whole pass, its lists at most 20 long. */
function deepSection(d: Deep): PluginSection {
  const list = (title: string, l: Listed, after: string) => (l.count === 0 ? [] : [tr`${title}（${l.count} 个）：`, ...l.first.map((p) => `  ${p}`), ...(l.count > l.first.length ? [tr`  ……共 ${l.count} 个`] : []), ...(after ? [after] : [])])
  const head =
    d.dir === null
      ? d.stopped
        ? tr`已停止：整个资料库已检查 ${d.done} / ${d.scope} 个已登记条目。`
        : tr`深度检查完成：整个资料库共 ${d.done} 个已登记条目。`
      : d.stopped
        ? tr`已停止：${d.dir} 已检查 ${d.done} / ${d.scope} 个已登记条目。`
        : tr`深度检查完成：${d.dir} 共 ${d.done} 个已登记条目。`
  const body = [
    head,
    ...list(tr`内容已变更`, d.changed, tr`Agent 自己的修改，用 say revised <库内路径> 确认。`),
    ...list(tr`仅元数据变化，内容未变，已按当前状态记录`, d.touched, ''),
    ...list(tr`无法读取`, d.failed, ''),
    ...(d.changed.count + d.touched.count + d.failed.count === 0 ? [tr`内容均与记录一致。`] : []),
  ]
  return { title: tr`深度检查`, body: body.join('\n'), data: d }
}

/** The named whole pass of `check --deep`: how much it reads first, then how far, on the operation's pass; it stops after the page under way when asked. */
async function deepCheck(ctx: PluginContext, dir: LibraryPath | null): Promise<Deep> {
  const first = (scope: number) => (dir === null ? tr`将读取整个资料库的内容：${scope} 个已登记条目。` : tr`将读取 ${dir} 的内容：${scope} 个已登记条目。`)
  const progress = (done: number, scope: number) => ctx.pass?.report({ done, total: scope, text: done === 0 ? first(scope) : tr`已检查 ${done} / ${scope} 个` })
  return deepPass(ctx, dir, progress, () => ctx.pass?.stopped() ?? false)
}

/** The ledger's pages, each from the rows it shows. Writes no fact: a move a look sees stays for check to record. */
async function ledgerView(req: ViewRequest, ctx: PluginContext): Promise<ViewAnswer> {
  const { grants } = ctx.library.config
  const recs = records(ctx)
  switch (req.view) {
    case HOME_VIEW: {
      await refresh(ctx)
      const news = await newsSince(recs, factActor(ctx.actor), sceneOf(ctx), 'last')
      const checked = (await lookOf(recs, ctx.actor.id)) !== null
      return homeAnswer(recs, await statusLists(recs, false, 1), { ...news, checked }, await agentsOf(recs), grants, ctx.library.titles)
    }
    case ITEMS_VIEW:
      await refresh(ctx)
      return itemsAnswer(await itemsPage(ctx, req.params, rowsOf(req)), grants)
    case STATUS_VIEW: {
      await refresh(ctx)
      const only = isStatusKind(req.params.kind) ? req.params.kind : null
      const lists = only === null ? await statusLists(recs, false) : [await statusList(recs, only, false, rowsOf(req), pageAt(req.params).after)]
      const looks = await closedLooks(ctx, lists.flatMap((l) => (l.kind === 'closed' ? l.rows.map((m) => m.path) : [])))
      const deep = only === null || only === 'changed' ? await scopeOf(ctx, null) : null
      return statusAnswer(lists, only, req.params, rowsOf(req), looks, deep)
    }
    case SCENES_VIEW:
      await stateOf(ctx)
      return scenesAnswer(recs, req.params, grants, ctx.now, rowsOf(req))
    case SCENE_VIEW: {
      await stateOf(ctx)
      const input = req.params.scene ?? ''
      const { scenes, more } = await scenesNamed(recs, input)
      const scene = scenes.length === 1 && !more ? scenes[0] : undefined
      return scene ? sceneAnswer(recs, scene, conversationOf(scene, ctx.session.machine), grants, ctx.library.titles, req.params, rowsOf(req)) : noSuchScene(input, scenes.length, more)
    }
    case DESK_VIEW:
      await stateOf(ctx)
      return deskAnswer(recs, await latestItems(recs), grants, ctx.library.titles, ctx.now, ctx.tools.presented)
    case ACTIVITY_VIEW:
      await stateOf(ctx)
      return activityAnswer(recs, req.params, grants, ctx.library.titles, ctx.now, [exportAction()], rowsOf(req))
    case STATS_VIEW: {
      // From the hours' rows alone: no file is read, so the page costs the same however large the library is.
      await stateOf(ctx)
      const period = req.params.period
      return statsAnswer(await statsFrom(recs, isPeriod(period) ? period : DEFAULT_PERIOD, ctx.now))
    }
    case COPIES_VIEW: {
      await stateOf(ctx)
      const listed = await copiesPage(ctx, rowsOf(req), pageAt(req.params).after)
      const glanced = await ctx.tools.storage.own.glance(listed.copies.map((c) => c.place))
      const sizes = new Map(glanced.map((g) => [g.place, 'kind' in g ? { size: g.kind === 'file' ? (g.size ?? null) : null, bundle: g.kind === 'dir' } : { size: null, bundle: false }]))
      return copiesAnswer(listed, sizes, req.params, rowsOf(req))
    }
    default:
      throw new Error(`the ledger has no view ${req.view}`)
  }
}

/** 溯源. */
export const ledger: Plugin = {
  contract: CONTRACT,
  name: pluginName('ledger'),
  version: PNEUMA_BASE_VERSION,
  title: tr`溯源`,
  summary: tr`记录每个条目的来源与经手者`,
  about: tr`记录每个条目由哪次会话、哪个 Agent、为什么任务添加，依据了哪些条目，以及读取和修改过它的执行者。`,
  cognition: { title: tr`溯源`, text: COGNITION },
  keeps: 'every',
  storage: [
    { dir: 'facts', kind: 'body' },
    { dir: 'held', kind: 'body' },
  ],
  statements: ['task', 'decision', 'note', 'basis', 'revised'],
  ownerCommands: [...copiesCommands, REGISTER, DISMISS, LEDGER_STATS, LEDGER_EXPORT],
  views: LEDGER_VIEWS,

  onWorkContext: workContext,

  async onPut(req, ctx) {
    await stateOf(ctx)
    const w = writing(ctx)
    const { note, rebase: paths } = await recordPut(w, req)
    const reported = req.references
    if (reported?.length) for (const fact of w.facts) fact.where.reportedReferences = reported
    await writeFacts(ctx, w.facts)
    await rebase(ctx, paths)
    return note
  },

  /** Keeps what is at the path in held/ before the kernel writes the new version; an item nobody registered is adopted first. */
  async revise(req, ctx) {
    await stateOf(ctx)
    const w = writing(ctx)
    const item = await rowAt(ctx, req.path)
    let id = item?.id
    if (id === undefined) {
      const [found] = await ctx.tools.what([req.path])
      id = adopt(w, req.path, { token: req.token, size: found?.entry?.size ?? 0, modified: found?.entry?.modified ?? null, bundle: found?.kind === 'bundle' }, req.current)
    }
    const fingerprint = req.current ?? (item?.token === req.token ? item.fingerprint : null)
    if ((await keep(ctx, id, req.path, keyOf(item, req.token, req.current), fingerprint)) === null) return { outcome: 'declined', reason: tr`${req.path} 正在被修改，无法将旧内容存入历史副本；请稍后重试。` }
    await writeFacts(ctx, w.facts)
    return { outcome: 'held', note: null }
  },

  async onSay(req, ctx) {
    // A sentence about nothing in particular needs nothing read: start's `task` costs one write.
    const plain = req.about === null && flavorOf(req.kind) !== null
    if (!plain) await stateOf(ctx)
    const w = writing(ctx)
    const { answer, rebase: paths } = await recordSay(w, req)
    if (answer.outcome !== 'heard') return answer
    await writeFacts(ctx, w.facts)
    await rebase(ctx, paths)
    return answer
  },

  async onFind(req, ctx) {
    await stateOf(ctx)
    return findHits(req, ctx)
  },

  async onFound(paths, req, ctx) {
    await stateOf(ctx)
    return foundHits(paths, req, ctx)
  },

  /** The target is an agent's grant as `@<grant>`, a scene id, an item id or path, a file nobody registered, else a scene id prefix: exact names first. */
  async onInspect(req, ctx) {
    await stateOf(ctx)
    const recs = records(ctx)
    if (req.target.startsWith('@')) return agentSections(ctx, req.target.slice(1), ctx.library.config.grants)
    const card = async (scene: SceneRow) => {
      const lookup = await lookupOf(recs, [], { items: scene.items })
      const view = sceneView(lookup, scene, conversationOf(scene, ctx.session.machine))
      return [{ title: tr`场景`, body: sceneText(view), data: spokenScene(view) }]
    }
    const scene = (await getAll<SceneRow>(recs, 'scenes', [req.target])).get(req.target)
    if (scene) return card(scene)
    const item = await itemNamed(ctx, req.target)
    if (item) {
      // A person looking at an item reads it: what an agent added is no longer 未读 to them.
      const { actor } = ctx
      if (actor.kind === 'owner' && isUnseen(item, actor.id, await lookOf(recs, actor.id))) await writeFacts(ctx, [fact(ctx, 'tool', { kind: 'opened', items: [item.id] })])
      const view = await itemViewOf(recs, item)
      return [{ title: tr`溯源`, body: itemText(view), data: spokenItem(view) }]
    }
    const resolved = await ctx.tools.resolve(req.target)
    if (resolved !== null && resolved.region !== 'kernel') {
      const bundle = resolved.bundle ?? (resolved.region === 'content' ? ((await ctx.tools.resolve(ctx.tools.archivedPath(resolved.path)))?.bundle ?? null) : null)
      if (bundle !== null) {
        const body = tr`该文件属于 ${bundle}：${bundle} 是一个条目（带标记的目录），来源见 inspect ${bundle}。`
        return [{ title: tr`溯源`, body, data: { kind: 'part-of', path: resolved.path, bundle } }]
      }
      if (await holdsItem(ctx, resolved.path)) {
        const body = tr`文件未登记，来源未知。已知来源时，用 put <库内路径> --imported 或 --generated 补充。`
        return [{ title: tr`溯源`, body, data: { kind: 'unowned', path: resolved.path } }]
      }
    }
    const { scenes, more } = await scenesNamed(recs, req.target)
    if (scenes.length === 1 && !more) return card(scenes[0] as SceneRow)
    if (scenes.length === 0) return []
    return [{ title: tr`场景`, body: ambiguousText(req.target, scenes, more), data: { kind: 'ambiguous', prefix: req.target, scenes: scenes.map((s) => s.id) } }]
  },

  async onCheck(req, ctx) {
    const deep = req.deep ? await deepCheck(ctx, req.deep.dir) : null
    await refresh(ctx)
    const recs = records(ctx)
    const me = factActor(ctx.actor)
    const news = await newsSince(recs, me, sceneOf(ctx), req.since)
    // What moved is told as found, before its new path is recorded.
    const moved = await statusList(recs, 'moved', req.includeArchived)
    // A moved item is taken back: its new path is recorded, as seen by the ledger itself, a page at a time.
    for await (const page of movedItems(ctx)) {
      const moves = page.map((m) => fact(ctx, 'observed', { kind: 'item.move', item: m.item, from: m.from, to: m.to, archive: archiveSide(m.from, m.to), ...(m.token === null ? {} : { token: m.token }), ...(m.modified === null ? {} : { modified: m.modified }) }, LEDGER_ACTOR))
      await writeFacts(ctx, moves)
    }
    // This look is what the next check counts since, for agents and for the owner's 全部标为已读 alike.
    await writeFacts(ctx, [fact(ctx, 'tool', { kind: 'checked' })])
    await foldAll(ctx)
    const since = sinceViewOf(await lookupOf(recs, news.facts), news)
    const lists = (await statusLists(recs, req.includeArchived)).map((l) => (l.kind === 'moved' ? moved : l))
    return [
      ...(deep ? [deepSection(deep)] : []),
      ...(since.scenes.length > 0 ? [{ title: tr`最近动态`, body: sinceText(since), data: since }] : []),
      ...statusSections(lists, await partialDirs(recs)),
    ]
  },

  /** The open directories: each holds something registered at some depth. */
  async openDirs(ctx) {
    await stateOf(ctx)
    const out: LibraryPath[] = []
    for await (const page of pagesOf<number>(records(ctx), 'dirs', '')) out.push(...page.map((r) => r.key as LibraryPath))
    return out
  },

  /** The register: each item on record by its path, in the content and the archive, a page of the rows at a time. */
  async registered(req, ctx) {
    await stateOf(ctx)
    const recs = records(ctx)
    const page = await recs.under<{ id: ItemId }>('paths', '', { limit: req.limit, ...(req.after === null ? {} : { after: req.after }) })
    const items = await getAll<ItemRow>(recs, 'items', page.rows.map((r) => r.value.id))
    const registered = page.rows.flatMap(({ key, value }) => {
      const item = items.get(value.id)
      if (item === undefined || item.removed || item.absorbedInto !== null || item.path !== key) return []
      return [{ place: item.path, kind: item.bundle ? ('bundle' as const) : ('file' as const), token: item.token, fingerprinted: item.fingerprint !== null }]
    })
    return { things: registered, more: page.more, total: await scopeOf(ctx, null) }
  },

  /** Items nobody registered, one ask for each place, until they are registered, dismissed or ignored. */
  onAsks: unownedAsks,

  async onArchive(req, ctx) {
    if (!req.moved && req.kind !== 'archive') return null
    await stateOf(ctx)
    const w = writing(ctx)
    const known = await rowAt(ctx, req.from)
    const [item] = await ctx.tools.what([req.to])
    // Archiving what is already archived records nothing, unless an archive was cut short between storage's move and
    // this record: the record still at the old path, nothing there, the item in the archive and on no record there.
    if (!req.moved && !(known?.path === req.from && item?.kind === (known.bundle ? 'bundle' : 'file') && (await ctx.tools.what([req.from]))[0]?.kind === 'none' && (await rowAt(ctx, req.to)) === undefined)) return null
    const entry = item?.entry ?? null
    const seen = { token: entry?.token ?? null, size: entry?.size ?? 0, modified: entry?.modified ?? null, bundle: item?.kind === 'bundle' }
    const id = known?.id ?? (entry !== null && (item?.kind === 'file' || item?.kind === 'bundle') ? adopt(w, req.from, seen) : undefined)
    if (id === undefined) return null
    w.facts.push(fact(ctx, 'tool', { kind: 'item.move', item: id, from: req.from, to: req.to, archive: req.kind === 'archive' ? 'in' : 'out', ...(seen.token === null ? {} : { token: seen.token }), ...(seen.modified === null ? {} : { modified: seen.modified }) }))
    await writeFacts(ctx, w.facts)
    const what = req.kind === 'archive' ? tr`已记录归档` : tr`已记录取消归档`
    return { text: tr`${what}${known ? '' : tr`；此文件之前未登记，已登记为来源未知`} · 条目 ${id}`, data: { item: id } }
  },

  /** The ledger's pages; a row about an item a plugin presents carries its title, and one 未读 to the person viewing says so. */
  async onView(req, ctx) {
    const viewer = ctx.actor.kind === 'owner' ? ctx.actor.id : null
    return titled(await markUnseen(await ledgerView(req, ctx), records(ctx), viewer), ctx.tools.presented)
  },

  /** The item panel's provenance section, from the same view inspect gives; a file nobody registered says so. */
  async onItemView(path, ctx, panel) {
    await refresh(ctx)
    const recs = records(ctx)
    const item = await panelItem(ctx, path)
    if (!item) {
      // A file inside a bundle that was never an item of its own has the bundle's provenance.
      const bundle = (await ctx.tools.resolve(path))?.bundle ?? null
      if (bundle !== null) return partOfSection(bundle)
      return (await holdsItem(ctx, path)) ? unownedSection(path) : null
    }
    const view: ItemView = await itemViewOf(recs, item)
    return itemSection(view, await lookupOf(recs, [], { scenes: [item.entered.scene] }), ctx.library.config.grants, panel)
  },

  /**
   * Records each owner operation that was done, and an approved request's run however it ended, so
   * agents see them in check; a delete or an archive purge removes the items it deleted. An agent's ask and its
   * withdrawal are facts too.
   */
  async observe(event, ctx) {
    const body = recordOf(event)
    if (body === null) return
    const needsRows = event.face === 'owner' && (event.command === 'request decline' || DELETING.has(event.command))
    if (needsRows) await stateOf(ctx)
    const facts: Fact[] = [fact(ctx, 'tool', await withDeclined(ctx, body, event))]
    if (event.face === 'owner') {
      const gone = purged(event)
      const held = await getAll<{ id: ItemId }>(records(ctx), 'paths', gone)
      for (const path of gone) {
        const id = held.get(path)?.id
        if (id !== undefined) facts.push(fact(ctx, 'tool', { kind: 'item.remove', item: id, command: event.command }))
      }
    }
    await writeFacts(ctx, facts)
  },
}

