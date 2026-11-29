// The words agents and owners read: states, what each means, the one-line look, check's section,
// what a put or archive is told, and the cognition section. The plugin's name goes into every command.
import { usageOf } from '../../params.js'
import type { PluginContext, PluginNoteAnswer, Tag } from '../../types.js'
import type { Skipped } from '../records.js'
import { onlyTarget, type Kit, type Settled } from './reconcile.js'
import type { Look, Status, TargetAdapter } from './target.js'
import { sentences } from '../../locale.js'
import { tr } from '../../tr.js'

/** Each state as the tag the kit's pages show, so a target's own blocks can say the same. */
export const STATUS: Record<Status, Tag> = {
  published: { text: tr`已发布`, tone: 'good' },
  pending: { text: tr`待发布`, tone: 'warn' },
  unpublished: { text: tr`未发布`, tone: 'neutral' },
  'pending-unpublish': { text: tr`待取消发布`, tone: 'warn' },
  archived: { text: tr`已归档`, tone: 'neutral' },
  missing: { text: tr`条目缺失`, tone: 'bad' },
  unknown: { text: tr`状态未知`, tone: 'bad' },
}

/** What a state means, for the states that need saying: a sentence without its full stop, as a tip shows it. */
export const MEANING: Record<Status, (l: Look) => string | null> = {
  published: () => null,
  unpublished: () => tr`由所有者决定是否发布`,
  pending: () => tr`开关已开启，部署目标上不是当前内容`,
  'pending-unpublish': (l) => tr`不应发布，部署目标上仍有 ${[...l.held.keys()].join(tr`、`)}`,
  archived: (l) => (l.thing.on ? tr`开关已开启，取消归档后发布` : null),
  missing: () => tr`开关已开启，资料库中该路径上的条目不存在`,
  unknown: (l) => tr`无法读取部署目标：${l.unreachable}`,
}

/** One line, most important first: the state, the address, the switch, the site name, then what the state means. */
export function lookText(l: Look): string {
  const fields = [STATUS[l.status].text, ...(l.url ? [l.url] : []), l.thing.on ? tr`开关已开启` : tr`开关已关闭`, ...(l.site ? [tr`站点名称 ${l.site}`] : [])].join(' · ')
  const meaning = MEANING[l.status](l)
  return meaning === null ? fields : sentences(tr`${fields}。`, meaning)
}

const UNSETTLED: ReadonlySet<Status> = new Set(['pending', 'pending-unpublish', 'missing', 'unknown'])

/** check: the declared items whose target does not match their switch and content. */
export function unsettledText(kit: Kit, all: readonly Look[], targetSet: boolean): { body: string; data: unknown } | null {
  const off = all.filter((l) => UNSETTLED.has(l.status))
  if (off.length === 0) return null
  const lines = off.map((l) => {
    const meaning = MEANING[l.status](l)
    const state = tr`${l.thing.path}：${STATUS[l.status].text}。`
    return meaning === null ? state : sentences(state, meaning)
  })
  const next = targetSet ? tr`可运行 ${kit.name} sync 重新同步；部署目标出错时告知所有者。` : tr`未连接部署目标，请告知所有者：${kit.name} target set。`
  return { body: [...lines, next].join('\n'), data: off.map((l) => ({ path: l.thing.path, status: l.status, held: [...l.held.keys()] })) }
}

/** check: the facts of the records that are not records. They stay as they are and count for nothing. */
export function skippedText(kit: Kit, skipped: readonly Skipped[]): { body: string; data: unknown } | null {
  if (skipped.length === 0) return null
  return { body: skipped.map((s) => tr`${kit.name} 的记录 ${s.at}：${s.reason}`).join('\n'), data: skipped }
}

/** How the flags of one kind are written after `<name> target set`, with `--kind` when the kit has several; `required`: those alone. */
export function kindUsage(kit: Kit, t: TargetAdapter, required = false): string {
  const flags = required ? t.params.filter((f) => f.required) : t.params
  return [...(onlyTarget(kit) ? [] : [`--kind ${t.kind}`]), usageOf({ flags })].filter((s) => s !== '').join(' ')
}

/** The alternatives of `<name> target set`, required flags only: what the owner types to set a target. */
function targetSetHint(kit: Kit): string {
  return `${kit.name} target set ${kit.targets.map((t) => kindUsage(kit, t, true)).join(tr`，或 `)}`.trimEnd()
}

export const noTarget = (kit: Kit) => tr`未连接部署目标：${targetSetHint(kit)}`

/** What moved the target of an item: a put to its path (a move is a put too), or an archive or unarchive of it. */
export type Moved = 'add' | 'move' | 'archive' | 'unarchive'

/**
 * Said when the target failed after `Moved` succeeded: that it did, and to an agent that it need not
 * do it again and what publishing waits for.
 */
