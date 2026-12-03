import {
  CONTENT_LIMIT,
  elsewhereWords,
  endText,
  quote,
  TEXT_ROWS,
  type ArchiveResult,
  type Ask,
  type AskResult,
  type CheckResult,
  type Content,
  type FindResult,
  type Hit,
  type InspectResult,
  type Level,
  type PlaceFacts,
  type OwnerCommandInfo,
  type OwnerRequest,
  type OwnerResult,
  type PluginProblem,
  type PutRequest,
  type PutResult,
  type SayResult,
  type Section,
} from '@pneuma-base/kernel'
import { commandOf, minute, problemLines } from './page.js'
import { sentences } from '@pneuma-base/sdk'
import { tr } from './tr.js'

const REFUSAL: Record<string, (subject: string) => string> = {
  'outside-library': (s) => tr`${s} 不在资料库内容范围内。库内路径相对于资料库根目录，不能是 .pneuma-base/ 或 PNEUMA-BASE.md；_archive/ 仅通过 archive 和 unarchive 存取。`,
  'outside-grant': (s) => tr`${s} 超出当前授权范围。`,
  'no-such-file': (s) => tr`文件不存在：${s}`,
  'would-overwrite': (s) => tr`${s} 已存在内容不同的条目，未作修改。请更换名称。`,
  'original-path-taken': (s) => tr`原路径 ${s} 已存在文件，未作修改。`,
  'agent-session': (s) => tr`${s}：--observed 仅限所有者使用，用于记录所有者一侧自动检测到的条目。来源已知时直接使用 --imported 或 --generated，不加 --observed。`,
  'inside-bundle': (s) => tr`${s} 是一个条目（带 .pneuma-item 标记的目录），其中的文件不能单独添加、移动或归档。修改时重新添加整个目录。`,
  'machine-state': (s) => tr`${s} 位于本机的状态目录 $PNEUMA_BASE_HOME 中，其中有授权和密钥，不能添加到资料库。`,
  'kept-out': (s) => tr`${s} 不是条目的内容，新内容会占用这些路径或将其算作内容，未作修改。将它们移出该目录，或在新内容的 .gitignore 中保留排除它们的规则。`,
}

function tail(notes: { plugin: string; text: string }[], problems: PluginProblem[]): string[] {
  return [...notes.map((n) => tr`  ${n.plugin}：${n.text}`), ...problemLines({ problems })]
}

function refusal(reason: string, subject: string): string {
  return tr`拒绝（${reason}）：${REFUSAL[reason]?.(subject) ?? subject}`
}

export function putText(req: PutRequest, r: PutResult): string[] {
  if (r.outcome === 'refused') {
    // Plugins that could have kept a copy of the replaced content say why they did not, and what would let them.
    const head = r.notes.length > 0 ? tr`拒绝（${r.reason}）：${r.subject} 已存在内容不同的条目，且没有插件可保留旧内容，未作修改。` : refusal(r.reason, r.subject)
    return [head, ...tail(r.notes, r.problems)]
  }
  const head =
    req.kind === 'register' ? tr`已登记 ${r.path}` : req.kind === 'move' ? tr`已移动到 ${r.path}` : r.copied ? tr`已添加 ${r.path}` : tr`${r.path} 内容相同，未复制`
  return [head, ...tail(r.notes, r.problems)]
}

type Entry = { key: string; path: string | null; marks: string[]; details: string[]; group: string | null }

/**
 * Hits in rank order. The hits on one path (or title) make one entry: the kernel's mark beside it,
 * each plugin's detail after it. Entries that share a group print under it at the place of the
 * first, one indented line each; an entry without a path describes the group, so it comes first.
 */
function findText(r: FindResult, none = tr`无结果`): string[] {
  const entries = new Map<string, Entry>()
  for (const h of r.hits) {
    const key = h.path ?? h.title
    const entry = entries.get(key) ?? { key, path: h.path, marks: [], details: [], group: null }
    entries.set(key, entry)
    entry.group ??= h.group
    if (h.detail === null) continue
    if (h.by === 'kernel') entry.marks.push(h.detail)
    else entry.details.push(h.detail)
  }
  const all = [...entries.values()]
  const named = (e: Entry) => e.marks.reduce((name, m) => tr`${name}（${m}）`, e.key)
  const printed = new Set<string>()
  const lines = all.flatMap((e) => {
    if (e.group === null) return [named(e), ...e.details.map((d) => `  ${d}`)]
    if (printed.has(e.group)) return []
    printed.add(e.group)
    const members = all.filter((m) => m.group === e.group)
    const own = members.filter((m) => m.path === null && m.details.length > 0).map((m) => `  ${m.details.join(' · ')}`)
    return [e.group, ...own, ...members.filter((m) => m.path !== null).map((m) => `  ${[named(m), ...m.details].join('  ')}`)]
  })
  return [...(lines.length === 0 ? [none] : lines), ...tail([], r.problems)]
}

