// What the ledger answers: data for --json and short Chinese text for agents. Pure, except that
// text reads the home directory to show it as ~ (the kernel's shortDir). ARCHITECTURE.md「找和看」.
import { shortDir, TEXT_ROWS, type Fingerprint, type Instant, type LibraryPath, type PluginSection } from '@pneuma-base/kernel'
import { ADHOC_SCENE, type Fact, type FactActor, type How, type ItemId, type SceneId } from './facts.js'
import type { Conversation } from './conversation.js'
import { copyKey, type HistoryRow, type ItemRow, type ItemState, type MarkRow, type OriginLike, type OriginLine, type Ref, type SaidRow, type SceneRow } from './model.js'
import { commandNow, lineNow, saidKind, spokenOrigin } from './words.js'
import { tr } from './tr.js'

export const when = (at: Instant) => `${at.slice(0, 10)} ${at.slice(11, 16)}Z`
/** The owner's name in text that agents and the command line read; pages say 我 (ui.ts ME). */
export const OWNER = tr`所有者`
export const who = (a: FactActor, owner = OWNER) => (a.kind === 'owner' ? owner : a.name)
/**
 * The actors of a scene by name, each name once: one agent can act in a scene both with a grant and
 * without one, or under two grants, which are distinct actors with the same name.
 */
export const actorNames = (actors: readonly FactActor[], owner = OWNER) => [...new Set(actors.map((a) => who(a, owner)))].join(tr`、`)

/** A scene id as text shows it: its first 8 characters; an ad hoc scene's id whole. */
export const shortScene = (id: SceneId) => (id.startsWith(ADHOC_SCENE) ? id : id.slice(0, 8))

/** What the views need of the rows: the items and the scenes they name, read for the view. `titles`: each enabled plugin's name and the title a page shows for it. */
export type Lookup = { items: ReadonlyMap<ItemId, ItemRow>; scenes: ReadonlyMap<SceneId, SceneRow>; titles?: ReadonlyMap<string, string> }

/** Who was in a scene, when it began, its task. */
function sceneParts(scene: SceneRow): string[] {
  const task = [...new Set(scene.said.filter((s) => s.flavor === 'doing').map((s) => s.text))]
  return [actorNames(scene.actors), when(scene.first), ...(task.length ? [tr`任务：${task.join(tr`；`)}`] : [])]
}

/** The heading find puts a scene's hits under. */
export const sceneLine = (scene: SceneRow) => [tr`场景 ${shortScene(scene.id)}`, ...sceneParts(scene)].join(' · ')

/** The answer to a scene id prefix that several scenes share: each with its whole id. */
export function ambiguousText(prefix: string, scenes: SceneRow[], more: boolean): string {
  return [more ? tr`至少有 ${scenes.length} 个场景的编号以 ${prefix} 开头，请输入更长的编号：` : tr`有 ${scenes.length} 个场景的编号以 ${prefix} 开头，请输入更长的编号：`, ...scenes.map((s) => `  ${[s.id, ...sceneParts(s)].join(' · ')}`)].join('\n')
}

/** What an origin seen and not said carries wherever it is shown: the app registered it, and it may be wrong. */
const OBSERVED = tr`自动登记`

/** An origin as its word and what qualifies it: who gave an imported item, and that the app only saw it. */
function originParts(origin: OriginLike, how: How): { word: string; notes: string[] } {
  const word = origin.kind === 'made' ? tr`生成` : origin.kind === 'adopted' ? tr`来源未知` : tr`导入`
  const notes = [...(origin.kind === 'brought' && origin.by === 'owner' ? [tr`所有者提供`] : []), ...(how === 'observed' ? [OBSERVED] : [])]
  return { word, notes }
}

const qualified = (notes: readonly string[]) => (notes.length === 0 ? '' : tr`（${notes.join(tr`，`)}）`)

/** An origin in words; one only seen (`how` 'observed') says so. */
export function originLabel(origin: OriginLike, how: How): string {
  const { word, notes } = originParts(origin, how)
  return `${word}${qualified(notes)}`
}

