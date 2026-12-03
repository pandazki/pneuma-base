// One line for the page to show after a call: what happened, and how it went.
import { elsewhereWords, type ArchiveResult, type AskResult, type InspectResult, type OwnerResult, type PluginProblem, type PutResult, type SayResult } from '@pneuma-base/kernel'
import { tr } from '../tr.js'

export type Summary = { tone: 'good' | 'warn' | 'bad'; text: string }

const REFUSAL: Record<string, (subject: string) => string> = {
  'outside-library': (s) => tr`${s} 不在资料库内容范围内。`,
  'outside-grant': (s) => tr`${s} 超出当前授权范围。`,
  'no-such-file': (s) => tr`文件不存在：${s}`,
  'would-overwrite': (s) => tr`${s} 已存在内容不同的条目，未作修改。`,
  'original-path-taken': (s) => tr`原路径 ${s} 已存在文件，未作修改。`,
  'machine-state': (s) => tr`${s} 位于本机的状态目录 $PNEUMA_BASE_HOME 中，其中有授权和密钥，不能添加到资料库。`,
  'kept-out': (s) => tr`${s} 不是条目的内容，新内容会占用这些路径或将其算作内容，未作修改。`,
}

const refusal = (reason: string, subject: string) => REFUSAL[reason]?.(subject) ?? tr`未执行（${reason}）：${subject}`

/** A plugin that failed turns a good summary into a warning and says which plugin and why. */
function withProblems(summary: Summary, problems: PluginProblem[]): Summary {
  if (problems.length === 0) return summary
  const lines = problems.map((p) => tr`插件 ${p.plugin} 出错：${p.message}`)
  return { tone: summary.tone === 'bad' ? 'bad' : 'warn', text: [summary.text, ...lines].join('\n') }
}

export function ownerSummary(r: OwnerResult): Summary {
  return withProblems({ tone: r.outcome === 'done' ? 'good' : 'bad', text: r.text }, r.problems)
}

export function archiveSummary(kind: 'archive' | 'unarchive', r: ArchiveResult): Summary {
  if (r.outcome === 'refused') return withProblems({ tone: 'bad', text: refusal(r.reason, r.subject) }, r.problems)
  const text =
    kind === 'archive' ? (r.moved ? tr`已归档：${r.from} → ${r.to}` : tr`${r.from} 已归档，未移动`) : r.moved ? tr`已取消归档：${r.from} → ${r.to}` : tr`${r.to} 未归档，未移动`
  return withProblems({ tone: 'good', text }, r.problems)
}

export function putSummary(r: PutResult): Summary {
  if (r.outcome === 'refused') return withProblems({ tone: 'bad', text: [refusal(r.reason, r.subject), ...r.notes.map((n) => n.text)].join('\n') }, r.problems)
  return withProblems({ tone: 'good', text: [tr`已添加 ${r.path}`, ...r.notes.map((n) => n.text)].join('\n') }, r.problems)
}

export function saySummary(r: SayResult): Summary {
  return withProblems({ tone: r.outcome === 'heard' ? 'good' : 'bad', text: r.note }, r.problems)
}

export function askSummary(r: AskResult): Summary {
  if (r.outcome === 'refused') return withProblems({ tone: 'bad', text: r.text }, r.problems)
  return withProblems({ tone: 'good', text: r.outcome === 'withdrawn' ? tr`已撤回请求：${r.request.line}` : tr`已提交请求：${r.request.line}` }, r.problems)
}

/** For a verb that only reads: nothing to say unless a plugin failed. */
export function readSummary(problems: PluginProblem[]): Summary {
  return withProblems({ tone: 'good', text: tr`完成。` }, problems)
}

/** For inspect asked for content: a fetch that left it elsewhere says where it is still. */
export function inspectSummary(r: InspectResult): Summary {
  return r.content?.kind === 'elsewhere' ? withProblems({ tone: 'warn', text: tr`${elsewhereWords(r.content.provider, r.content.size)}。` }, r.problems) : readSummary(r.problems)
}

/** For a named whole pass: what it found, as its plugin wrote it. */
export function passSummary(body: string | null, problems: PluginProblem[]): Summary {
  return withProblems({ tone: 'good', text: body ?? tr`完成。` }, problems)
}