/**
 * What plugins know comes first, the file's own facts after, its content last when asked. A target
 * with no file may still be something a plugin knows, such as a scene.
 */
export function inspectText(target: string, r: InspectResult, inner: string | null = null): string[] {
  const f = r.file
  const what = f === null ? '' : f.kind === 'bundle' ? tr`条目（带标记的目录）` : tr`${f.size ?? 0} 字节`
  const print = f?.fingerprint ? tr` · 内容哈希 ${f.fingerprint.slice(0, 12)}…` : ''
  const file = f
    ? [tr`${f.archived ? tr`${f.path}（已归档）` : f.path} · ${what}，修改时间 ${minute(f.modifiedAt)}${print}`, ...(f.level && r.content?.kind !== 'level' ? levelText(f.path, f.level) : [])]
    : r.place
      ? placeText(r.place)
      : r.sections.length > 0 || r.request || r.version || r.provenancePending
        ? []
        : [tr`资料库中不存在该文件：${target}`]
  const request = r.request ? requestText(r.request) : []
  const p = r.provenance
  // An unknown origin is said only of what no plugin speaks of: a plugin that does, the ledger, says what it knows.
  const provenance = !p || (p.kind === 'unknown' && r.sections.length > 0) ? [] : p.kind === 'agent-generated' ? [tr`Agent 生成 · ${p.creationId}`, ...p.references.map(ref => `  ${ref.namespace} · ${ref.id}${ref.scope ? ` (${ref.scope})` : ''}`)] : [p.kind === 'user-uploaded' ? tr`用户上传` : tr`来源待考`]
  const details = r.sections.length ? [...provenance, ...file] : [...file.slice(0, 1), ...provenance, ...file.slice(1)]
  return [...request, ...sectionsText(r.sections), ...(r.provenancePending ? [tr`来源登记尚未完成`] : []), ...details, ...(r.content && r.file ? contentText(target, r.content, inner) : []), ...tail([], r.problems)]
}

/** How many entries of a level the command line names before it gives the total and the command for the rest. */
const LISTED = 20

/** One level of a directory: its first entries, how many there are, and where to see the rest. */
function levelText(dir: string, level: Level): string[] {
  const total = level.entries.length + level.more
  const named = level.entries.slice(0, LISTED).map((e) => `  ${e.kind === 'dir' ? `${e.name}/` : e.name}${e.kind === 'file' && e.size !== null ? tr`  ${e.size} 字节` : ''}`)
  const atLeast = level.more > 0
  const head = atLeast ? tr`第一层，至少 ${total} 项：` : tr`第一层，共 ${total} 项：`
  const rest = total <= LISTED ? [] : [atLeast ? tr`  ……至少 ${total} 项，查看全部：show files --dir ${quote(dir)}` : tr`  ……共 ${total} 项，查看全部：show files --dir ${quote(dir)}`]
  return [head, ...named, ...rest]
}

/** A directory that is no item, or an ignored place. */
function placeText(p: PlaceFacts): string[] {
  switch (p.kind) {
    case 'open':
      return [tr`${p.path}/ · 目录，含已登记的条目`, ...levelText(p.path, p.level)]
    case 'closed': {
      const files = p.exceeded ? tr`至少 ${p.files} 个文件` : tr`${p.files} 个文件`
      const marks = p.markers.length === 0 ? '' : tr`，顶层含 ${p.markers.join(tr`、`)}`
      return [tr`${p.path}/ · 目录，未登记，${files}${marks}`]
    }
    case 'ignored':
      return ['name' in p.by ? tr`${p.path} 已被忽略（按名称 ${p.by.name}），搜索、检查和登记均不涉及。` : tr`${p.path} 已被忽略（按路径 ${p.by.path}），搜索、检查和登记均不涉及。`]
  }
}

