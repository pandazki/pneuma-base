// The status page: what needs looking at, one section for each kind with its first rows, or one kind
// a page at a time, each row with the actions that settle it; and the counts the home page shows (feeds.ts).
import { pagingOf, probeWords, type Action, type Block, type Probe, type ViewAnswer } from '@pneuma-base/kernel'
import type { MarkRow } from './model.js'
import { acceptAction, itemLink, provenanceActions, STATUS_VIEW } from './ui.js'
import { closedActions } from './unowned.js'
import { LIST_LIMIT, STATUS_ORDER, statusTitle, type StatusKind, type StatusList } from './views.js'
import { tr } from './tr.js'

type Entry = Extract<Block, { kind: 'list' }>['items'][number]

/** What each kind of what needs looking at means. */
const STATUS_NOTES: Record<StatusKind, string> = {
  stale: tr`依据的条目已修改，可能需要重新生成，可交由 Agent 检查。`,
  gone: tr`依据的条目已缺失。`,
  upstream: tr`上游依据可能已过期或已缺失。`,
  unowned: tr`来源未知的文件。已知来源时可补充。`,
  closed: '',
  changed: tr`文件被绕过资料库直接修改，内容与记录不一致。可确认此修改。`,
  missing: tr`记录中存在，存储中不存在：可能已被删除，或已移动到无法识别的位置。`,
  moved: tr`条目已移动到新位置，Agent 下次检查时记录新位置。`,
}

/** One row of a kind, opening the item's panel, with the actions that settle it; a closed directory with what a look into it found. */
function statusEntry(kind: StatusKind, m: MarkRow, looks: ReadonlyMap<string, Probe | null>): Entry {
  const names = (refs: readonly { path: string }[] | undefined) => (refs ?? []).map((r) => r.path).join(tr`、`)
  // The path opens the item panel; a note only where it says more than the section's title.
  const entry = (path: string, note: string | null, open: string, actions: Action[] = []): Entry => ({ cell: { text: path, mono: true, link: itemLink(open) }, note, actions })
  switch (kind) {
    case 'stale':
      return entry(m.path, tr`依据 ${names(m.sources)} 已修改`, m.path)
    case 'gone':
      return entry(m.path, tr`依据 ${names(m.sources)} 已缺失`, m.path)
    case 'upstream':
      return entry(m.path, tr`上游 ${names(m.sources)} 已标记`, m.path)
    case 'unowned':
      return entry(m.path, m.adopted ? tr`已登记，来源未知` : null, m.path, provenanceActions(m.path))
    case 'closed': {
      const look = looks.get(m.path) ?? null
      return entry(`${m.path}/`, look === null ? null : probeWords(look), m.path, closedActions(m.path, look))
    }
    case 'changed':
      return entry(m.path, null, m.path, [acceptAction(m.path)])
    case 'missing':
      return entry(m.path, null, m.path)
    case 'moved':
      return entry(m.path, tr`已移动到 ${m.to ?? ''}`, m.to ?? m.path)
  }
}

/** How many of each kind need looking at, empty kinds left out. */
export const statusCounts = (lists: readonly StatusList[]) =>
  lists.filter((l) => l.count > 0).map((l) => ({ kind: l.kind, title: statusTitle(l.kind), note: STATUS_NOTES[l.kind], count: l.count, atLeast: l.atLeast }))

/** What needs looking at, one section for each kind with its first rows and how many, or one kind a page at a time; each row opens the item's panel. */
export function statusAnswer(
  lists: readonly (StatusList & { after: string | null })[],
  only: StatusKind | null,
  params: Record<string, string> = {},
  size = LIST_LIMIT,
  looks: ReadonlyMap<string, Probe | null> = new Map(),
  deep: number | null = null,
): ViewAnswer {
  const shown = lists.filter((l) => l.count > 0 && (only === null || l.kind === only))
  const title = only ? tr`状态 · ${statusTitle(only)}` : tr`状态`
  // Reading every registered item's content tells a real change from a touch: a named whole pass, which says first how much it reads.
  const read: Block[] = deep === null || deep === 0 ? [] : [{ kind: 'actions', head: true, actions: [deepAction(deep)] }]
  if (shown.length === 0) {
    const hint = tr`可能已过期、未登记、外部修改的条目列在此处，每项附带对应的操作。`
    return { title, subtitle: null, blocks: [...read, { kind: 'empty', title: tr`暂无待处理事项`, hint }] }
  }
  const total = shown.reduce((n, l) => n + l.count, 0)
  const blocks: Block[] = shown.map((l) => {
    const items = l.rows.map((m) => statusEntry(l.kind, m, looks))
    // One kind alone pages through all of it; on the page of every kind each shows its first rows and the way to all of it.
    const list: Block =
      only === null
        ? { kind: 'list', items }
        : { kind: 'list', items, page: pagingOf({ view: STATUS_VIEW, params: { ...params, kind: l.kind }, rows: size, shown: items.length, next: l.after, total: l.count, atLeast: l.atLeast }) }
    const all: Block[] = only === null && l.after !== null ? [{ kind: 'list', items: [{ cell: { text: tr`查看全部 ${l.atLeast ? tr`至少 ` : ''}${l.count} 个`, icon: 'list', link: { view: STATUS_VIEW, params: { kind: l.kind }, target: 'main' } }, note: null, actions: [] }] }] : []
    return { kind: 'section', title: statusTitle(l.kind), note: null, ...(STATUS_NOTES[l.kind] === '' ? {} : { about: STATUS_NOTES[l.kind] }), count: l.count, blocks: [list, ...all], actions: [] }
  })
  // Each section counts its own; the head says the sum only when there is more than one.
  return { title, subtitle: shown.length > 1 ? tr`${shown.some((l) => l.atLeast) ? tr`至少 ` : ''}${total} 个待处理` : null, blocks: [...read, ...blocks] }
}

/** The named whole pass over the library: `check --deep`, reading the content of each of `scope` registered items. */
const deepAction = (scope: number): Action => ({
  label: tr`深度检查`,
  tone: 'default',
  as: 'icon',
  icon: 'scan-search',
  confirm: tr`将读取整个资料库的内容：${scope} 个已登记条目。`,
  inputs: [],
  call: { face: 'agent', verb: 'check', request: { since: null, includeArchived: false, deep: { dir: null } } },
})

export const isStatusKind = (k: string | undefined): k is StatusKind => STATUS_ORDER.includes(k as StatusKind)