export type Version = Extract<HistoryRow, { kind: 'version' }>

/** How a version's content came, when it was a direct change: claimed, recorded for the owner, or only seen; null for a put. */
function claimText(ver: Version): string | null {
  if (!ver.claimed) return null
  if (ver.how === 'observed') return tr`外部修改（${OBSERVED}）`
  const said = ver.by === 'owner' ? tr`所有者直接修改，${who(ver.actor)} 代为记录` : tr`已确认外部修改`
  return ver.seen === null ? said : tr`${said}（之前为${OBSERVED}）`
}

/** A version as one short word: its fingerprint's first 8, or a dash when its content was never read. */
const shortPrint = (ver: Pick<Version, 'fingerprint'>) => ver.fingerprint?.slice(0, 8) ?? '—'

export const STATE_LABEL: Record<ItemState['kind'], string> = { consistent: tr`一致`, changed: tr`已修改`, moved: tr`已移动`, missing: tr`已缺失`, removed: tr`已删除`, absorbed: tr`已合并` }
export const MARK_LABEL: Record<'stale' | 'source-gone', string> = { stale: tr`可能已过期`, 'source-gone': tr`来源缺失` }

const pathOf = (lookup: Lookup, id: ItemId) => lookup.items.get(id)?.path ?? id

/** The scene's task when `at` came: its latest `doing` sentence up to then, else its first. */
export function taskAt(scene: SceneRow | undefined, at: Instant): string | null {
  const tasks = scene?.said.filter((s) => s.flavor === 'doing') ?? []
  return (tasks.filter((s) => s.at <= at).at(-1) ?? tasks[0])?.text ?? null
}

// ---- inspect: an item ----

export type BasisView = { item: ItemId; path: LibraryPath | ItemId; fingerprint: string | null; state: ItemState['kind']; mark: 'stale' | 'source-gone' | null }
export type SaidView = { flavor: SaidRow['flavor']; text: string; at: Instant; scene: SceneId; actor: FactActor; about: LibraryPath | ItemId | null }
/** The key of the content a copy keeps, from where it lies: held/<item>/<key>/<name>. */
export const copyKeyOf = (path: string) => path.split('/').at(-2) ?? ''

export type ItemView = {
  kind: 'item'
  item: ItemId
  path: LibraryPath
  origin: OriginLike
  entered: OriginLine // the current origin's
  earlier: OriginLine[] // the origins it replaced, oldest first
  doing: string | null
  basis: BasisView[]
  outside: string[]
  dependents: { item: ItemId; path: LibraryPath }[]
  said: SaidView[]
  state: ItemState
  fingerprint: Fingerprint | null // the content's on record; null while it was never read
  versions: Version[]
  held: string[] // where each copy lies, relative to the library root
  archived: boolean
  absorbedInto: LibraryPath | null // the bundle it is part of now
  unknownOrigin: boolean // adopted, and nobody said where it came from since
  bundle: boolean
  looked: LastLook | null // a bundle's: how deep the last look went
}

/**
 * How the last look saw directory items: `log`, the change log named places at any depth in them;
 * `level`, storage could not say what changed and their own level and first level were compared.
 */
export type LastLook = { how: 'log' | 'level'; at: Instant }

const LOOKED_TEXT: Record<LastLook['how'], string> = { log: tr`按变更日志，检查全部层级`, level: tr`仅检查第一层` }

export const SAID_LABEL: Record<SaidRow['flavor'], string> = { doing: tr`任务`, decided: tr`决策`, note: tr`备注` }

/** An origin a later one replaced, in one line: what it was, who said or saw it, when, in which scene. */
export const earlierText = (e: OriginLine, owner = OWNER) => tr`${originLabel(e.origin, e.how)} · ${who(e.actor, owner)} · ${when(e.at)} · 场景 ${shortScene(e.scene)}`

/** Whether a copy keeps this version's content. */
export const keeps = (held: readonly string[], ver: Version) => held.some((path) => copyKeyOf(path) === copyKey(ver.fingerprint, ver.token))

