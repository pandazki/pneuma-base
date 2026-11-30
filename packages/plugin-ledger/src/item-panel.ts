// The ledger's section of the kernel's item panel: who brought an item in and how, its state, its
// basis, what happened to it, what was generated from it and its copies, each long list a page at a
// time; and the section of a file nobody registered or one inside a bundle.
import { OWNER_ACTOR, pageOfList, pagingOf, shortDir, type Action, type Block, type Cell, type Grant, type ItemSection, type LibraryPath, type Paging, type Tag } from '@pneuma-base/kernel'
import { COPIES_ABOUT } from './copies-page.js'
import type { FactActor } from './facts.js'
import { acceptAction, actorCell, actorMark, counted, input, itemLink, MARK_TONE, ME, moment, originCell, provenanceActions, restoreAction, sceneCell, STATE_TONE, type StateKind } from './ui.js'
import { copyKeyOf, earlierText, keeps, LIST_LIMIT, MARK_LABEL, SAID_LABEL, STATE_LABEL, when, who, type ItemView, type Lookup } from './views.js'
import { tr } from './tr.js'

/** By which grant an actor acted, in words, under the label 授权: its name, area and access; the owner needs none. */
function grantText(a: FactActor, grants: readonly Grant[]): string {
  if (a.kind !== 'agent') return a.kind === 'owner' ? tr`无需授权` : tr`${a.name} 自动检测`
  if (a.grant === null) return tr`未带授权：资料库未创建授权时，任何执行者均可访问整个资料库`
  const g = grants.find((x) => x.id === a.grant)
  if (g === undefined) return tr`${a.grant}（已撤销）`
  return `${g.name} · ${g.area === null ? tr`整个资料库` : g.area} · ${g.readOnly ? tr`只读` : tr`读写`}`
}

/** Saying something about an item in one sentence: a note, written where its history is; a decision, from the menu. */
const sayAction = (path: string, kind: 'decision' | 'note', label: string, placeholder: string): Action => ({
  label,
  tone: 'default',
  confirm: null,
  inputs: [input('text', tr`说明`, { placeholder })],
  call: { face: 'agent', verb: 'say', request: { kind, about: path, text: '{text}', args: {} } },
  as: kind === 'note' ? 'inline' : 'menu',
  icon: kind === 'note' ? 'message-square-plus' : 'scale',
})

/** Adding to what an item was generated from, an icon button: say basis, with paths in the library and sentences about what is outside. */
const basisAction = (path: string): Action => ({
  label: tr`补充依据`,
  tone: 'default',
  as: 'icon',
  icon: 'link-2',
  confirm: null,
  inputs: [
    input('from', tr`依据的条目`, { multiple: true, pick: 'item' }),
    input('outside', tr`外部依据`, { placeholder: tr`每行一条，例如：对话中确认的需求`, multiple: true }),
  ],
  call: { face: 'agent', verb: 'say', request: { kind: 'basis', about: path, text: null, args: { from: ['{from}'], 'from-external': ['{outside}'] } } },
})

/** A basis row's state: grey words when it is as it was, else its mark or state as a tag. */
const basisState = (state: StateKind, mark: keyof typeof MARK_LABEL | null): Tag | null =>
  mark ? { text: MARK_LABEL[mark], tone: MARK_TONE[mark] } : state === 'consistent' ? null : { text: STATE_LABEL[state], tone: STATE_TONE[state] }

/** A direct change as words: claimed, recorded for the owner, or only seen. */
const claimWords = (ver: ItemView['versions'][number]) => (ver.how === 'observed' ? tr`外部修改（自动登记）` : ver.by === 'owner' ? tr`所有者直接修改` : tr`已确认外部修改`)

/** An item's state as words: as recorded, changed outside the library, moved, gone, removed, or part of a bundle now. */
function stateWords(v: ItemView): Cell {
  const { state } = v
  switch (state.kind) {
    case 'consistent':
      return { text: tr`一致`, muted: true }
    case 'changed':
      return { text: state.now === null ? tr`仅比较了状态，内容未读取` : tr`内容与记录不一致`, tag: { text: tr`外部修改`, tone: 'warn' } }
    case 'moved':
      return { text: state.to, mono: true, link: itemLink(state.to), tag: { text: tr`已移动到`, tone: 'info' } }
    case 'missing':
      return { text: '', tag: { text: tr`已缺失`, tone: 'bad' } }
    case 'removed':
      return { text: '', tag: { text: tr`已删除`, tone: 'neutral' } }
    case 'absorbed':
      return { text: v.absorbedInto ?? '', mono: true, icon: 'package', ...(v.absorbedInto === null ? {} : { link: itemLink(v.absorbedInto) }), tag: { text: tr`已合并到`, tone: 'neutral' } }
  }
}

/** Reading an item's content now: the named whole pass over this one item. */
const readAction = (path: LibraryPath): Action => ({ label: tr`读取内容`, tone: 'default', confirm: null, inputs: [], call: { face: 'agent', verb: 'check', request: { since: null, includeArchived: false, deep: { dir: path } } } })

