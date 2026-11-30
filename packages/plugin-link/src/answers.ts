// How the link plugin's answers say things: what a look saw, the summary's state, a put that was refused.
import type { LibraryPath, PutResult, SayAnswer } from '@pneuma-base/kernel'
import { summaryStale, type LinkRecord, type Seen } from './model.js'
import { tr } from './tr.js'

export const heard = (note: string): SayAnswer => ({ outcome: 'heard', note })
export const refused = (note: string): SayAnswer => ({ outcome: 'not-heard', reason: 'refused', note })

/** What a look saw, in one line. */
export function seenLine(seen: Seen): string {
  if (seen.state === null) return tr`${seen.at} 未能访问目标：${seen.problem ?? ''}`
  if (seen.entries !== undefined) return tr`${seen.at} 读取目标的第一层：${seen.entries} 项`
  if (seen.status === undefined) return tr`${seen.at} 访问目标：${Object.entries(seen.facts ?? {}).map(([k, v]) => `${k} ${v}`).join(tr`，`)}`
  return tr`${seen.at} 访问目标：${[`HTTP ${seen.status}`, ...(seen.type === undefined ? [] : [seen.type])].join(tr`，`)}`
}

/** What the record says of the summary, in one line. */
export function summaryLine(r: LinkRecord): string {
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

export function written(path: LibraryPath, r: PutResult | string, text: string): SayAnswer {
  if (typeof r === 'string') return refused(r)
  return r.outcome === 'accepted' ? heard(text) : refused(putFailure(path, r))
}