export function itemText(v: ItemView): string {
  const where = v.entered.where?.cwd ? tr` · 位置 ${shortDir(v.entered.where.cwd)}` : ''
  const lines = [tr`${originLabel(v.origin, v.entered.how)} · ${who(v.entered.actor)} · ${when(v.entered.at)}${where} · 场景 ${shortScene(v.entered.scene)}`]
  if (v.origin.kind === 'brought' && v.origin.source) lines.push(tr`原始来源：${v.origin.source}`)
  for (const e of v.earlier) lines.push(tr`之前：${earlierText(e)}`)
  if (v.doing) lines.push(tr`任务：${v.doing}`)
  if (v.basis.length > 0 || v.outside.length > 0) {
    lines.push(tr`依据：`)
    for (const b of v.basis) lines.push(`  ${b.path}  ${STATE_LABEL[b.state]}${b.mark ? ` ← ${MARK_LABEL[b.mark]}` : ''}`)
    for (const o of v.outside) lines.push(tr`  外部：${o}`)
  }
  if (v.dependents.length > 0) lines.push(tr`被引用：${v.dependents.map((d) => d.path).join(tr`、`)}`)
  for (const s of v.said) lines.push(tr`${SAID_LABEL[s.flavor]}：${s.text}${s.about !== null && s.about !== v.path ? tr`（关于 ${s.about}）` : ''}`)
  const state = v.state.kind === 'moved' ? tr`已移动到 ${v.state.to}` : v.absorbedInto !== null ? tr`已合并到 ${v.absorbedInto}，属于该条目` : STATE_LABEL[v.state.kind]
  const changed = v.versions.length > 1 ? tr`内容更新 ${v.versions.length - 1} 次，` : ''
  lines.push(tr`状态：${state}${v.archived ? tr` · 已归档` : ''} · ${changed}${v.held.length} 个历史副本 · 条目 ${v.item}`)
  if (v.looked !== null) lines.push(tr`上次检查：${when(v.looked.at)}，${LOOKED_TEXT[v.looked.how]}`)
  if (v.versions.length > 1 || v.versions.some((ver) => ver.note !== null)) {
    for (const ver of v.versions) {
      const claimed = claimText(ver)
      const how = [...(claimed === null ? [] : [claimed]), ...(keeps(v.held, ver) ? [tr`已被替换，见历史副本`] : [])].join(tr`，`)
      lines.push([`  ${shortPrint(ver)}`, when(ver.at), who(ver.actor), ...(how ? [how] : []), ...(ver.note === null ? [] : [tr`「${ver.note}」`])].join('  '))
    }
  }
  return lines.join('\n')
}

// ---- inspect: a scene ----

type SceneView = {
  kind: 'scene'
  id: SceneId
  first: Instant
  last: Instant
  actors: FactActor[]
  cwds: string[]
  conversation: Conversation | null
  said: SaidView[]
  items: { item: ItemId; path: LibraryPath; enteredHere: boolean; origin: OriginLike; how: How }[]
  touched: number
}

const saidView = (lookup: Lookup, scene: SceneId, s: SaidRow): SaidView => ({ flavor: s.flavor, text: s.text, at: s.at, scene, actor: s.actor, about: s.about === null ? null : pathOf(lookup, s.about) })

export function sceneView(lookup: Lookup, scene: SceneRow, conversation: Conversation | null): SceneView {
  return {
    kind: 'scene',
    id: scene.id,
    first: scene.first,
    last: scene.last,
    actors: scene.actors,
    cwds: scene.cwds,
    conversation,
    said: scene.said.map((s) => saidView(lookup, scene.id, s)),
    items: scene.items.flatMap((id) => {
      const item = lookup.items.get(id)
      return item ? [{ item: id, path: item.path, enteredHere: item.entered.scene === scene.id, origin: item.origin, how: item.entered.how }] : []
    }),
    touched: scene.touched,
  }
}

// ---- what the faces get: origins and sentences in the faces' words (words.ts) ----

const spokenLine = (l: OriginLine) => ({ ...l, origin: spokenOrigin(l.origin) })
const spokenSaid = (s: SaidView) => ({ ...s, flavor: saidKind(s.flavor) })

