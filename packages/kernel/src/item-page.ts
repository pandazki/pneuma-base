// The item panel: one item of the library, or a directory that is no item (open, nobody looked into,
// or ignored), as storage says it is now, with what each plugin knows about it.
import { posix } from 'node:path'
import { provenanceForPath } from './provenance.js'
import { fileFacts, ignoreRuleOf } from './agent.js'
import { callableIn, checkBlocks, type Callable } from './blocks.js'
import { pluginTitle } from './claims.js'
import { closedAnswers, levelPage, rowPlace, itemName } from './files-page.js'
import { presentedAt, presenterOf } from './presented.js'
import { originalPath, parseLibraryPath, regionOf } from './paths.js'
import { messageOf, pluginContext } from './pipeline.js'
import { keepsRecords, openDirectories, probeWords } from './places.js'
import { answered, shown, type Shown } from './plugin-views.js'
import { storageOf } from './storage.js'
import { enclosingBundle, whatIsOne } from './items.js'
import { isObject } from './call.js'
import { deleteAction, elsewhereText, field, folderLink, IMAGE, itemLink, kernelAction, modified, nameOf, placeholderOf, sizeText, when } from './view-parts.js'
import type { ViewerCall } from './viewer.js'
import { isDescribed, isFailure, sentences, type Action, type Block, type Cell, type Context, type FileFacts, type LibraryPath, type PluginName, type PluginProblem, type TableRow } from '@pneuma-base/sdk'
import { tr } from './tr.js'

const archiveAction = (kind: 'archive' | 'unarchive', path: LibraryPath): Action => ({
  label: kind === 'archive' ? tr`归档` : tr`取消归档`,
  tone: 'default',
  confirm: null,
  inputs: [],
  call: { face: 'agent', verb: 'archive', request: { kind, path } },
  as: 'icon',
  icon: kind === 'archive' ? 'archive' : 'archive-restore',
  key: 'e',
})

/** Fetching a placeholder's content to this machine: inspect asked for the content with fetch. */
const fetchAction = (path: LibraryPath): Action => ({
  label: tr`下载内容`,
  tone: 'default',
  confirm: null,
  inputs: [],
  call: { face: 'agent', verb: 'inspect', request: { target: path, content: { file: null, fetch: true } } },
})

/** Moving an item within the library: put with --to, the whole of a bundle with it. */
const moveAction = (path: LibraryPath): Action => ({
  label: tr`移动`,
  tone: 'default',
  confirm: null,
  inputs: [field('to', tr`新路径`, { value: path, pick: 'place' })],
  call: { face: 'agent', verb: 'put', request: { kind: 'move', from: path, to: '{to}' } },
  as: 'icon',
  icon: 'folder-input',
  key: 'm',
})

/** For an `_archive/…` path with no file: the file taken back to its original path, if there is one. */
async function takenBack(root: string, target: string) {
  const path = parseLibraryPath(root, target)
  const original = path !== null && regionOf(path) === 'archive' ? originalPath(path) : null
  return original === null ? null : fileFacts(root, original)
}

/** A section of the item panel; a plugin's part is stamped with the plugin's name. */
const section = (title: string, blocks: Block[], plugin?: PluginName, count: number | null = null): Block => ({ kind: 'section', title, note: null, count, blocks, actions: [], ...(plugin === undefined ? {} : { plugin }) })

/** `lead`: the section of the plugin that presents the item, which shows what it is. */
type Parts = { blocks: Block[]; lead: Block[]; actions: Action[]; problems: PluginProblem[] }

/**
 * Each enabled plugin's section about `path`, in configuration order, and the actions each gives
 * for the panel's bottom row. A plugin that fails gets a section that says so (K8).
 */