const SUCCEEDED: Record<Moved, { failed: (path: string, message: string) => string; again: (plugin: string) => string }> = {
  add: {
    failed: (path, message) => tr`添加已成功，${path} 同步到部署目标失败：${message}。`,
    again: (plugin) => tr`无需重做添加；发布需等待所有者在终端中运行 ${plugin} sync，必要时告知所有者。`,
  },
  move: {
    failed: (path, message) => tr`移动已成功，${path} 同步到部署目标失败：${message}。`,
    again: (plugin) => tr`无需重做移动；发布需等待所有者在终端中运行 ${plugin} sync，必要时告知所有者。`,
  },
  archive: {
    failed: (path, message) => tr`归档已成功，${path} 同步到部署目标失败：${message}。`,
    again: (plugin) => tr`无需重做归档；发布需等待所有者在终端中运行 ${plugin} sync，必要时告知所有者。`,
  },
  unarchive: {
    failed: (path, message) => tr`取消归档已成功，${path} 同步到部署目标失败：${message}。`,
    again: (plugin) => tr`无需重做取消归档；发布需等待所有者在终端中运行 ${plugin} sync，必要时告知所有者。`,
  },
}

/** An item published again: its address when the target gives one, and the old sites taken down. */
function republished(path: string, url: string | null, dropped: readonly string[]): string {
  if (dropped.length === 0) return url ? tr`${path} 已重新发布：${url}` : tr`${path} 已重新发布`
  const old = dropped.join(tr`、`)
  return url ? tr`${path} 已重新发布：${url}；旧站点 ${old} 已取消发布` : tr`${path} 已重新发布；旧站点 ${old} 已取消发布`
}

/**
 * What the caller whose put or archive moved the target is told. A target that failed is a problem
 * the kernel lists while the verb still succeeds (K8), worded so an agent whose sandbox cannot reach
 * the target reads that its work is in and publishing waits for the owner; a missing target is a
 * note, as nothing is published anywhere then.
 */
export function followed(kit: Kit, r: Settled, ctx: PluginContext, moved: Moved): PluginNoteAnswer | null {
  const { path } = r.thing
  if (r.problem?.kind === 'failed') {
    const said = SUCCEEDED[moved]
    const now = r.status === 'pending-unpublish' ? tr`部署目标上仍有该条目。` : r.status === 'pending' ? tr`部署目标上不是资料库的当前内容。` : tr`当前状态：${STATUS[r.status].text}。`
    // The owner reads this on the page too, where the row offers 重试: it names no command.
    const again = ctx.actor.kind === 'agent' ? [said.again(kit.name)] : []
    return { note: null, problems: [sentences(said.failed(path, r.problem.message), now, ...again)] }
  }
  if (r.problem?.kind === 'no-target') return { text: tr`${path} 开关已开启，未连接部署目标，未发布` }
  const published = r.done.find((d) => d.kind === 'publish')
  const dropped = r.done.filter((d) => d.kind === 'unpublish').map((d) => d.site)
  if (published) return { text: republished(path, published.url, dropped) }
  return dropped.length > 0 ? { text: tr`${path} 已取消发布` } : null
}

/** What stays published when the plugin is disabled anyway; null when nothing does. */
export function staysPublished(kit: Kit, all: readonly Look[]): string | null {
  const published = all.filter((l) => l.held.size > 0)
  if (published.length === 0) return null
  const names = published.map((l) => (l.url ? tr`${l.thing.path}（${l.url}）` : l.thing.path))
  return tr`仍有 ${published.length} 个已发布：${names.join(tr`、`)}。停用后它们保留在部署目标上，不再随资料库更新；如需取消发布，先运行 ${kit.name} unpublish，再停用。`
}

/** The section the plugin adds to the description and skills: what an agent may do, and what is the owner's. */
export function cognitionText(kit: Kit, heading: string, more: string | null): string {
  return tr`## ${heading}

此资料库已启用**${kit.title}**插件。可发布的成果（例如一个网站目录）添加到资料库后，声明其可部署：

\`\`\`sh
pneuma-base @{{授权的名字}} say deployable sites/shop
\`\`\`

声明不会发布条目。是否发布由所有者通过开关决定，Agent 无法开启；也不要自行部署到其他位置，需要发布时告知所有者。开关已开启的条目，部署目标随资料库更新：同一路径添加新内容，部署目标上更新为新内容；移动后，改用新路径的站点；归档后取消发布。\`inspect\` 显示条目已发布、未发布还是待发布，以及地址；\`check\` 列出部署目标上不是当前内容的条目，\`pneuma-base @{{授权的名字}} ${kit.name} sync\` 重新同步。${more === null ? '' : `\n\n${more}`}
`
}