/** An item's view as a section's data gives it. */
export const spokenItem = (v: ItemView) => ({ ...v, origin: spokenOrigin(v.origin), entered: spokenLine(v.entered), earlier: v.earlier.map(spokenLine), said: v.said.map(spokenSaid) })

/** A scene's view as a section's data gives it. */
export const spokenScene = (v: SceneView) => ({ ...v, said: v.said.map(spokenSaid), items: v.items.map((i) => ({ ...i, origin: spokenOrigin(i.origin) })) })

export function sceneText(v: SceneView): string {
  const lines = [tr`场景 ${shortScene(v.id)}`, tr`${actorNames(v.actors)} · ${when(v.first)} 至 ${when(v.last)}${v.cwds.length ? tr` · 位置 ${v.cwds.map((d) => shortDir(d)).join(tr`、`)}` : ''}`]
  if (v.conversation) {
    lines.push(tr`对话：${v.conversation.path}（${whereConversation(v.conversation)}）`)
    if (v.conversation.status === 'here' && v.conversation.resume) lines.push(tr`继续对话：${v.conversation.resume}`)
  }
  for (const s of v.said) lines.push(tr`${SAID_LABEL[s.flavor]}：${s.text}${s.about !== null ? tr`（关于 ${s.about}）` : ''}`)
  if (v.items.length > 0) {
    lines.push(tr`条目：`, ...v.items.map((i) => `  ${i.path}  ${i.enteredHere ? tr`在此添加，${originLabel(i.origin, i.how)}` : tr`在此修改或移动过`}`))
    if (v.touched > v.items.length) lines.push(tr`  ……共 ${v.touched} 个，查看全部：show ledger.scene --scene ${v.id}`)
  }
  return lines.join('\n')
}

export function whereConversation(c: Conversation): string {
  return c.status === 'here' ? tr`在本机` : c.status === 'gone' ? tr`已缺失` : tr`在 ${c.machine}，非本机`
}

// ---- check: since last time ----

type SinceFact = { kind: Fact['kind']; at: Instant; actor: string; text: string }
type SinceView = { since: Instant | null; scenes: { scene: SceneId; actors: string[]; cwds: string[]; facts: SinceFact[] }[] }

/** The news since the actor was last here by scene, each fact as one line: check's section. */
export function sinceViewOf(lookup: Lookup, news: { since: Instant | null; facts: readonly Fact[] }): SinceView {
  const scenes = new Map<SceneId, SinceView['scenes'][number]>()
  for (const f of news.facts) {
    const entry = scenes.get(f.scene) ?? { scene: f.scene, actors: [], cwds: [], facts: [] }
    scenes.set(f.scene, entry)
    if (!entry.actors.includes(who(f.actor))) entry.actors.push(who(f.actor))
    if (f.where?.cwd && !entry.cwds.includes(f.where.cwd)) entry.cwds.push(f.where.cwd)
    entry.facts.push({ kind: f.kind, at: f.at, actor: who(f.actor), text: factLine(lookup, f) })
  }
  return { since: news.since, scenes: [...scenes.values()] }
}

const noteTail = (note: string | undefined) => (note ? tr`：${note}` : '')

/** The items a fact names, to read their rows before telling it. */
export const itemsOf = (f: Fact): ItemId[] => ('item' in f ? [f.item] : f.kind === 'said' && f.about !== null ? [f.about] : [])

/** An owner command as a line says it: the command as given, never what it printed. */
function commandText(f: Extract<Fact, { kind: 'owner.op' }>): string {
  const line = `pneuma-base ${f.line === undefined ? commandNow(f.command) : lineNow(f.line)}${f.refused === undefined ? '' : tr`（被拒绝：${f.refused}）`}`
  return f.request ? tr`批准 ${f.request.by.name} 的请求：${line}` : line
}