async function pluginSections(ctx: Context, path: LibraryPath, callable: Callable, panel: { params: Record<string, string>; size: number }): Promise<Parts> {
  const blocks: Block[] = []
  const lead: Block[] = []
  const presenter = presenterOf(ctx.library, path)?.plugin.name ?? null
  const actions: Action[] = []
  const problems: PluginProblem[] = []
  for (const plugin of ctx.library.plugins) {
    if (!plugin.onItemView) continue
    try {
      const answer = await plugin.onItemView(path, pluginContext(ctx, plugin.name), panel)
      if (answer === null) continue
      if (!answered(answer)) throw new Error('onItemView answered something that is not a section')
      const checked = checkBlocks(answer.blocks, plugin, callable)
      // A part with only actions for the panel's head says nothing of its own.
      if (checked.blocks.length > 0) (plugin.name === presenter ? lead : blocks).push(section(answer.title, checked.blocks, plugin.name))
      problems.push(...checked.problems)
      const own = checkBlocks([{ kind: 'actions', actions: answer.actions ?? [] }], plugin, callable, 'actions')
      const [row] = own.blocks
      if (row?.kind === 'actions') actions.push(...row.actions)
      else blocks.push(...own.blocks)
      problems.push(...own.problems)
    } catch (error) {
      const message = messageOf(error)
      problems.push({ plugin: plugin.name, message })
      blocks.push(section(tr`插件 ${pluginTitle(plugin)}`, [{ kind: 'empty', title: tr`插件 ${pluginTitle(plugin)} 出错，无法显示其内容`, hint: message }], plugin.name))
    }
  }
  return { blocks, lead, actions, problems }
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])
const plain = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v))

/**
 * The facets storage gave of a place, as fields for people: where it was downloaded from, which
 * program downloaded it, its tags, that only a placeholder is here, when it was created unless that is
 * when it last changed; every field of a facet the page does not know, as it is.
 */
