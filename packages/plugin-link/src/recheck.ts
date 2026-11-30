import { posix } from 'node:path'
import { isFailure, type LibraryPath, type PluginContext } from '@pneuma-base/kernel'
import { seenLine, written } from './answers.js'
import { putLink } from './bundle.js'
import type { Target } from './look.js'
import { PAGE, summaryStale, type LinkRecord } from './model.js'
import { lookAt, titleFallback } from './targets.js'
import { tr } from './tr.js'

/** Whether the link at `path` holds any of a web page's own files. */
async function hasPage(ctx: PluginContext, path: LibraryPath): Promise<boolean> {
  const level = await ctx.tools.storage.overview(posix.join(path, PAGE), { limit: 1 })
  return !isFailure(level) && level.entries.length > 0
}

/** What looking at a link's target again came to, and what to say of it. */
export type Recheck = { outcome: 'same' | 'changed' | 'unreachable' | 'refused'; text: string; problem?: string }

/**
 * Looks at the target of the link at `path` again, or at `to` instead: a different state, or another
 * target, is written into the record, so a summary written before may be out of date.
 */
export async function recheck(ctx: PluginContext, path: LibraryPath, record: LinkRecord, to: Target | null): Promise<Recheck> {
  const target = to ?? { kind: record.kind, target: record.target }
  const retarget = target.target !== record.target || target.kind !== record.kind
  const look = await lookAt(ctx, target)
  if (!retarget && look.seen.state === null) return { outcome: 'unreachable', text: tr`${path} 的目标暂时无法访问（${look.seen.problem ?? ''}），记录未改变。`, problem: look.seen.problem ?? '' }
  if (!retarget && look.seen.state === record.seen.state) {
    // A link added before the page's own files were kept takes them on the next look.
    if (look.page === undefined || Object.keys(look.page).length === 0 || (await hasPage(ctx, path))) return { outcome: 'same', text: tr`${path} 的目标未变化（${seenLine(record.seen)}）。` }
    const put = await putLink(ctx, path, { ...record, seen: look.seen }, { page: look.page }, tr`补充网页的预览图和图标`, true)
    const answer = written(path, put, tr`${path} 的目标未变化，已补充网页的预览图和图标。`)
    return answer.outcome === 'heard' ? { outcome: 'same', text: answer.note } : { outcome: 'refused', text: answer.note }
  }
  const title = look.title ?? (retarget ? titleFallback(target) : record.title)
  const next: LinkRecord = { ...record, kind: target.kind, target: target.target, title, seen: look.seen }
  const lines = [retarget ? tr`${path} 的目标已改为 ${target.target}。` : tr`${path} 的目标已变化，已记录。`, seenLine(next.seen)]
  if (summaryStale(next)) lines.push(tr`摘要基于之前的状态，可能已过期。读过目标后重新写入：say summary ${path} "<Markdown>"`)
  const answer = written(path, await putLink(ctx, path, next, look.page === undefined ? {} : { page: look.page }, retarget ? tr`目标改为 ${target.target}` : tr`目标已变化`, true), lines.join('\n'))
  return answer.outcome === 'heard' ? { outcome: 'changed', text: answer.note } : { outcome: 'refused', text: answer.note }
}
