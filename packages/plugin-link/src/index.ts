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
  type ProbeResult,
  type SayAnswer,
  type SayRequest,
} from '@pneuma-base/kernel'
import { heard, refused, seenLine, summaryLine, written } from './answers.js'
import { keptAlready, putLink, recordAt, type Change } from './bundle.js'
import { LINK_COMMANDS } from './commands.js'
import { insideTarget, localFile } from './look.js'
import { isLinkPath, linkPath, SNAPSHOTS, SUFFIX, SUMMARY, summaryStale, type LinkRecord } from './model.js'
import { recheck } from './recheck.js'
import { kindTitle, lookAt, reachable, targetFor, titleFallback } from './targets.js'
import { tr } from './tr.js'
import { addAction, itemSection, itemView, ITEM_VIEW, linkCard } from './views.js'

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

/**
 * `say link <path> <target> [--look <kind>]`: a new link, looked at once. `say link <link>`: looks at
 * its target again; with a target, points it there.
 */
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

  const named = req.args.look?.[0] ?? null
  const given = req.text?.trim() ? await targetFor(ctx, req.text, named) : null
  if (typeof given === 'string') return refused(given)

  if (record === null) {
    if (given === null) return refused(tr`缺少链接的目标：${usage.link()}`)
    const look = await lookAt(ctx, given)
    const made: LinkRecord = { format: 1, kind: given.kind, target: given.target, title: look.title ?? titleFallback(given), seen: look.seen, summary: null }
    const put = await putLink(ctx, path, made, look.page === undefined ? {} : { page: look.page }, tr`添加链接`, false)
    return written(path, put, [tr`已添加链接 ${path}：${made.title}（${kindTitle(ctx, made.kind)}，${made.target}）。`, seenLine(made.seen), nextSteps(path)].join('\n'))
  }
  const again = await recheck(ctx, path, record, given)
  return again.outcome === 'refused' ? refused(again.text) : heard(again.text)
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

/** The probe of a link: whether its target can be reached now. Nothing is written. */
async function probeTarget(path: LibraryPath, ctx: PluginContext): Promise<ProbeResult> {
  const record = await recordAt(ctx, path)
  return record === null ? { ok: true } : reachable(ctx, { kind: record.kind, target: record.target })
}

/** A file inside a folder link's target, for the page to show; a web link points at no file. */
async function fileInTarget(path: LibraryPath, file: string, ctx: PluginContext): Promise<string | null> {
  const record = await recordAt(ctx, path)
  return record?.kind === 'folder' ? insideTarget(record.target, file) : null
}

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
  ownerCommands: LINK_COMMANDS,
  views: [ITEM_VIEW],
  presents: [{ suffix: SUFFIX, icon: 'link', view: ITEM_VIEW.id, add: (dir) => [addAction(dir)], file: fileInTarget, card: linkCard, deletes: tr`只删除资料库中的链接和它的摘要、快照，链接指向的网页或文件夹保持不变。` }],
  probes: [{ name: 'target', applies: isLinkPath, every: 600, patience: 7, run: probeTarget }],

  /** The looks other enabled plugins offer, so an agent knows it can name one. */
  async onDescribe(ctx) {
    const looks = ctx.library.plugins.flatMap((p) => (p.looks ?? []).map((l) => tr`${`\`${p.name}.${l.name}\``}（${l.title}）`))
    return looks.length === 0 ? null : tr`此资料库中其他插件提供的查看方式：${looks.join(tr`、`)}。`
  },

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
    const lines = [tr`目标：${record.target}（${kindTitle(ctx, record.kind)}）`, tr`标题：${record.title}`, tr`状态：${seenLine(record.seen)}`, tr`摘要：${summaryLine(record)}`]
    return [{ title: tr`链接`, body: lines.join('\n'), data: { ...record, stale: summaryStale(record) } }]
  },

  async onView(req, ctx) {
    const shown = await itemView(ctx, req.params.path ?? '', req.params.sub ?? '', req.params.file ?? '')
    return shown ?? { title: tr`链接`, subtitle: req.params.path ?? null, blocks: [{ kind: 'empty', title: tr`不是链接`, hint: req.params.path ?? null }] }
  },

  async onItemView(path, ctx) {
    return isLinkPath(path) ? itemSection(ctx, path) : null
  },
}