export function facetFields(facets: Record<string, unknown> | undefined, modifiedAt: string | null = null): { label: string; value: Cell }[] {
  const out: { label: string; value: Cell }[] = []
  for (const [name, facet] of Object.entries(facets ?? {})) {
    if (!isObject(facet)) continue
    if (name === 'fs') {
      // Created in the same minute it was last changed says nothing more than 修改时间 does.
      if (typeof facet.created === 'string' && (modifiedAt === null || when(facet.created) !== when(modifiedAt))) out.push({ label: tr`创建时间`, value: { text: when(facet.created), at: facet.created as FileFacts['modifiedAt'] } })
    } else if (name === 'macos') {
      for (const url of strings(facet.where_from)) out.push({ label: tr`下载来源`, value: /^https?:\/\//.test(url) ? { text: url, href: url } : { text: url, mono: true } })
      if (typeof facet.quarantine === 'string') out.push({ label: tr`下载应用`, value: { text: facet.quarantine } })
      const tags = strings(facet.tags)
      if (tags.length > 0) out.push({ label: tr`标签`, value: { text: tags.join(tr`、`), icon: 'tag' } })
    } else if (name === 'placeholder') {
      out.push({ label: tr`本机`, value: { text: elsewhereText(facet), icon: 'cloud-off', tag: { text: tr`未下载`, tone: 'warn' } } })
    } else {
      for (const [key, value] of Object.entries(facet)) out.push({ label: `${name}.${key}`, value: { text: plain(value), mono: true, muted: true } })
    }
  }
  return out
}

/** What sets an item apart from the usual, in one line: that it is archived. What kind of item it is, the panel's icon says. */
function departure(facts: FileFacts): Block[] {
  return facts.archived ? [{ kind: 'text', tone: 'neutral', text: tr`已归档：取消归档后才能修改。` }] : []
}

/**
 * One page of a directory's first level in the panel: each entry by name, a file with its size; a
 * folder inside an item opens on the files page, any other entry its own panel. The page is in the
 * panel's parameters.
 */
async function levelSection(ctx: Context, dir: LibraryPath, params: Record<string, string>, rows: number, inItem: boolean): Promise<Block> {
  const level = await levelPage(ctx.library.root, dir, params, rows, 'item', new Set(), 'panel')
  if (level === null) return section(tr`内容`, [{ kind: 'text', tone: 'warn', text: tr`无法读取目录内容。` }])
  const tableRows: TableRow[] = level.listed.map((listed) => {
    const { entry, kind } = listed
    const name = nameOf(entry.place)
    const path = entry.place as LibraryPath
    const isDir = kind === 'folder' || kind === 'bundle'
    const placeholder = placeholderOf(entry)
    const place = rowPlace(listed, true)
    return {
      ...(place === null ? {} : { place }),
      key: path,
      cells: {
        path: kind === 'folder' ? { text: `${name}/`, mono: true, icon: 'folder' } : kind === 'other' ? { text: name, mono: true, muted: true } : itemName(name, kind),
        size: placeholder !== null ? { text: elsewhereText(placeholder), muted: true } : { text: kind === 'file' ? sizeText(entry.size ?? 0) : '', muted: true },
      },
      link: kind === 'other' ? null : isDir && inItem ? folderLink(path) : itemLink(path),
      actions: [],
    }
  })
  const table: Block = { kind: 'table', columns: [{ key: 'path', label: tr`名称` }, { key: 'size', label: tr`大小` }], rows: tableRows, empty: tr`目录为空`, page: level.paging }
  return section(tr`内容`, [table], undefined, level.paging.atLeast ? null : level.paging.total)
}

/**
 * The item's content and its file facts. The content is a bundle's first level, a page at a time, or a
 * file's preview, open. The facts are where it was downloaded from and its tags, which say something of
 * it, and the record: its kind, size, when it changed, its fingerprint and the bundle it is part of,
 * folded unless there is such a facet.
 */
async function itemSections(ctx: Context, facts: FileFacts, bundle: LibraryPath | null, params: Record<string, string>, rows: number, spoken: boolean): Promise<{ content: Block[]; facts: Block[] }> {
  const [glanced] = await storageOf(ctx.library.root).glance([facts.path], ['macos'])
  const facets = glanced !== undefined && isDescribed(glanced) ? glanced.facets : undefined
  const told = facetFields(facets, facts.modifiedAt)
  const found = bundle === null ? await provenanceForPath(ctx, facts.path, facts.token) : null
  // An unknown origin is said only of what no plugin speaks of: a plugin that does, the ledger, says what it knows.
  const origin = found?.kind === 'unknown' && spoken ? null : found
  const record: Block = {
    kind: 'fields',
    fields: [
      ...(origin ? [{ label: tr`来源`, value: origin.kind === 'agent-generated'
        ? { text: origin.actor.kind === 'agent' ? origin.actor.name : tr`Agent 生成`, sessionSource: 'path:' + facts.path }
        : { text: origin.kind === 'user-uploaded' ? tr`用户上传` : tr`来源待考` } }] : []),
      ...(bundle !== null ? [{ label: tr`位置`, value: { text: bundle, mono: true, icon: 'package' as const, link: itemLink(bundle) } }] : []),
      { label: tr`类型`, value: { text: facts.kind === 'bundle' ? tr`条目（带标记的目录）` : tr`普通文件` } },
      ...(facts.size !== null ? [{ label: tr`大小`, value: { text: sizeText(facts.size) } }] : []),
      { label: tr`修改时间`, value: modified(facts.modifiedAt) },
      ...(facts.fingerprint !== null ? [{ label: tr`内容哈希`, value: { text: facts.fingerprint.slice(0, 16), mono: true, muted: true } }] : []),
    ],
  }
  // Folded unless storage told something worth reading, such as where it was downloaded from.
  const facts_: Block[] = [{ kind: 'section', title: tr`文件信息`, note: null, count: null, blocks: [...(told.length > 0 ? [{ kind: 'fields' as const, fields: told }] : []), record], actions: [], collapse: told.length > 0 ? 'open' : 'closed' }]
  if (facts.kind === 'bundle') return { content: [await levelSection(ctx, facts.path, params, rows, true)], facts: facts_ }
  const preview: Block[] = facets?.placeholder !== undefined ? [{ kind: 'actions', actions: [{ ...fetchAction(facts.path), as: 'primary' }] }] : [{ kind: 'preview', path: facts.path }]
  return { content: [{ kind: 'section', title: tr`预览`, note: null, count: null, blocks: preview, actions: [], collapse: 'open' }], facts: facts_ }
}

/**
 * A directory that is no item: one with something registered in it, opening on the files page; one
 * nobody looked into, with what a budgeted look found and its answers; or ignored, by which rule.
 */
async function placePanel(ctx: Context, path: LibraryPath, params: Record<string, string>, rows: number, known: Parts): Promise<Shown | null> {
  const store = storageOf(ctx.library.root)
  const at = await whatIsOne(store, path)
  const title = `${posix.basename(path)}/`
  if (at.failed === 'noise') {
    const rule = await ignoreRuleOf(store, path)
    const text = 'name' in rule ? tr`已被忽略：任意层级中名为 ${rule.name} 的文件或目录不属于资料库。` : tr`已被忽略：${rule.path} 及其中的全部内容不属于资料库。`
    const remove = kernelAction('ignore remove', tr`取消忽略`, 'name' in rule ? { fixed: { name: rule.name, path: false } } : { fixed: { path: rule.path, name: false } })
    return { ...shown(title, path, [{ kind: 'text', tone: 'neutral', text }, { kind: 'actions', actions: [remove] }]), icon: 'folder' }
  }
  if (at.kind !== 'folder') return null
  const recorded = keepsRecords(ctx.library)
  const open = recorded ? await openDirectories(ctx) : { dirs: [], problems: [] }
  const problems = [...known.problems, ...open.problems]
  if (!recorded || open.dirs.includes(path)) {
    const opens: Block = { kind: 'list', items: [{ cell: { text: tr`在文件页中打开`, icon: 'folder', link: folderLink(path) }, note: null, actions: [] }] }
    const text = recorded ? tr`文件夹，包含已登记的条目。` : tr`文件夹。`
    return { ...shown(title, path, [{ kind: 'text', tone: 'neutral', text }, opens, await levelSection(ctx, path, params, rows, false), ...known.blocks], problems), icon: 'folder' }
  }
  const probe = await store.probe(path)
  const found = isFailure(probe) ? tr`无法读取目录。` : tr`${probeWords(probe)}。`
  const answers = (await closedAnswers(ctx, [path])).get(path) ?? []
  const blocks: Block[] = [{ kind: 'text', tone: 'warn', text: sentences(tr`未登记。`, found) }, { kind: 'actions', actions: answers }, await levelSection(ctx, path, params, rows, false), ...known.blocks]
  return { ...shown(title, path, blocks, problems), icon: 'folder-dot' }
}

/**
 * One item of the library, in a fixed order: what can be done with it, in the panel's head: archive
 * or take back and move, then each plugin's actions, and deleting it in the 「···」; that it is archived, when it is; a file's preview
 * or a bundle's first level, first, as what the item is; what each plugin knows about it; its facets
 * and its record, folded. A
 * file inside a bundle names the bundle and offers no archive: the bundle changes only as a whole. A
 * directory that is no item gets its own panel.
 */
export async function itemPage(params: Record<string, string>, { ctx }: ViewerCall, rows: number): Promise<Shown> {
  const { root } = ctx.library
  const target = params.path ?? ''
  const facts = target === '' ? null : ((await fileFacts(root, target)) ?? (await takenBack(root, target)))
  const path = facts?.path ?? parseLibraryPath(root, target)
  const known = path === null || regionOf(path) === 'kernel' ? { blocks: [], lead: [], actions: [], problems: [] } : await pluginSections(ctx, path, callableIn(ctx.library), { params, size: rows })
  const head = (own: Action[], last: Action[] = []): Block[] => (own.length + known.actions.length + last.length > 0 ? [{ kind: 'actions', actions: [...own, ...known.actions, ...last], head: true }] : [])
  if (!facts) {
    const place = path === null || regionOf(path) !== 'content' ? null : await placePanel(ctx, path, params, rows, known)
    if (place !== null) return place
    const missing: Block = { kind: 'text', tone: 'warn', text: target === '' ? tr`该路径上没有文件：不存在或已删除。` : tr`${target} 上没有文件：不存在或已删除。` }
    return shown(posix.basename(target) || tr`条目`, target || null, [...head([]), missing, ...known.blocks], known.problems)
  }
  const original = facts.archived ? (originalPath(facts.path) ?? facts.path) : facts.path
  const bundle = facts.kind === 'file' ? await enclosingBundle(storageOf(root), facts.path) : null
  const presented = facts.kind === 'bundle' ? presentedAt(ctx.library, facts.path) : null
  const own = bundle !== null ? [] : facts.archived ? [archiveAction('unarchive', facts.path)] : [archiveAction('archive', original), moveAction(original)]
  const last = bundle !== null ? [] : [deleteAction(facts.path, facts.kind, presented)]
  const icon = presented?.icon ?? (facts.kind === 'bundle' ? 'package' : IMAGE.test(original) ? 'image' : 'file')
  const sections = await itemSections(ctx, facts, bundle, params, rows, known.blocks.length + known.lead.length > 0)
  // A plugin that presents the item shows what it is, in place of the bundle's first level.
  const content = known.lead.length > 0 ? known.lead : sections.content
  return { ...shown(posix.basename(original), facts.path, [...head(own, last), ...departure(facts), ...content, ...known.blocks, ...sections.facts], known.problems), icon }
}