/** One fact as one line of text, paths as they are now where they moved since; an item entered says how it came by its act. */
export function factLine(lookup: Lookup, f: Fact): string {
  const now = (id: ItemId, then: LibraryPath) => {
    const path = pathOf(lookup, id)
    return path === then ? then : tr`${then}（现位于 ${path}）`
  }
  switch (f.kind) {
    case 'said':
      return tr`${SAID_LABEL[f.flavor]}：${f.text}${f.about !== null ? tr`（关于 ${pathOf(lookup, f.about)}）` : ''}`
    case 'item.enter': {
      // The act is the origin's word: 导入, 生成, or 登记 of an item whose origin nobody knew.
      const { word, notes } = originParts(f.origin.kind === 'made' ? { kind: 'made' } : f.origin, f.how)
      const act = f.origin.kind === 'adopted' ? tr`登记` : word
      const more = f.origin.kind === 'adopted' ? [word, ...notes] : notes
      return `${act} ${now(f.item, f.path)}${qualified(more)}${noteTail(f.note)}`
    }
    case 'items.enter':
      return tr`批量登记 ${f.items.length} 个未登记的文件：${originLabel(f.origin.kind === 'made' ? { kind: 'made' } : f.origin, f.how)}`
    case 'item.revise': {
      const path = pathOf(lookup, f.item)
      const what = !f.claimed
        ? tr`${path} 内容已更新`
        : f.how === 'observed'
          ? tr`检测到 ${path} 的外部修改（${OBSERVED}）`
          : f.by === 'owner'
            ? tr`记录 ${path} 为所有者直接修改`
            : tr`确认 ${path} 的外部修改`
      return `${what}${noteTail(f.note)}`
    }
    case 'item.move': {
      const seen = f.how === 'observed' ? tr`（检测到）` : ''
      if (f.archive === 'in') return tr`归档 ${f.from}${seen}`
      if (f.archive === 'out') return tr`取消归档 ${f.to}${seen}`
      return tr`移动 ${f.from} → ${f.to}${seen}`
    }
    case 'item.basis':
      return tr`补充 ${pathOf(lookup, f.item)} 的依据`
    case 'item.remove':
      return f.command === 'delete' ? tr`${pathOf(lookup, f.item)} 已删除` : tr`${pathOf(lookup, f.item)} 已随清空归档删除`
    case 'owner.op':
      return commandText(f)
    case 'request':
      return f.act === 'asked' ? tr`请求所有者执行 ${lineNow(f.line)}：${f.why ?? ''}` : tr`撤回请求 ${f.request}：${lineNow(f.line)}`
    case 'checked':
      return tr`已查看资料库变化`
    case 'opened':
      return tr`打开了 ${f.items.map((id) => pathOf(lookup, id)).join(tr`、`)}`
    case 'unowned.left':
      return tr`忽略 ${f.paths.length} 个未登记的文件，不再提示`
  }
}

export function sinceText(v: SinceView): string {
  const head = v.since === null ? tr`首次访问，以下为最近的记录：` : tr`${when(v.since)} 以来：`
  const scenes = v.scenes.flatMap((s) => [
    tr`场景 ${shortScene(s.scene)} · ${s.actors.join(tr`、`)}${s.cwds.length ? tr` · 位置 ${s.cwds.map((d) => shortDir(d)).join(tr`、`)}` : ''}`,
    ...s.facts.map((f) => `  ${f.text}`),
  ])
  return [head, ...scenes].join('\n')
}

// ---- check: how the library stands ----

/** What needs looking at, by kind: the key the pages and commands use, and the kind of mark it is kept as. */
export type StatusKind = 'stale' | 'gone' | 'upstream' | 'unowned' | 'closed' | 'changed' | 'missing' | 'moved'
export const STATUS_ORDER: readonly StatusKind[] = ['stale', 'gone', 'upstream', 'unowned', 'closed', 'changed', 'missing', 'moved']

/** One kind of what needs looking at: how many, at least when past what storage counts, and the first ones. */
export type StatusList = { kind: StatusKind; count: number; atLeast: boolean; rows: MarkRow[] }

/** How many entries a list in check names; past that it says how many there are and where they all are. */
export const LIST_LIMIT = TEXT_ROWS

