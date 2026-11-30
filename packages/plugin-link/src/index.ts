import { basename } from 'node:path'
import {
  CONTRACT,
  instant,
  localizedText,
  PNEUMA_BASE_VERSION,
  pluginName,
  type LibraryPath,
  type Plugin,
  type PluginContext,
  type PutResult,
  type SayAnswer,
  type SayRequest,
} from '@pneuma-base/kernel'
import { keptAlready, putLink, recordAt, type Change } from './bundle.js'
import { localFile, lookAt, targetOf, type Look } from './look.js'
import { isLinkPath, linkPath, SNAPSHOTS, SUFFIX, SUMMARY, summaryStale, type LinkRecord, type Seen } from './model.js'
import { tr } from './tr.js'
import { addAction, itemSection, itemView, ITEM_VIEW } from './views.js'

const heard = (note: string): SayAnswer => ({ outcome: 'heard', note })
const refused = (note: string): SayAnswer => ({ outcome: 'not-heard', reason: 'refused', note })

const KIND_WORD = { web: () => tr`网页`, folder: () => tr`本机文件夹` }

/** What a look saw, in one line. */
function seenLine(seen: Seen): string {
  if (seen.state === null) return tr`${seen.at} 未能访问目标：${seen.problem ?? ''}`
  if (seen.entries !== undefined) return tr`${seen.at} 读取目标的第一层：${seen.entries} 项`
  return tr`${seen.at} 访问目标：${[`HTTP ${seen.status ?? ''}`, ...(seen.type === undefined ? [] : [seen.type])].join(tr`，`)}`
}

/** What the record says of the summary, in one line. */
function summaryLine(r: LinkRecord): string {
  if (r.summary === null) return tr`暂无摘要`
  return summaryStale(r) ? tr`${r.summary.at} 写入，可能已过期：目标在此之后有变化` : tr`${r.summary.at} 写入，基于目标的当前状态`
}

/** A put's refusal as a sentence. */
function putFailure(path: LibraryPath, r: Extract<PutResult, { outcome: 'refused' }>): string {
  if (r.reason === 'busy') return tr`${path} 正在被修改，请稍后重试。`
  if (r.reason === 'would-overwrite') return tr`未能更新 ${path}：没有插件保留被替换的内容。启用溯源插件后重试。`
  if (r.reason === 'outside-grant') return tr`${path} 不在当前授权的范围内。`
  return tr`未能写入 ${path}（${r.reason}：${r.subject}）。`
}

function written(path: LibraryPath, r: PutResult | string, text: string): SayAnswer {
  if (typeof r === 'string') return refused(r)
  return r.outcome === 'accepted' ? heard(text) : refused(putFailure(path, r))
}

/** The link `input` names: the path itself or the link it lies in; with `loose`, also the path with `.link` added. */
async function linkNamed(ctx: PluginContext, input: string, loose = true): Promise<{ path: LibraryPath; record: LinkRecord } | null> {
  const r = await ctx.tools.resolve(input)
  if (r === null || r.region === 'kernel') return null
  const path = r.bundle ?? (loose ? linkPath(r.path) : r.path)
  const record = isLinkPath(path) ? await recordAt(ctx, path) : null
  return record === null ? null : { path, record }
}

const usage = {
  link: () => tr`say link <库内路径> <网址或本机文件夹>`,
  summary: () => tr`say summary <链接> "<Markdown>"`,
  snapshot: () => tr`say snapshot <链接> <本机文件>`,
}
const notALink = (input: string) => tr`${input} 不是链接。添加链接：${usage.link()}`

function nextSteps(path: LibraryPath): string {
  return tr`写入摘要：say summary ${path} "<Markdown>"；添加快照：say snapshot ${path} <本机文件>。`
}

/** `say link <path> <target>`: a new link, looked at once. `say link <link>`: looks at its target again. */
async function link(said: SayRequest, ctx: PluginContext): Promise<SayAnswer> {
  // One word after the kind is the link: say fills its words from the end.
  const req = said.about === null ? { ...said, about: said.text, text: null } : said
  if (req.about === null) return refused(tr`缺少链接的库内路径：${usage.link()}`)
  const r = await ctx.tools.resolve(req.about)
  if (r === null || r.region !== 'content') return refused(tr`${req.about} 不在资料库中，或在归档区中。`)
  if (r.bundle !== null && !isLinkPath(r.bundle)) return refused(tr`${req.about} 在条目 ${r.bundle} 中，不能在其中添加链接。`)
  const path = r.bundle ?? linkPath(r.path)
  const [at] = await ctx.tools.what([path])
  const record = at?.kind === 'bundle' ? await recordAt(ctx, path) : null
  if (at !== undefined && at.kind !== 'none' && record === null) return refused(tr`${path} 已存在，不是链接。`)

  const given = req.text?.trim() ? await targetOf(req.text, ctx.library.root, ctx.session.cwd) : null
  if (typeof given === 'string') return refused(given)
  if (req.text?.trim() && given === null) return refused(tr`${req.text} 不是网址（http 或 https），也不是本机的文件夹。`)

  if (record === null) {
    if (given === null) return refused(tr`缺少链接的目标：${usage.link()}`)
    const look = await lookAt(given)
    const made: LinkRecord = { format: 1, kind: given.kind, target: given.target, title: look.title ?? titleFallback(given.target, given.kind), seen: look.seen, summary: null }
    const put = await putLink(ctx, path, made, {}, tr`添加链接`, false)
    return written(path, put, [tr`已添加链接 ${path}：${made.title}（${KIND_WORD[made.kind]()}，${made.target}）。`, seenLine(made.seen), nextSteps(path)].join('\n'))
  }

  const target = given ?? { kind: record.kind, target: record.target }
  const retarget = target.target !== record.target
  const look = await lookAt(target)
  if (!retarget && look.seen.state === null) return heard(tr`${path} 的目标暂时无法访问（${look.seen.problem ?? ''}），记录未改变。`)
  if (!retarget && look.seen.state === record.seen.state) return heard(tr`${path} 的目标未变化（${seenLine(record.seen)}）。`)
  const next: LinkRecord = { ...record, kind: target.kind, target: target.target, title: lookTitle(look, record, retarget, target), seen: look.seen }
  const note = retarget ? tr`目标改为 ${target.target}` : tr`目标已变化`
  const lines = [retarget ? tr`${path} 的目标已改为 ${target.target}。` : tr`${path} 的目标已变化，已记录。`, seenLine(next.seen)]
  if (summaryStale(next)) lines.push(tr`摘要基于之前的状态，可能已过期。读过目标后重新写入：say summary ${path} "<Markdown>"`)
  return written(path, await putLink(ctx, path, next, {}, note, true), lines.join('\n'))
}

