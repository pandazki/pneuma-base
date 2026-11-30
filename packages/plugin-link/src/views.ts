// What a link shows: its own page in the main panel (`link.item`), its section in the item panel, and
// the action that adds one. Each is read from the link's record and its files; a folder link's target
// is listed one level at a time, read only. Showing changes nothing: what the buttons do is `say link`.
import { isFailure, sizeText, type Action, type Block, type Cell, type ItemCard, type ItemSection, type LibraryPath, type Link, type PluginContext, type Probed, type TableRow, type ViewAnswer, type ViewDecl } from '@pneuma-base/kernel'
import { posix } from 'node:path'
import { recordAt } from './bundle.js'
import { folderLevel, insideTarget, LISTED } from './look.js'
import { PAGE, SNAPSHOTS, SUMMARY, summaryStale, type LinkRecord } from './model.js'
import { kindTitle } from './targets.js'
import { tr } from './tr.js'

export const ITEM_VIEW: ViewDecl = { id: 'link.item', title: tr`链接`, icon: 'link', nav: false, filters: [] }

/** How many snapshots the page shows, and the item panel. */
const PAGE_SNAPSHOTS = 24
const PANEL_SNAPSHOTS = 4

const itemLink = (path: LibraryPath, sub?: string, file?: string): Link => ({ view: ITEM_VIEW.id, params: { path, ...(sub ? { sub } : {}), ...(file ? { file } : {}) }, target: 'main' })

/** `say link <path>`: looks at the target again and records a change. */
const lookAgain = (path: LibraryPath): Action => ({
  label: tr`检查变化`,
  tone: 'default',
  confirm: null,
  inputs: [],
  call: { face: 'agent', verb: 'say', request: { kind: 'link', about: path, text: null, args: {} } },
  as: 'icon',
  icon: 'refresh-cw',
})

/** Adds a link in `dir`: a web page by its address, or a folder of this machine picked. */
export const addAction = (dir: LibraryPath | null): Action => ({
  label: tr`添加链接`,
  tone: 'default',
  confirm: null,
  icon: 'link',
  inputs: [
    { name: 'kind', label: tr`目标`, placeholder: null, value: 'web', options: [{ value: 'web', label: tr`网页` }, { value: 'folder', label: tr`本机文件夹` }] },
    { name: 'url', label: tr`网址`, placeholder: 'https://', value: null, options: null, pattern: 'https?://.+', when: [{ input: 'kind', is: ['web'] }] },
    { name: 'folder', label: tr`文件夹`, placeholder: null, value: null, options: null, pick: 'local-folder', when: [{ input: 'kind', is: ['folder'] }] },
    { name: 'to', label: tr`路径`, placeholder: null, value: dir === null ? '' : `${dir}/`, options: null, pick: 'place', hint: tr`名称后自动加上 .link` },
  ],
  call: { face: 'agent', verb: 'say', request: { kind: 'link', about: '{to}', text: '{url}{folder}', args: {} } },
})