/** One request in full: who asked and when, why, the command, and where it stands. */
function requestText(q: OwnerRequest): string[] {
  return [tr`请求 ${q.id}`, tr`  提交者：${q.by.name} · ${minute(q.at)}`, tr`  原因：${q.why}`, tr`  命令：${q.line}`, tr`  状态：${endText(q)}`]
}

export function askText(r: AskResult): string[] {
  if (r.outcome === 'refused') return [tr`拒绝（${r.reason}）：${r.text}`, ...tail([], r.problems)]
  const q = r.request
  if (r.outcome === 'withdrawn') return [tr`已撤回请求 ${q.id}：${q.line}`, ...tail([], r.problems)]
  const head = r.again ? tr`该请求已提交，待处理：${q.line}（请求 ${q.id}，提交于 ${minute(q.at)}），无需重复提交。` : tr`已请求所有者执行：${q.line}（请求 ${q.id}）`
  const next = tr`该请求显示在管理界面首页和 request list 中，所有者批准后以所有者身份按原样运行。结果见下次 check 的「已提交的请求」；不再需要时用 ask --withdraw ${q.id} 撤回。`
  return [head, ...(r.again ? [] : [next]), ...tail([], r.problems)]
}

/** The caller's own requests in check: those the owner decided since it last looked, each with how it ended, and how many still wait. */
function requestsText({ ended, pending, more = 0 }: CheckResult['requests']): string[] {
  if (ended.length === 0 && pending === 0 && more === 0) return []
  const later = more === 0 ? [] : [tr`另有 ${more} 个请求已有结果，将在下次 check 中列出。`]
  const waiting = pending === 0 ? [] : [tr`${pending} 个请求待处理。`]
  return [tr`## 已提交的请求`, ...ended.map((q) => tr`- ${q.id} ${q.line}：${endText(q)}`), ...later, ...waiting]
}

function contentText(target: string, c: Content, inner: string | null): string[] {
  switch (c.kind) {
    case 'text':
      return [tr`内容（UTF-8 文本，${c.size} 字节）：`, c.text.endsWith('\n') ? c.text.slice(0, -1) : c.text]
    case 'other':
      return [tr`内容：${c.why === 'not-utf8' ? tr`非 UTF-8 文本` : tr`超过 ${CONTENT_LIMIT / 1024} KB 上限`}${c.type === null ? '' : tr`，${c.type}`}，${c.size} 字节，未返回。`]
    case 'level':
      return [...levelText(c.path, c.level), tr`查看其中一个文件：inspect ${target} --content <文件>`]
    case 'elsewhere':
      return [tr`${elsewhereWords(c.provider, c.size)}。下载：inspect ${target} --content${inner === null ? '' : ` ${inner}`} --fetch`]
    case 'unavailable':
      if (c.reason === 'outside-grant') return [tr`内容：${c.path} 超出当前授权范围，不返回内容。`]
      if (c.reason === 'not-a-bundle') return [tr`内容：${c.path} 是文件，不是带标记的目录，不含其他文件；查看该文件：inspect ${target} --content`]
      return [tr`内容：${c.path} 中不存在 ${inner}。`]
  }
}

export function sayText(r: SayResult): string[] {
  const head = r.outcome === 'heard' ? tr`已记录（${r.by}）：${r.note}` : tr`未记录（${r.reason}）：${r.note}`
  return [head, ...tail([], r.problems)]
}

/**
 * What only the owner can settle, for an agent to pass on: each sentence and who raises it, then for
 * each answer the command the owner runs, the suggested one marked.
 */
function asksText(asks: readonly Ask[], commands: readonly OwnerCommandInfo[], root: string): string[] {
  if (asks.length === 0) return []
  const library = `--library ${quote(root)}`
  return [
    tr`## 需所有者处理`,
    ...asks.flatMap((a) => [
      tr`- ${a.text}（${typeof a.by === 'string' ? a.by : a.by.name}）`,
      ...a.actions.map((x, i) => `  pneuma-base ${commandOf(x, commands)} ${library}  # ${i === a.suggested ? tr`${x.label}（推荐）` : x.label}`),
    ]),
    tr`以上事项仅所有者可决定：告知所有者，由所有者在自己的终端中运行上述命令，或在管理界面首页操作。`,
  ]
}

