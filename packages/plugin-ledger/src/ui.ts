// What the ledger's pages in the management UI share: the view ids and their declarations, the links,
// who did something, the owner's operations and the states as cells. Each page is a file of its own
// (items-page.ts, status-page.ts, copies-page.ts, item-panel.ts, feeds.ts, stats-page.ts).
import {
  agentProduct,
  formOf,
  originalPath,
  withSuffix,
  type Action,
  type ActionInput,
  type ActorMark,
  type Block,
  type Cell,
  type Grant,
  type Instant,
  type LibraryPath,
  type Link,
  type Tag,
  type ViewDecl,
} from '@pneuma-base/kernel'
import { actorKey, type FactActor, type How, type SceneId } from './facts.js'
import { COPIES_RESTORE } from './copies.js'
import { archived, type ItemRow, type OriginLike, type SceneRow } from './model.js'
import { DEFAULT_PERIOD, PERIODS } from './stats.js'
import { MARK_LABEL, originLabel, shortScene, STATE_LABEL, when, type Lookup } from './views.js'
import { commandNow } from './words.js'
import { tr } from './tr.js'

export const HOME_VIEW = 'ledger.home'
export const ITEMS_VIEW = 'ledger.items'
export const SCENES_VIEW = 'ledger.scenes'
export const SCENE_VIEW = 'ledger.scene'
export const STATUS_VIEW = 'ledger.status'
export const ACTIVITY_VIEW = 'ledger.activity'
export const COPIES_VIEW = 'ledger.copies'
export const STATS_VIEW = 'ledger.stats'
export const DESK_VIEW = 'ledger.desk'

/** What the library page shows: the items not archived, the imported or the generated ones of them, or the archived ones. */
export const SHOWS: { value: string; label: string }[] = [
  { value: '', label: tr`全部` },
  { value: 'imported', label: tr`导入` },
  { value: 'generated', label: tr`生成` },
  { value: 'archived', label: tr`已归档` },
]

export const WHO_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: tr`全部` },
  { value: 'agent', label: 'Agent' },
  { value: 'owner', label: tr`我` },
]

// The library page takes `dir` from its folder tree and the status page `kind` from the home
// page's links; neither is a filter of the page's head, so neither is declared. `after` continues a
// long page where its last part ended.
export const LEDGER_VIEWS: readonly ViewDecl[] = [
  { id: ITEMS_VIEW, title: tr`资料库`, icon: 'layers', nav: true, filters: [{ name: 'show', label: tr`显示`, options: SHOWS, default: '' }] },
  {
    id: ACTIVITY_VIEW,
    title: tr`活动`,
    icon: 'activity',
    nav: true,
    filters: [
      { name: 'who', label: tr`执行者`, options: WHO_OPTIONS, default: '' },
      { name: 'agent', label: 'Agent', options: [{ value: '', label: tr`全部 Agent` }], default: '', as: 'menu' },
    ],
  },
  { id: STATS_VIEW, title: tr`统计`, icon: 'chart-column', nav: true, filters: [{ name: 'period', label: tr`时间`, options: [...PERIODS], default: DEFAULT_PERIOD }], with: ACTIVITY_VIEW },
  { id: SCENES_VIEW, title: tr`场景`, icon: 'history', nav: true, filters: [], with: ACTIVITY_VIEW },
  { id: STATUS_VIEW, title: tr`状态`, icon: 'gauge', nav: true, filters: [], with: ITEMS_VIEW },
  { id: COPIES_VIEW, title: tr`历史副本`, icon: 'box', nav: true, filters: [], with: ITEMS_VIEW },
  { id: SCENE_VIEW, title: tr`场景`, icon: 'history', nav: false, filters: [] },
  { id: HOME_VIEW, title: tr`最近动态`, icon: 'house', nav: false, filters: [], home: true },
  { id: DESK_VIEW, title: tr`最新条目和动态`, icon: 'layout-grid', nav: false, filters: [], desk: true },
]