/** The sources a line names: the first three, then how many more. */
const refsText = (refs: readonly Ref[] | undefined) => {
  const all = refs ?? []
  return `${all.slice(0, 3).map((r) => r.path).join(tr`、`)}${all.length > 3 ? tr` 等 ${all.length} 个` : ''}`
}

/** One row of a kind as check's line says it. */
function statusLine(kind: StatusKind, m: MarkRow): string {
  switch (kind) {
    case 'stale':
      return tr`  ${m.path} ← 依据 ${refsText(m.sources)} 已修改`
    case 'gone':
      return tr`  ${m.path} ← 依据 ${refsText(m.sources)} 已缺失`
    case 'upstream':
      return tr`  ${m.path} ← 上游 ${refsText(m.sources)} 已标记`
    case 'unowned':
      return `  ${m.path}${m.adopted ? tr`（已登记，来源未知）` : ''}`
    case 'closed':
      return `  ${m.path}/`
    case 'changed':
    case 'missing':
      return `  ${m.path}`
    case 'moved':
      return tr`  ${m.path} → ${m.to ?? ''}，已记录新路径`
  }
}

const TITLES: Record<StatusKind, string> = { stale: tr`可能已过期`, gone: tr`来源缺失`, upstream: tr`上游已标记`, unowned: tr`未登记`, closed: tr`未登记的目录`, changed: tr`外部修改`, missing: tr`已缺失`, moved: tr`已移动` }
const AFTER: Partial<Record<StatusKind, string>> = {
  unowned: tr`这些文件未经 put 添加。需要保留的，已知来源时用 put <库内路径> --imported 或 --generated 补充来源；不需要的归档。`,
  changed: tr`Agent 自己的修改，用 say revised <库内路径> 确认；所有者说明是自己修改的，加 --by owner。`,
}

/** The data a section of check carries for one row, by kind: the item, and the sources, the upstream or the new place it names. */
function rowData(kind: StatusKind, m: MarkRow) {
  const ref = { item: m.item as ItemId, path: m.path }
  switch (kind) {
    case 'stale':
    case 'gone':
      return { ...ref, sources: m.sources ?? [] }
    case 'upstream':
      return { ...ref, via: m.sources ?? [] }
    case 'unowned':
      return m.adopted ? { ...ref, registered: true } : { path: m.path, registered: false }
    case 'closed':
      return { path: m.path }
    case 'changed':
    case 'missing':
      return ref
    case 'moved':
      return { item: m.item as ItemId, from: m.path, to: m.to ?? m.path }
  }
}

/**
 * check's sections, empty ones left out. Each names at most `limit` items, then how many there are and
 * the page that lists them all; `data` carries the same first ones, the count, and that page's command
 * when it names fewer than all. `partial`: open directories with more entries than one look lists.
 */
export function statusSections(lists: readonly StatusList[], partial: readonly { dir: string; atLeast: number }[], limit = LIST_LIMIT): PluginSection[] {
  const more = partial.map((m) => tr`${m.dir === '' ? tr`资料库根目录的` : tr`${m.dir}/ 的`}条目过多，仅检查了前一部分，至少还有 ${m.atLeast} 个未检查。`)
  return lists
    .filter((l) => l.count > 0)
    .map((l) => {
      const shown = l.rows.slice(0, limit)
      const total = `${l.atLeast ? tr`至少 ` : ''}${l.count}`
      const all = `show ledger.status --kind ${l.kind}`
      const rest = l.count > shown.length ? [tr`  ……共 ${total} 个，查看全部：${all}`] : []
      const after = [...(l.kind === 'unowned' ? more : []), ...(AFTER[l.kind] ? [AFTER[l.kind] as string] : [])]
      const data = { count: l.count, shown: shown.map((m) => rowData(l.kind, m)), ...(rest.length > 0 ? { more: all } : {}) }
      return { title: TITLES[l.kind], body: [...shown.map((m) => statusLine(l.kind, m)), ...rest, ...after].join('\n'), data }
    })
}

export const statusTitle = (kind: StatusKind) => TITLES[kind]