const titleFallback = (target: string, kind: LinkRecord['kind']) => (kind === 'web' ? new URL(target).hostname : basename(target))

function lookTitle(look: Look, record: LinkRecord, retarget: boolean, target: { kind: LinkRecord['kind']; target: string }): string {
  if (look.title !== null) return look.title
  return retarget ? titleFallback(target.target, target.kind) : record.title
}

/** `say summary <link> <Markdown>`: the link's summary, written against the state seen last. */
async function summary(req: SayRequest, ctx: PluginContext): Promise<SayAnswer> {
  if (req.about === null || !req.text?.trim()) return refused(tr`缺少链接或摘要：${usage.summary()}`)
  const named = await linkNamed(ctx, req.about)
  if (named === null) return refused(notALink(req.about))
  const { path, record } = named
  const next: LinkRecord = { ...record, summary: { at: instant(Date.now()), state: record.seen.state } }
  const change: Change = { write: [{ name: SUMMARY, text: req.text.endsWith('\n') ? req.text : `${req.text}\n` }] }
  return written(path, await putLink(ctx, path, next, change, tr`写入摘要`, true), tr`已写入 ${path}/${SUMMARY}，基于 ${record.seen.at} 看到的目标状态。`)
}

/** `say snapshot <link> <file>`: a file of this machine copied into the link's snapshots. */
async function snapshot(req: SayRequest, ctx: PluginContext): Promise<SayAnswer> {
  if (req.about === null || !req.text?.trim()) return refused(tr`缺少链接或文件：${usage.snapshot()}`)
  const named = await linkNamed(ctx, req.about)
  if (named === null) return refused(notALink(req.about))
  const file = await localFile(req.text, ctx.session.cwd)
  if (file === null) return refused(tr`${req.text} 不是本机的文件。`)
  const { path, record } = named
  const name = `${SNAPSHOTS}/${basename(file)}`
  return written(path, await putLink(ctx, path, record, { copy: [{ name, from: file }] }, tr`添加快照 ${basename(file)}`, true), tr`已添加快照 ${path}/${name}。`)
}

const STATEMENTS = { link, summary, snapshot }

/** 链接: items whose content stays where it is, a web page or a folder on this machine, with a summary and snapshots. */
export const linkPlugin: Plugin = {
  contract: CONTRACT,
  name: pluginName('link'),
  version: PNEUMA_BASE_VERSION,
  title: tr`链接`,
  summary: tr`收藏网页和本机文件夹`,
  about: tr`链接是内容留在原处的条目：一个网页，或本机的一个文件夹。资料库只看一眼目标，记下标题和状态，不复制内容；摘要和快照由 Agent 写入。`,
  cognition: { title: tr`链接`, text: localizedText(new URL('../cognition/', import.meta.url), 'link-section.md') },
  storage: [{ dir: 'facts', kind: 'body' }],
  statements: Object.keys(STATEMENTS),
  ownerCommands: [],
  views: [ITEM_VIEW],
  presents: [{ suffix: SUFFIX, icon: 'link', view: ITEM_VIEW.id, add: (dir) => [addAction(dir)] }],

  async onSay(req, ctx) {
    return STATEMENTS[req.kind as keyof typeof STATEMENTS](req, ctx)
  },

  /** Holds only its own change to a link that replaces nothing but the record it kept first. */
  async revise(req, ctx) {
    if (keptAlready(ctx, req.path)) return { outcome: 'held', note: null }
    if (!isLinkPath(req.path)) return { outcome: 'declined', reason: tr`${req.path} 不是链接` }
    return { outcome: 'declined', reason: tr`链接中已有的摘要和快照被替换时，由溯源插件保留为历史副本` }
  },

  async onInspect(req, ctx) {
    const named = await linkNamed(ctx, req.target, false)
    if (named === null) return []
    const { record } = named
    const lines = [tr`目标：${record.target}（${KIND_WORD[record.kind]()}）`, tr`标题：${record.title}`, tr`状态：${seenLine(record.seen)}`, tr`摘要：${summaryLine(record)}`]
    return [{ title: tr`链接`, body: lines.join('\n'), data: { ...record, stale: summaryStale(record) } }]
  },

  async onView(req, ctx) {
    const shown = await itemView(ctx, req.params.path ?? '', req.params.sub ?? '')
    return shown ?? { title: tr`链接`, subtitle: req.params.path ?? null, blocks: [{ kind: 'empty', title: tr`不是链接`, hint: req.params.path ?? null }] }
  },

  async onItemView(path, ctx) {
    return isLinkPath(path) ? itemSection(ctx, path) : null
  },
}