export const itemLink = (path: string): Link => ({ view: 'item', params: { path }, target: 'panel' })
/** A folder on the kernel's files page, where any directory opens to its first level: registered as one item or not. */
export const folderLink = (dir: string): Link => ({ view: 'files', params: { dir }, target: 'main' })
/** A file shown in place of the library page at its folder: the page draws it itself (`preview`, ARCHITECTURE.md「链接」). */
export function previewLink(path: string): Link {
  const dir = path.slice(0, Math.max(0, path.lastIndexOf('/')))
  return { view: ITEMS_VIEW, params: { ...(dir === '' ? {} : { dir }), preview: path }, target: 'main' }
}
/** A section of a ledger page: its title and how many it holds, when that is known. */
export const counted = (title: string, count: number | null, blocks: Block[]): Extract<Block, { kind: 'section' }> => ({ kind: 'section', title, note: null, count, blocks, actions: [] })
export const sceneLink = (scene: SceneId): Link => ({ view: SCENE_VIEW, params: { scene }, target: 'panel' })
export const moment = (at: Instant): Cell => ({ text: when(at), muted: true, at })

// ---- who ----

/** The owner as the pages name it, which the owner reads; text an agent or the command line reads says 所有者 (views.ts OWNER). */
export const ME = tr`我`

/** An actor as blocks draw it: an agent with the name of the grant it used, the owner; the ledger's own observations by its name. */
export function actorMark(a: FactActor, grants: readonly Grant[]): ActorMark | string {
  if (a.kind === 'owner') return { kind: 'owner', id: actorKey(a), name: ME }
  if (a.kind === 'plugin') return a.name
  const grant = a.grant === null ? undefined : (grants.find((g) => g.id === a.grant)?.name ?? a.grant)
  return { kind: 'agent', id: actorKey(a), name: a.name, ...(grant === undefined ? {} : { grant }) }
}

/** A cell that says who: the actor's mark, and its name as the text, an agent of a known product by the product's name. */
export function actorCell(a: FactActor, grants: readonly Grant[]): Cell {
  const mark = actorMark(a, grants)
  if (typeof mark === 'string') return { text: mark, muted: true }
  return { text: (mark.kind === 'agent' ? agentProduct(mark.name)?.title : undefined) ?? mark.name, actor: mark }
}

/** By which grant an agent acted, as a feed's meta: the grant's name, or that it had none; nothing for the owner. */
export function grantCell(a: FactActor, grants: readonly Grant[]): Cell | null {
  if (a.kind !== 'agent') return null
  if (a.grant === null) return { text: tr`未带授权`, muted: true }
  return { text: tr`授权 ${grants.find((g) => g.id === a.grant)?.name ?? a.grant}`, muted: true, normal: true }
}

/** What a scene was doing: the task it said, else the owner operations done in it; null when neither. */
export function sceneTask(scene: SceneRow): string | null {
  const task = [...new Set(scene.said.filter((s) => s.flavor === 'doing').map((s) => s.text))]
  if (task.length > 0) return task.join(tr`；`)
  const commands = [...new Set(scene.ops.map((op) => commandNow(op.command)))]
  const prefix = scene.ops.every((op) => op.actor.kind === 'owner') ? tr`所有者操作` : tr`执行命令`
  return commands.length > 0 ? tr`${prefix}：${commands.join(tr`、`)}` : null
}

/** Only an agent's work has an original client to resume in. */
export function sceneSource(scene: SceneRow | undefined): Pick<Cell, 'sessionSource'> {
  return scene?.actors.some(a => a.kind === 'agent') ? { sessionSource: 'scene:' + scene.id } : {}
}

/** A scene as a link: what it was doing, else its short id; with how to open its conversation again while that is on this machine. */
export function sceneCell(lookup: Lookup, id: SceneId): Cell {
  const scene = lookup.scenes.get(id)
  const task = scene ? sceneTask(scene) : null
  return { text: task ?? tr`场景 ${shortScene(id)}`, link: sceneLink(id), ...sceneSource(scene) }
}