/** The most an agent's start or check prints, in bytes: the answer fits its context however much the library holds. */
export const AGENT_TEXT_LIMIT = 8 * 1024
/**
 * The most an agent's start or check answers as JSON (`--json`, MCP's structured content), in bytes as
 * `--json` prints it: four times the text, which names in one line what the JSON gives as fields, an
 * ask with the forms of its answers.
 */
export const AGENT_JSON_LIMIT = 32 * 1024

/** What a bounded answer left out, by kind, and where all of it is. */
type Cut = { sections?: number; requests?: number; asks?: number; hits?: number; where: string }
type PartKind = Exclude<keyof Cut, 'where'>
type Part<T> = { kind: PartKind; value: T }
type Shaped<J> = { json: J; lines: string[] }

const PART_WORDS: Record<PartKind, (n: number) => string> = {
  sections: (n) => tr`${n} 节状态`,
  requests: (n) => tr`${n} 个已提交请求的结果`,
  asks: (n) => tr`${n} 项需所有者处理的事项`,
  hits: (n) => tr`${n} 个可能相关的条目`,
}

const decidedIn = (r: CheckResult['requests']) => r.ended.length + (r.more ?? 0)

function cutOf(left: readonly Part<unknown>[], where: string): Cut | null {
  if (left.length === 0) return null
  const cut: Cut = { where }
  for (const p of left) {
    const n = p.kind === 'requests' ? decidedIn(p.value as CheckResult['requests']) : 1
    if (n > 0) cut[p.kind] = (cut[p.kind] ?? 0) + n
  }
  return cut
}

const cutLine = (cut: Cut) =>
  sentences(tr`……另有 ${(Object.keys(PART_WORDS) as PartKind[]).flatMap((k) => (cut[k] === undefined ? [] : [PART_WORDS[k](cut[k])])).join(tr`、`)}未列出。`, cut.where)

/**
 * The answer with as many of its parts as fit, in the order the text prints them: the first part that
 * would take the text past AGENT_TEXT_LIMIT or the JSON past AGENT_JSON_LIMIT, and every part after it,
 * are left out of both forms, so the two name the same things, and `cut` says what is missing and where.
 */
function fitted<J>(parts: number, shape: (kept: number) => Shaped<J>): Shaped<J> {
  const fits = (a: Shaped<J>) => Buffer.byteLength(a.lines.join('\n')) <= AGENT_TEXT_LIMIT && Buffer.byteLength(JSON.stringify(a.json, null, 2)) <= AGENT_JSON_LIMIT
  const whole = shape(parts)
  if (fits(whole)) return whole
  let best = shape(0)
  for (let kept = 1; kept < parts; kept++) {
    const next = shape(kept)
    if (!fits(next)) break
    best = next
  }
  return best
}

const STATUS_REST = tr`完整状态：show ledger.status；需所有者处理的事项：首页的「待处理」。`

/** check's parts in the order its text prints them: each section, the caller's requests, each ask. */
function checkParts(r: CheckResult): Part<unknown>[] {
  const { ended, pending, more = 0 } = r.requests
  return [
    ...r.sections.map((value) => ({ kind: 'sections' as const, value })),
    ...(ended.length > 0 || pending > 0 || more > 0 ? [{ kind: 'requests' as const, value: r.requests }] : []),
    ...r.asks.map((value) => ({ kind: 'asks' as const, value })),
  ]
}

/** The check answer holding only the kept parts. */
function keptCheck(r: CheckResult, kept: readonly Part<unknown>[]): CheckResult {
  const of = <T>(kind: PartKind) => kept.filter((p) => p.kind === kind).map((p) => p.value as T)
  return { ...r, sections: of<Section>('sections'), asks: of<Ask>('asks'), requests: of<CheckResult['requests']>('requests')[0] ?? { ended: [], pending: r.requests.pending } }
}

const checkLines = (r: CheckResult, commands: readonly OwnerCommandInfo[], root: string) => [...sectionsText(r.sections), ...requestsText(r.requests), ...asksText(r.asks, commands, root)]

/** check as both forms, bounded together. */
export function checkAnswer(r: CheckResult, commands: readonly OwnerCommandInfo[], root: string): Shaped<CheckResult & { cut?: Cut }> {
  const parts = checkParts(r)
  return fitted(parts.length, (n) => {
    const kept = keptCheck(r, parts.slice(0, n))
    const cut = cutOf(parts.slice(n), STATUS_REST)
    const own = checkLines(kept, commands, root)
    const lines = [...(own.length === 0 && cut === null ? [tr`无可报告内容`] : own), ...tail([], r.problems), ...(cut === null ? [] : [cutLine(cut)])]
    return { json: { ...kept, ...(cut === null ? {} : { cut }) }, lines }
  })
}