/** The target as a cell: an address opens, a local folder can be shown, anything else is said as written. */
function targetCell(r: LinkRecord): Cell {
  if (r.kind === 'folder') return { text: r.target, local: true, icon: 'folder' }
  if (/^https?:\/\//i.test(r.target)) return { text: r.target, href: r.target, copy: true, icon: 'globe' }
  return { text: r.target, mono: true, copy: true, icon: 'link' }
}

/** What the last look saw, in a few words. */
function seenText(r: LinkRecord): string {
  const seen = r.seen
  if (seen.entries !== undefined) return tr`第一层 ${seen.entries} 项`
  if (seen.status !== undefined) return [`HTTP ${seen.status}`, ...(seen.type === undefined ? [] : [seen.type])].join(' · ')
  return Object.entries(seen.facts ?? {}).map(([k, v]) => `${k} ${v}`).join(' · ')
}

/** The record as fields: the target, what it is, what the last look saw, and the summary's state. */
/**
 * Whether the target can be reached, as the kernel's probe last found it on this machine: when it was
 * last reached, marked when the last try failed; a folder that is gone is said so. Where no probe
 * reached it yet, the last look that saw the target stands in.
 */
function reachCell(r: LinkRecord, probed: Probed | undefined): Cell {
  if (probed === undefined) return r.seen.state === null ? { text: tr`等待检查`, muted: true } : { text: r.seen.at, at: r.seen.at }
  const lastOk = probed.lastOk ?? (r.seen.state === null ? null : r.seen.at)
  const last: Cell = lastOk === null ? { text: tr`从未访问成功`, muted: true } : { text: lastOk, at: lastOk }
  if (probed.ok) return last
  const tag = probed.lasting ? { text: probed.problem ?? tr`无法访问`, tone: 'bad' as const } : { text: tr`最近一次访问失败`, tone: 'warn' as const, tip: probed.problem ?? '' }
  return { ...last, tag }
}

/** The record as fields: the target, what it is (and the site a web page names), when it was last reached, what the last look saw, and the summary's state. */
function fields(ctx: PluginContext, r: LinkRecord, probed: Probed | undefined): Block {
  const summary: Cell =
    r.summary === null
      ? { text: tr`暂无摘要`, muted: true }
      : summaryStale(r)
        ? { text: r.summary.at, at: r.summary.at, tag: { text: tr`可能已过期`, tone: 'warn', tip: tr`摘要写入之后，目标有变化` } }
        : { text: r.summary.at, at: r.summary.at }
  return {
    kind: 'fields',
    fields: [
      { label: tr`目标`, value: targetCell(r) },
      { label: tr`类型`, value: { text: kindTitle(ctx, r.kind) } },
      ...(r.seen.site === undefined ? [] : [{ label: tr`网站`, value: { text: r.seen.site } }]),
      { label: tr`最近一次访问成功`, value: reachCell(r, probed) },
      { label: tr`状态`, value: r.seen.state === null ? { text: '—', muted: true } : { text: seenText(r) } },
      { label: tr`状态更新于`, value: { text: r.seen.at, at: r.seen.at } },
      { label: tr`摘要写入于`, value: summary },
    ],
  }
}

/** What the link's probe last found, if it ran on this machine. */
const probedOf = async (ctx: PluginContext, path: LibraryPath) => (await ctx.tools.probed(path)).find((p) => p.name === 'target')

const section = (title: string, blocks: Block[], count: number | null = null): Block => ({ kind: 'section', title, note: null, count, blocks, actions: [], collapse: 'open' })

/** The summary, drawn as the file it is; or that there is none yet. */
async function summaryBlock(ctx: PluginContext, path: LibraryPath): Promise<Block> {
  const [at] = await ctx.tools.what([posix.join(path, SUMMARY) as LibraryPath])
  if (at?.kind === 'file') return section(tr`摘要`, [{ kind: 'preview', path: posix.join(path, SUMMARY) as LibraryPath }])
  return section(tr`摘要`, [{ kind: 'empty', title: tr`暂无摘要`, hint: tr`Agent 读过目标后写入：say summary ${path} "<Markdown>"` }])
}

/** The snapshots, each drawn as the file it is, at most `most`. */
async function snapshotsBlock(ctx: PluginContext, path: LibraryPath, most: number): Promise<Block | null> {
  const level = await ctx.tools.storage.overview(posix.join(path, SNAPSHOTS), { limit: most })
  if (isFailure(level)) return null
  const files = level.entries.filter((e) => e.kind === 'file')
  if (files.length === 0) return null
  const more = level.more === null ? 0 : level.more.at_least
  const blocks: Block[] = files.map((e) => ({ kind: 'preview', path: e.place as LibraryPath }))
  if (more > 0) blocks.push({ kind: 'text', tone: 'neutral', text: tr`另有至少 ${more} 个快照，在 ${path}/${SNAPSHOTS} 中。` })
  return section(tr`快照`, blocks, more > 0 ? null : files.length)
}

/** One level of a folder link's target, read only: its folders open here, one level at a time. */
async function folderBlock(path: LibraryPath, r: LinkRecord, sub: string): Promise<Block> {
  const level = await folderLevel(r.target, sub)
  if (level === null) return section(tr`文件夹内容`, [{ kind: 'text', tone: 'warn', text: tr`无法读取 ${posix.join(r.target, sub)}。` }])
  const rows: TableRow[] = []
  if (sub !== '') {
    const up = itemLink(path, posix.dirname(sub) === '.' ? '' : posix.dirname(sub))
    rows.push({ key: '..', cells: { name: { text: '../', mono: true, icon: 'corner-left-up', link: up }, size: { text: '' }, modified: { text: '' } }, link: up, actions: [] })
  }
  for (const e of level.entries) {
    const at = sub === '' ? e.name : `${sub}/${e.name}`
    const link = e.dir ? itemLink(path, at) : itemLink(path, undefined, at)
    rows.push({
      key: e.name,
      cells: {
        name: { text: e.dir ? `${e.name}/` : e.name, mono: true, icon: e.dir ? 'folder' : 'file', link },
        size: { text: e.size === null ? '' : sizeText(e.size), muted: true },
        modified: e.modified === null ? { text: '' } : { text: e.modified, at: e.modified },
      },
      link,
      actions: [],
    })
  }
  const columns = [{ key: 'name', label: tr`名称` }, { key: 'size', label: tr`大小`, optional: true }, { key: 'modified', label: tr`修改时间`, optional: true }]
  const blocks: Block[] = [{ kind: 'table', columns, rows, empty: tr`文件夹为空` }]
  if (level.total > LISTED) blocks.push({ kind: 'text', tone: 'neutral', text: tr`只列出前 ${LISTED} 项，共 ${level.total} 项。` })
  return section(sub === '' ? tr`文件夹内容` : tr`文件夹内容：${sub}`, blocks, level.total)
}

/** A file of a folder link's target, as its own page: where it is, the folder it lies in, and the file drawn as it is. */
async function filePage(path: LibraryPath, r: LinkRecord, file: string): Promise<ViewAnswer> {
  const at = await insideTarget(r.target, file)
  const dir = posix.dirname(file) === '.' ? '' : posix.dirname(file)
  const folder: Cell = { text: dir === '' ? r.title : `${r.title}/${dir}`, icon: 'folder', link: itemLink(path, dir) }
  const blocks: Block[] =
    at === null
      ? [{ kind: 'text', tone: 'warn', text: tr`无法读取 ${posix.join(r.target, file)}。` }]
      : [{ kind: 'fields', fields: [{ label: tr`位置`, value: { text: at, local: true, icon: 'file' } }, { label: tr`所在文件夹`, value: folder }] }, { kind: 'preview', path, file }]
  return { title: posix.basename(file), subtitle: path, blocks }
}

/** The link's own page: its record, its summary, its snapshots, and a folder target's content; a file picked in that content is a page of its own. Null when `path` names no link. */
export async function itemView(ctx: PluginContext, input: string, sub: string, file: string): Promise<ViewAnswer | null> {
  const r = await ctx.tools.resolve(input)
  const path = r === null ? null : (r.bundle ?? r.path)
  const record = path === null ? null : await recordAt(ctx, path)
  if (path === null || record === null) return null
  if (record.kind === 'folder' && file !== '') return filePage(path, record, file)
  const live = ctx.tools.regionOf(path) === 'content'
  const snapshots = await snapshotsBlock(ctx, path, PAGE_SNAPSHOTS)
  const { picture } = await pageFiles(ctx, path)
  const blocks: Block[] = [
    ...(live ? [{ kind: 'actions' as const, head: true as const, actions: [lookAgain(path)] }] : []),
    // The page as it presents itself: its preview picture and its description.
    ...(picture === undefined ? [] : [{ kind: 'preview' as const, path: picture }]),
    ...(record.seen.about === undefined ? [] : [{ kind: 'text' as const, tone: 'neutral' as const, text: record.seen.about }]),
    fields(ctx, record, await probedOf(ctx, path)),
    await summaryBlock(ctx, path),
    ...(snapshots === null ? [] : [snapshots]),
    ...(record.kind === 'folder' ? [await folderBlock(path, record, sub)] : []),
  ]
  return { title: record.title, subtitle: path, blocks }
}

/** A link as one small card: its title, its summary (else its first snapshot) drawn in its place, and its target, which its default application opens. */
export async function linkCard(path: LibraryPath, ctx: PluginContext): Promise<ItemCard | null> {
  const record = await recordAt(ctx, path)
  if (record === null) return null
  const summary = posix.join(path, SUMMARY) as LibraryPath
  const [at] = await ctx.tools.what([summary])
  const level = at?.kind === 'file' ? null : await ctx.tools.storage.overview(posix.join(path, SNAPSHOTS), { limit: 1 })
  const snapshot = level === null || isFailure(level) ? undefined : level.entries.find((e) => e.kind === 'file')
  const shows = at?.kind === 'file' ? summary : ((snapshot?.place as LibraryPath | undefined) ?? null)
  const opens = record.kind === 'folder' || /^https?:\/\//i.test(record.target) ? record.target : null
  const page = await pageFiles(ctx, path)
  return { title: record.title, shows, opens, ...page, ...(record.seen.about === undefined ? {} : { about: record.seen.about }) }
}

/** The web page's own preview picture and icon the link holds. */
async function pageFiles(ctx: PluginContext, path: LibraryPath): Promise<{ picture?: LibraryPath; icon?: LibraryPath }> {
  const level = await ctx.tools.storage.overview(posix.join(path, PAGE), { limit: 10 })
  const files = isFailure(level) ? [] : level.entries.filter((e) => e.kind === 'file').map((e) => e.place as LibraryPath)
  const named = (name: string) => files.find((f) => posix.basename(f).startsWith(`${name}.`))
  const picture = named('picture')
  const icon = named('icon')
  return { ...(picture === undefined ? {} : { picture }), ...(icon === undefined ? {} : { icon }) }
}

/** The link's part of the item panel: its record, its summary, its first snapshots, and where its own page is. */
export async function itemSection(ctx: PluginContext, path: LibraryPath): Promise<ItemSection | null> {
  const record = await recordAt(ctx, path)
  if (record === null) return null
  const snapshots = await snapshotsBlock(ctx, path, PANEL_SNAPSHOTS)
  const opens: Block = { kind: 'list', items: [{ cell: { text: tr`在主面板中打开`, icon: 'link', link: itemLink(path) }, note: null, actions: [] }] }
  return {
    title: tr`链接`,
    blocks: [fields(ctx, record, await probedOf(ctx, path)), opens, await summaryBlock(ctx, path), ...(snapshots === null ? [] : [snapshots])],
    actions: ctx.tools.regionOf(path) === 'content' ? [lookAgain(path)] : [],
  }
}