// ---- the owner's operations: each a call to one of the two faces ----

export const input = (name: string, label: string, opts: Partial<Omit<ActionInput, 'name' | 'label'>> = {}): ActionInput => ({
  name,
  label,
  placeholder: opts.placeholder ?? null,
  value: opts.value ?? null,
  options: opts.options ?? null,
  ...(opts.multiple ? { multiple: true } : {}),
  ...(opts.pick === undefined ? {} : { pick: opts.pick }),
})

/** Giving an item nobody registered its provenance: put register, imported or generated. Empty fields count as not given. */
export function provenanceActions(path: string): Action[] {
  return [
    {
      label: tr`标记为导入`,
      tone: 'default',
      confirm: null,
      inputs: [
        input('source', tr`原始来源`, { placeholder: tr`URL、书名或其他来源；未知可留空` }),
        input('by', tr`导入者`, { value: 'owner', options: [{ value: 'owner', label: ME }, { value: '', label: tr`未知` }] }),
      ],
      call: { face: 'agent', verb: 'put', request: { kind: 'register', path, origin: { kind: 'imported', source: '{source}', by: '{by}' } } },
    },
    {
      label: tr`标记为生成`,
      tone: 'default',
      confirm: null,
      inputs: [
        input('from', tr`依据的条目`, { multiple: true, pick: 'item' }),
        input('outside', tr`外部依据`, { placeholder: tr`每行一条，例如：对话中确认的需求`, multiple: true }),
      ],
      call: { face: 'agent', verb: 'put', request: { kind: 'register', path, origin: { kind: 'generated', from: ['{from}'], outside: ['{outside}'] } } },
    },
  ]
}

/** Accepting a direct change as the new version: say revised. */
export const acceptAction = (path: string): Action => ({
  label: tr`确认修改`,
  tone: 'default',
  icon: 'check',
  confirm: null,
  inputs: [],
  call: { face: 'agent', verb: 'say', request: { kind: 'revised', about: path, text: null, args: {} } },
})

/** Taking a copy back to a new path: ledger copies restore. The suggested path is the item's with the old version's key in its name. */
export function restoreAction(item: string, path: LibraryPath, isArchived: boolean, key: string): Action {
  const base = isArchived ? (originalPath(path) ?? path) : path
  const form = formOf(COPIES_RESTORE, { fixed: { item, fingerprint: key }, values: { to: withSuffix(base, key.slice(0, 8)) } })
  return { label: tr`恢复到新路径`, tone: 'default', confirm: null, as: 'icon', icon: 'archive-restore', ...form }
}

// ---- states, quiet when normal ----

export type StateKind = keyof typeof STATE_LABEL
export const STATE_TONE: Record<StateKind, Tag['tone']> = { consistent: 'neutral', changed: 'warn', moved: 'info', missing: 'bad', removed: 'neutral', absorbed: 'neutral' }
export const MARK_TONE: Record<keyof typeof MARK_LABEL, Tag['tone']> = { stale: 'warn', 'source-gone': 'bad' }

// Where an item came from is a kind, not a state: grey words, except that nobody knowing is worth a look.
export const originCell = (origin: OriginLike, how: How): Cell =>
  origin.kind === 'adopted' ? { text: '', tag: { text: originLabel(origin, how), tone: 'warn' } } : { text: originLabel(origin, how), muted: true }

/** The path as people know it: an archived item by the path it came from. */
export const shownPath = (item: Pick<ItemRow, 'path'>) => (archived(item) ? (originalPath(item.path) ?? item.path) : item.path)
export const pathCell = (item: Pick<ItemRow, 'path' | 'bundle'>): Cell => ({
  text: shownPath(item),
  mono: true,
  icon: item.bundle ? 'package' : 'file',
  ...(archived(item) ? { tag: { text: tr`已归档`, tone: 'neutral' as const } } : {}),
})