/** The hits of each entry find's text prints, by the path or the title they share, in rank order. */
function entriesOf(hits: readonly Hit[]): Hit[][] {
  const entries = new Map<string, Hit[]>()
  for (const h of hits) entries.set(h.path ?? h.title, [...(entries.get(h.path ?? h.title) ?? []), h])
  return [...entries.values()]
}

/** start's three parts under their headings, bounded together. A part with nothing prints nothing; the related part says when nothing is related. */
export function startAnswer(
  say: SayResult,
  check: CheckResult,
  find: FindResult,
  sentence: string,
  commands: readonly OwnerCommandInfo[],
  root: string,
): Shaped<{ say: SayResult; check: CheckResult; find: FindResult; cut?: Cut }> {
  const heading = (title: string, lines: string[]) => (lines.length > 0 ? [title, ...lines] : [])
  const entries = entriesOf(find.hits)
  const parts: Part<unknown>[] = [...checkParts(check), ...entries.map((value) => ({ kind: 'hits' as const, value }))]
  const where = sentences(STATUS_REST, tr`全部可能相关的条目：find ${quote(sentence)}`)
  return fitted(parts.length, (n) => {
    const kept = parts.slice(0, n)
    const c = keptCheck(check, kept)
    const f: FindResult = { ...find, hits: kept.flatMap((p) => (p.kind === 'hits' ? (p.value as Hit[]) : [])) }
    const cut = cutOf(parts.slice(n), where)
    const related = f.hits.length === 0 && entries.length > 0 ? tail([], f.problems) : findText(f, tr`暂无相关条目`)
    const lines = [
      ...heading(tr`【已记录】`, sayText(say)),
      ...heading(tr`【资料库的变化与状态】`, [...checkLines(c, commands, root), ...tail([], check.problems)]),
      ...heading(tr`【可能相关的条目】`, related),
      ...(cut === null ? [] : [cutLine(cut)]),
    ]
    return { json: { say, check: c, find: f, ...(cut === null ? {} : { cut }) }, lines }
  })
}

/** How many entries one page of find holds. */
export const FIND_ROWS = TEXT_ROWS

/**
 * One page of find, as both forms: the hits of its entries (FIND_ROWS of them, by the path or the
 * title they share), and when there are more entries than one page, how many and the command for the
 * next page.
 */
export function findAnswer(r: FindResult, page: number, next: (page: number) => string): Shaped<FindResult & { more?: { count: number; next: string | null } }> {
  const entries = entriesOf(r.hits)
  const shown: FindResult = { ...r, hits: entries.slice((page - 1) * FIND_ROWS, page * FIND_ROWS).flat() }
  if (entries.length <= FIND_ROWS && page === 1) return { json: shown, lines: findText(shown) }
  const last = page * FIND_ROWS >= entries.length
  const more = { count: entries.length, next: last ? null : next(page + 1) }
  const line = more.next === null ? tr`……共 ${entries.length} 个条目，当前第 ${page} 页，已是最后一页。` : tr`……共 ${entries.length} 个条目，当前第 ${page} 页；下一页：${more.next}`
  return { json: { ...shown, more }, lines: [...findText(shown, tr`第 ${page} 页无结果`), line] }
}

export function archiveText(kind: 'archive' | 'unarchive', r: ArchiveResult): string[] {
  if (r.outcome === 'refused') return [refusal(r.reason, r.subject), ...tail([], r.problems)]
  const head =
    kind === 'archive'
      ? r.moved ? tr`已归档：${r.from} → ${r.to}` : tr`${r.from} 此前已归档：${r.to}`
      : r.moved ? tr`已取消归档：${r.from} → ${r.to}` : tr`${r.to} 已在原路径，未移动`
  return [head, ...tail(r.notes, r.problems)]
}

export function ownerText(r: OwnerResult): string[] {
  return [r.outcome === 'refused' ? tr`拒绝（${r.reason}）：${r.text}` : r.text, ...tail([], r.problems)]
}

function sectionsText(sections: Section[]): string[] {
  return sections.flatMap((s) => [tr`## ${s.title}（${s.plugin}）`, s.body])
}