/** Where the panel's lists stand and how many rows a page of each holds. */
type PanelPage = { params: Record<string, string>; size: number }

/** One page of one of the panel's lists, under its own name, and the way to the pages around it. */
function panelPage<T>(all: readonly T[], panel: PanelPage, path: LibraryPath, name: string): { rows: T[]; page: Paging } {
  const { rows, next } = pageOfList(all, panel.params, panel.size, name)
  return { rows, page: pagingOf({ view: 'item', params: { ...panel.params, path }, rows: panel.size, shown: rows.length, next, total: all.length, target: 'panel', name }) }
}

/**
 * The ledger's part of the item panel, in the panel's order: who imported or generated it, when, in which
 * scene, said as one line; its state only when it departs from the record; how it came, from where or
 * from what, each source with its state; what happened to it, each change and what was said, with the
 * line where one more note is written; what was generated from it; its copies; and, folded, the record
 * behind the line: whether its content was read, where the agent worked, by which grant. Each long list
 * a page at a time. Its other actions go to the panel's head.
 */
export function itemSection(v: ItemView, lookup: Lookup, grants: readonly Grant[], panel: PanelPage = { params: {}, size: LIST_LIMIT }): ItemSection {
  const { entered } = v
  const live = !v.archived && v.state.kind !== 'removed' && v.state.kind !== 'missing' && v.state.kind !== 'absorbed'
  // Reading is worth it where a fingerprint decides something: items rest on one never read, or only its state says an item read before changed.
  const worthReading = live && ((v.state.kind === 'consistent' && v.fingerprint === null && v.dependents.length > 0) || (v.state.kind === 'changed' && v.state.now === null && v.fingerprint !== null))
  const enteredScene = sceneCell(lookup, entered.scene)
  if (v.origin.kind === 'made' && entered.actor.kind === 'agent') enteredScene.sessionSource = 'revision:' + JSON.stringify([v.path, entered.at])
  else delete enteredScene.sessionSource
  const blocks: Block[] = [
    { kind: 'fields', line: true, fields: [{ label: tr`执行者`, value: actorCell(entered.actor, grants) }, { label: tr`来源`, value: originCell(v.origin, v.entered.how) }, { label: tr`时间`, value: moment(entered.at) }] },
    { kind: 'fields', line: true, fields: [{ label: tr`场景`, value: { ...enteredScene, icon: 'history', ...(v.doing ? { text: v.doing } : {}) } }] },
  ]
  if (v.state.kind !== 'consistent') blocks.push({ kind: 'fields', fields: [{ label: tr`状态`, value: stateWords(v) }] })

  // How it came: imported from where, or generated from what, each source with its state now; nothing to say when generated from nothing named.
  const came: Block[] = []
  const said = [
    ...(v.origin.kind === 'brought' && v.origin.source ? [{ label: tr`原始来源`, value: { text: v.origin.source, ...(/^https?:\/\//.test(v.origin.source) ? { href: v.origin.source } : {}) } }] : []),
    ...v.earlier.map((e) => ({ label: tr`之前`, value: { text: earlierText(e, ME), muted: true } })),
  ]
  if (said.length > 0) came.push({ kind: 'fields', fields: said })
  const basis = [
    ...v.basis.map((b) => {
      const tag = basisState(b.state, b.mark)
      return { cell: { text: b.path, mono: true, link: itemLink(b.path), ...(tag ? { tag } : {}) }, note: null, actions: [] }
    }),
    ...v.outside.map((text) => ({ cell: { text }, note: tr`外部`, actions: [] })),
  ]
  if (basis.length > 0) {
    const { rows, page } = panelPage(basis, panel, v.path, 'basis.')
    came.push({ kind: 'list', items: rows, page })
  }
  if (came.length > 0) blocks.push(counted(basis.length > 0 ? tr`依据` : tr`来源`, basis.length > 0 ? basis.length : null, came))

  // What happened to it: each content change with the sentence it came with, and what was said about it, newest first.
  const changes = v.versions.map((ver, i) => ({
    at: ver.at,
    title: { text: i === 0 ? tr`添加` : ver.claimed ? claimWords(ver) : tr`内容已更新`, ...(ver.actor.kind === 'agent' && ver.by !== 'owner' && ver.how !== 'observed' && (i > 0 || v.origin.kind === 'made') ? { sessionSource: 'revision:' + JSON.stringify([v.path, ver.at]) } : {}) },
    actor: ver.by === 'owner' ? ({ kind: 'owner', id: OWNER_ACTOR.id, name: ME } as const) : actorMark(ver.actor, grants),
    lines: [
      ...(ver.note === null ? [] : [ver.note]),
      ...(ver.by === 'owner' ? [tr`${who(ver.actor, ME)} 代为记录`] : []),
      ...(ver.seen === null ? [] : [tr`之前为自动登记：${who(ver.seen.actor, ME)} · ${when(ver.seen.at)}`]),
    ],
    tag: i === v.versions.length - 1 && i > 0 ? { text: tr`当前`, tone: 'neutral' as const } : ver.held ? { text: tr`旧内容已存入历史副本`, tone: 'neutral' as const } : null,
  }))
  // A decision says so in its tag; a note is the sentence itself.
  const sayings = v.said.map((s) => ({
    at: s.at,
    title: { text: s.text },
    actor: actorMark(s.actor, grants),
    lines: [...(s.flavor === 'doing' ? [SAID_LABEL.doing] : []), ...(s.about !== null && s.about !== v.path ? [tr`关于 ${s.about}`] : [])],
    tag: s.flavor === 'decided' ? { text: SAID_LABEL.decided, tone: 'neutral' as const } : null,
  }))
  const happened = [...changes, ...sayings].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  const history = panelPage(happened, panel, v.path, 'history.')
  const note = sayAction(v.path, 'note', tr`添加备注`, tr`留给 Agent 的说明`)
  blocks.push({ ...counted(tr`历史记录`, happened.length, [{ kind: 'timeline', entries: history.rows, page: history.page }]), actions: v.archived ? [] : [note] })

  if (v.dependents.length > 0) {
    const { rows, page } = panelPage(v.dependents, panel, v.path, 'dependents.')
    const items = rows.map((d) => ({ cell: { text: d.path, mono: true, link: itemLink(d.path) }, note: null, actions: [] }))
    blocks.push(counted(tr`被引用`, v.dependents.length, [{ kind: 'list', items, page }]))
  }

  if (v.held.length > 0) {
    const { rows, page } = panelPage(v.held, panel, v.path, 'held.')
    const items = rows.map((path) => {
      const key = copyKeyOf(path)
      // Whose content it was, as the changes above show it; where it lies is the plugin's business.
      const ver = v.versions.find((x) => keeps([path], x))
      const note = !ver ? null : ver.by === 'owner' ? tr`所有者直接修改的内容，${who(ver.actor, ME)} 代为记录` : tr`${who(ver.actor, ME)} 添加的内容`
      return { cell: { text: tr`历史副本 ${key.slice(0, 8)}`, mono: true }, note, actions: [restoreAction(v.item, v.path, v.archived, key)] }
    })
    blocks.push({ ...counted(tr`历史副本`, v.held.length, [{ kind: 'list', items, page }]), about: COPIES_ABOUT })
  }

  // The record behind the line above, folded: whether the content was read, where the agent worked, by which grant.
  const record: Block = {
    kind: 'fields',
    fields: [
      ...(live ? [{ label: tr`内容`, value: v.fingerprint === null ? { text: tr`未读取`, muted: true } : { text: tr`已读取 · ${v.fingerprint.slice(0, 12)}`, mono: true, muted: true } }] : []),
      ...(entered.where?.cwd ? [{ label: tr`位置`, value: { text: shortDir(entered.where.cwd, 36), mono: true, muted: true } }] : []),
      { label: tr`授权`, value: { text: grantText(entered.actor, grants), muted: true } },
      { label: tr`场景编号`, value: { text: entered.scene, mono: true, muted: true } },
    ],
  }
  blocks.push({ kind: 'section', title: tr`记录`, note: null, count: null, blocks: [record], actions: [], collapse: 'closed' })

  // An archived item is changed and added to only once taken back. What its state asks for comes first, as the panel's one main action.
  const actions: Action[] = v.archived
    ? []
    : [
        ...(v.state.kind === 'changed' ? [{ ...acceptAction(v.path), as: 'primary' as const }] : []),
        ...(v.unknownOrigin ? provenanceActions(v.path).map((a, i) => (i === 0 && v.state.kind !== 'changed' ? { ...a, as: 'primary' as const } : a)) : []),
        ...(worthReading ? [readAction(v.path)] : []),
        basisAction(v.path),
        sayAction(v.path, 'decision', tr`添加决策`, tr`例如：使用 Paddle，因为它代为处理欧洲的税务`),
      ]
  return { title: tr`溯源`, blocks, actions }
}

/** A file nobody registered, with the ways to give it its provenance in the panel's bottom row. */
export function unownedSection(path: LibraryPath): ItemSection {
  const [first, ...rest] = provenanceActions(path)
  return { title: tr`溯源`, blocks: [{ kind: 'text', tone: 'warn', text: tr`文件未登记，来源未知。已知来源时可补充。` }], actions: first === undefined ? rest : [{ ...first, as: 'primary' }, ...rest] }
}

/** A file inside a bundle that the ledger knows nothing of on its own: its provenance is the bundle's, which the line links to. */
export function partOfSection(bundle: LibraryPath): ItemSection {
  return {
    title: tr`溯源`,
    blocks: [{ kind: 'fields', line: true, fields: [{ label: tr`来源记录于`, value: { text: tr`来源记录于 ${bundle}`, icon: 'package' as const, link: itemLink(bundle) } }] }],
  }
}
