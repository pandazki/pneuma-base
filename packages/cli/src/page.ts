// A page of the management UI as the command line prints it: the same typed blocks in words, so an
// agent reading it knows what the person sees, and every button written as the whole command line
// that does the same thing. ARCHITECTURE.md「`show` 的文字」.
import { commandLine, quote, usageOf, type Action, type ActorMark, type Block, type Call, type Cell, type Crumb, type FeedGroup, type FeedRow, type FlagParam, type Link, type OwnerCommandInfo, type Paging, type PositionalParam, type Tag, type TreeNode, type ViewDecl, type ViewList, type ViewRequest, type ViewResult } from '@pneuma-base/kernel'
import { tr } from './tr.js'

type Shown = Extract<ViewResult, { outcome: 'shown' }>
/** Who reads a page: the owner commands of the library, and how the caller named it, by a grant or by its folder. */
export type Reader = { commands: readonly OwnerCommandInfo[]; grant: string | null; root: string }
type OwnerCall = Extract<Call, { face: 'owner' }>
type AgentCall = Extract<Call, { face: 'agent' }>

/** A moment as the rest of the command line prints it, in UTC to the minute; a text that is no moment stays as it is. */
export function minute(at: string): string {
  const t = Date.parse(at)
  if (Number.isNaN(t)) return at
  const iso = new Date(t).toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}Z`
}

// Characters a terminal draws two columns wide: CJK, kana, hangul and the full-width forms.
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{20000}-\u{3fffd}]/u
const width = (s: string) => [...s].reduce((n, ch) => n + (WIDE.test(ch) ? 2 : 1), 0)
const pad = (s: string, to: number) => s + ' '.repeat(Math.max(0, to - width(s)))

/** Columns aligned by what a terminal draws; the last one is not padded. */
function aligned(rows: string[][], indent: string): string[] {
  const widths = rows.reduce<number[]>((w, row) => row.map((c, i) => Math.max(w[i] ?? 0, width(c))), [])
  return rows.map((row) => `${indent}${row.map((c, i) => (i === row.length - 1 ? c : pad(c, widths[i] as number))).join('  ')}`.trimEnd())
}

// ---- the command an action or a link is ----

const PLACEHOLDER = /\{([^{}]+)\}/g
const exactly = (v: string) => /^\{([^{}]+)\}$/.exec(v)?.[1] ?? null

/** A value of a call: a literal quoted; an input the person fills in, as `<its label>`. */
function valueOf(v: string, action: Action): string {
  if (!/\{[^{}]+\}/.test(v)) return quote(v)
  return v.replace(PLACEHOLDER, (_, name: string) => `<${action.inputs.find((i) => i.name === name)?.label ?? name}>`)
}

/** An optional flag whose value is an input: shown as the usage line shows a flag that may be left out. */
function optionalFlag(name: string, v: string, action: Action): string[] {
  return exactly(v) === null ? [`--${name}`, valueOf(v, action)] : [`[--${name} ${valueOf(v, action)}]`]
}

/** A flag that takes a list: none, the values written, or an input of a value per line, which may be left empty. */
function listFlag(name: string, values: readonly string[], action: Action): string[] {
  if (values.length === 0) return []
  const input = values.length === 1 ? exactly(values[0] as string) : null
  if (input === null) return [`--${name}`, ...values.map((v) => valueOf(v, action))]
  const many = action.inputs.find((i) => i.name === input)?.multiple === true ? '…' : ''
  return [`[--${name} ${valueOf(values[0] as string, action)}${many}]`]
}

function ownerWords(call: OwnerCall, info: OwnerCommandInfo | undefined, action: Action): string[] {
  const positional = info?.params.positional ?? []
  const flags = info?.params.flags ?? []
  const words = [call.command]
  call.args.positional.forEach((v, i) => {
    const p: PositionalParam | undefined = positional[Math.min(i, positional.length - 1)]
    words.push(exactly(v) !== null && p !== undefined ? usageOf({ positional: [p] }) : valueOf(v, action))
  })
  for (const [name, raw] of Object.entries(call.args.flags)) {
    const f: FlagParam | undefined = flags.find((x) => x.name === name)
    if (raw === true) words.push(`--${name}`)
    else if (raw.length === 1 && exactly(raw[0] as string) !== null && f !== undefined) words.push(usageOf({ flags: [f] }))
    else if (f?.kind === 'boolean') words.push(...(raw[0] === 'yes' ? [`--${name}`] : []))
    else words.push(`--${name}`, ...raw.map((v) => valueOf(v, action)))
  }
  return call.stdin === undefined ? words : [...words, tr`（标准输入：${valueOf(call.stdin, action)}）`]
}

function agentWords({ verb, request }: AgentCall, action: Action): string[] {
  const v = (s: string) => valueOf(s, action)
  switch (verb) {
    case 'put': {
      if (request.kind === 'move') return ['put', v(request.from), '--to', v(request.to)]
      const what = request.kind === 'register' ? [v(request.path)] : request.from.kind === 'stdin' ? ['-', '--to', v(request.to)] : [v(request.from.path), '--to', v(request.to)]
      const o = request.origin
      const origin =
        o.kind === 'imported'
          ? ['--imported', ...(o.source === null ? [] : optionalFlag('source', o.source, action)), ...(o.by === null ? [] : optionalFlag('by', o.by, action))]
          : ['--generated', ...listFlag('from', o.from, action), ...listFlag('from-external', o.outside, action)]
      const note = request.note === undefined || request.note === null ? [] : optionalFlag('note', request.note, action)
      return ['put', ...what, ...origin, ...note]
    }
    case 'find':
      return ['find', ...(request.text === null ? [] : [v(request.text)]), ...(request.includeArchived ? ['--include-archived'] : []), ...Object.entries(request.filters).flatMap(([k, x]) => [`--${k}`, v(x)])]
    case 'inspect':
      return ['inspect', v(request.target)]
    case 'say':
      return [
        'say',
        v(request.kind),
        ...(request.about === null ? [] : [v(request.about)]),
        ...(request.text === null ? [] : [v(request.text)]),
        ...Object.entries(request.args).flatMap(([k, xs]) => (xs.length === 0 ? [`--${k}`] : listFlag(k, xs, action))),
      ]
    case 'check':
      return ['check', ...(request.deep ? ['--deep', ...(request.deep.dir === null ? [] : [v(request.deep.dir)])] : []), ...(request.since === null ? [] : ['--since', v(request.since)]), ...(request.includeArchived ? ['--include-archived'] : [])]
    case 'archive':
      return [request.kind, v(request.path)]
    case 'ask':
      return request.kind === 'withdraw' ? ['ask', '--withdraw', v(request.id)] : ['ask', v(request.why), commandLine(request.command, request.args)]
  }
}

/** The command line, without `pneuma-base`, that does what the action's button does. */
export function commandOf(action: Action, commands: readonly OwnerCommandInfo[]): string {
  const { call } = action
  return (call.face === 'owner' ? ownerWords(call, commands.find((c) => c.name === call.command), action) : agentWords(call, action)).join(' ')
}

/** Whether an agent's session is refused the action: a destructive or owner-only command. */
function ownersOnly(action: Action, commands: readonly OwnerCommandInfo[]): boolean {
  const { call } = action
  if (call.face === 'agent') return false
  const info = commands.find((c) => c.name === call.command)
  return info === undefined || info.destructive || info.ownerOnly
}

/**
 * One action as a line: the command a person pastes, then the button's label, whether only the owner may, and what it
 * asks first. The command names the library as the reader did, by its grant or its folder; one only the owner may run
 * by the folder, as the owner runs it.
 */
function actionLine(action: Action, reader: Reader, indent: string): string {
  const owners = ownersOnly(action, reader.commands)
  const label = owners ? tr`${action.label}（仅所有者）` : action.label
  const asks = action.confirm === null ? '' : tr`；需确认：${action.confirm}`
  const command = commandOf(action, reader.commands)
  const line = reader.grant !== null && !owners ? `pneuma-base @${reader.grant} ${command}` : `pneuma-base ${command} --library ${quote(reader.root)}`
  return `${indent}$ ${line}  # ${label}${asks}`
}

/** The command that opens what a link opens. */
export function linkCommand(link: Link): string {
  return ['show', link.view, ...Object.entries(link.params).flatMap(([k, v]) => [`--${k}`, quote(v)])].join(' ')
}

const sameLink = (a: Link | null | undefined, b: Link | null | undefined) => a != null && b != null && linkCommand(a) === linkCommand(b)

/** A tag in words: its text, and why it is there, in brackets. */
const tagText = (tag: Tag) => `[${tag.tip === undefined ? tag.text : tr`${tag.text}（${tag.tip}）`}]`

/** A cell in words: a moment in UTC, else its text, or the actor's name when it has none; its tag, its outside address, and where it leads unless the row leads there. */
function cellText(cell: Cell, rowLink: Link | null = null): string {
  const parts = [cell.at !== undefined ? minute(cell.at) : cell.text === '' && cell.actor ? cell.actor.name : cell.text]
  if (cell.tag) parts.push(tagText(cell.tag))
  if (cell.href !== undefined && cell.href !== cell.text) parts.push(cell.href)
  if (cell.link && !sameLink(cell.link, rowLink)) parts.push(`→ ${linkCommand(cell.link)}`)
  return parts.filter((p) => p !== '').join(' ')
}

// ---- blocks ----

const TONE_LINE: Partial<Record<string, (line: string) => string>> = { warn: (l) => tr`警告：${l}`, bad: (l) => tr`错误：${l}` }

/** Whose act a feed row is, in the words the page shows beside it. */
const WHOSE: Record<NonNullable<FeedRow['whose']>, string> = { agent: tr`Agent 执行`, owner: tr`所有者执行`, approved: tr`所有者批准`, observed: tr`检测到` }

const whoText = (who: ActorMark | string) => (typeof who === 'string' ? who : who.name)

/** An item an agent added that the person asking has not opened, as the pages mark it with a dot. */
const UNSEEN = `[${tr`未读`}]`

/** One feed row on one line: when, who, what, whose act, its meta, and where it opens; its action below, as its command. */
function feedRowLines(row: FeedRow, reader: Reader, indent: string): string[] {
  const meta = row.meta.map((c) => cellText(c, row.link)).filter((t) => t !== '')
  const line = [minute(row.at), whoText(row.actor), row.text, ...(row.place?.unseen ? [UNSEEN] : []), ...(row.whose === undefined ? [] : [`[${WHOSE[row.whose]}]`]), ...(meta.length > 0 ? [meta.join(' · ')] : []), ...(row.settled === undefined ? [] : [`[${row.settled}]`]), ...(row.link ? [`→ ${linkCommand(row.link)}`] : [])]
  return [`${indent}- ${line.join('  ')}`, ...(row.action ? [actionLine(row.action, reader, `${indent}    `)] : [])]
}

/** How many rows a feed group holds: its own and those of the groups under it. */
const rowsIn = (g: FeedGroup): number => g.rows.length + (g.groups ?? []).reduce((n, h) => n + rowsIn(h), 0)

/** A feed group: its heading, when it has one, then its rows, or the groups under it one step in. */
function groupLines(g: FeedGroup, reader: Reader, indent: string): string[] {
  // A group without a title is its rows alone, at the feed's own indent, as the pages draw it.
  if (g.title === '' && g.count === null && g.link === undefined) return g.groups ? g.groups.flatMap((h) => groupLines(h, reader, indent)) : g.rows.flatMap((r) => feedRowLines(r, reader, indent))
  const under = `${indent}  `
  return [`${indent}${g.count === null ? g.title : tr`${g.title}（${g.count}）`}${g.link ? `  → ${linkCommand(g.link)}` : ''}`, ...(g.groups ? g.groups.flatMap((h) => groupLines(h, reader, under)) : g.rows.flatMap((r) => feedRowLines(r, reader, under)))]
}

/** The page a tree's folder opens: the same view with its parameter set to the folder. */
const treeCommand = (req: ViewRequest, param: string, value: string) => linkCommand({ view: req.view, params: { ...req.params, [param]: value }, target: 'main' })

function treeLines(nodes: readonly TreeNode[], block: Extract<Block, { kind: 'tree' }>, req: ViewRequest, indent: string): string[] {
  return nodes.flatMap((n) => [
    `${indent}${n.value === block.selected ? '* ' : '  '}${n.count === null ? n.label : tr`${n.label}（${n.count}）`}  → ${treeCommand(req, block.param, n.value)}`,
    ...treeLines(n.children, block, req, `${indent}  `),
  ])
}

/** What the table offers for each of its items, as commands taking the item's path; renaming in place is a move, which 移动 already says. */
function eachLines(each: Extract<Block, { kind: 'table' }>['each'], reader: Reader, indent: string): string[] {
  if (each === undefined || each.actions.length === 0) return []
  const given = (a: Action): Action => ({ ...a, inputs: [...a.inputs, { name: 'path', label: tr`库内路径`, placeholder: null, value: null, options: null }] })
  return [tr`${indent}其中每个条目：`, ...each.actions.map((a) => actionLine(given(a), reader, `${indent}  `))]
}

/** Where one page of a long list stands, and the commands that show the pages after and before it. */
function pageLines(page: Paging | undefined, indent: string): string[] {
  if (page === undefined || (page.prev === null && page.next === null)) return []
  const last = page.first + page.shown - 1
  return [
    page.atLeast ? tr`${indent}第 ${page.first}–${last} 项，至少 ${page.total} 项` : tr`${indent}第 ${page.first}–${last} 项，共 ${page.total} 项`,
    ...(page.next === null ? [] : [tr`${indent}下一页 → ${linkCommand(page.next)}`]),
    ...(page.prev === null ? [] : [tr`${indent}上一页 → ${linkCommand(page.prev)}`]),
  ]
}

function blockLines(block: Block, reader: Reader, depth: number, indent: string, req: ViewRequest): string[] {
  const actions = (list: readonly Action[], at = indent) => list.map((a) => actionLine(a, reader, at))
  const more = `${indent}  `
  switch (block.kind) {
    case 'section': {
      const heading = `${'#'.repeat(depth)} ${block.count === null ? block.title : tr`${block.title}（${block.count}）`}`
      return ['', heading, ...(block.about === undefined ? [] : [tr`（${block.about}）`]), ...(block.note === null ? [] : [block.note]), ...actions(block.actions), ...block.blocks.flatMap((b) => blockLines(b, reader, depth + 1, indent, req)), '']
    }
    case 'table': {
      if (block.rows.length === 0) return [`${indent}${block.empty}`, ...pageLines(block.page, indent)]
      // Rows of a group together under it, in the order of each group's first row, as the page draws them.
      const groups = [...new Set(block.rows.map((r) => r.group ?? ''))]
      const rows = groups.flatMap((g) => block.rows.filter((r) => (r.group ?? '') === g))
      const linked = rows.some((r) => r.link !== null)
      const header = [...block.columns.map((c) => c.label), ...(linked ? [tr`打开`] : [])]
      const cell = (r: (typeof rows)[number], key: string, i: number) => {
        const text = r.cells[key] ? cellText(r.cells[key] as Cell, r.link) : ''
        return i === 0 && r.place?.unseen ? `${text} ${UNSEEN}` : text
      }
      const cells = rows.map((r) => [...block.columns.map((c, i) => cell(r, c.key, i)), ...(linked ? [r.link === null ? '' : `→ ${linkCommand(r.link)}`] : [])])
      const lines = aligned([header, ...cells], indent)
      const heading = (r: (typeof rows)[number], i: number) => (r.group !== undefined && r.group !== '' && r.group !== rows[i - 1]?.group ? [`${indent}${r.group}/`] : [])
      return [lines[0] as string, ...rows.flatMap((r, i) => [...heading(r, i), lines[i + 1] as string, ...actions(r.actions, more)]), ...eachLines(block.each, reader, indent), ...pageLines(block.page, indent)]
    }
    case 'fields':
      return block.fields.map((f) => tr`${indent}${f.label}：${cellText(f.value)}`)
    case 'list':
      return [
        ...block.items.flatMap((item) => [
          `${indent}- ${[cellText(item.cell), ...(item.aside === undefined ? [] : [cellText(item.aside)])].join('  ')}`,
          ...(item.note === null ? [] : [`${more}${item.note}`]),
          ...(item.about === undefined ? [] : [`${more}${tr`（${item.about}）`}`]),
          // A setting: whether it is on, and the command that turns it the other way.
          ...(item.toggle === undefined ? [] : [`${more}${item.toggle.on ? tr`已启用` : tr`已停用`}  ${actionLine(item.toggle.action, reader, '')}`]),
          ...actions(item.actions, more),
        ]),
        ...pageLines(block.page, indent),
      ]
    case 'timeline':
      return [
        ...block.entries.flatMap((e) => [
          `${indent}- ${[minute(e.at), ...(e.actor === undefined ? [] : [whoText(e.actor)]), cellText(e.title), ...(e.tag === null ? [] : [tagText(e.tag)])].filter((p) => p !== '').join('  ')}`,
          ...e.lines.map((l) => `${more}${l}`),
          ...actions(e.actions ?? [], more),
        ]),
        ...pageLines(block.page, indent),
      ]
    case 'text':
      return block.text.split('\n').map((l, i) => `${indent}${i === 0 ? (TONE_LINE[block.tone]?.(l) ?? l) : l}`)
    case 'preview':
      return [tr`${indent}预览：${block.file === undefined ? block.path : `${block.path} → ${block.file}`}`]
    case 'actions':
      return actions(block.actions)
    case 'empty':
      return [`${indent}${block.title}`, ...(block.hint === null ? [] : [`${indent}${block.hint}`])]
    case 'embed':
      return [tr`${indent}嵌入页面「${block.title}」：${block.url}`]
    case 'custom':
      return [...block.text.split('\n').map((l) => `${indent}${l}`), ...actions(Object.values(block.actions))]
    case 'component':
      return block.text.split('\n').map((l) => `${indent}${l}`)
    case 'feed':
      if (block.groups.every((g) => rowsIn(g) === 0)) return [`${indent}${block.empty}`]
      return [...block.groups.flatMap((g) => groupLines(g, reader, indent)), ...pageLines(block.page, indent)]
    case 'stats':
      return block.stats.map((s) => (s.note === null ? tr`${indent}${s.label}：${s.value}` : tr`${indent}${s.label}：${s.value}（${s.note}）`))
    case 'view-tabs':
      return [indent + block.label, ...block.tabs.map(tab => `${more}${tab.key === block.selected ? '● ' : ''}${tab.label} → ${linkCommand(tab.link)}`)]
    case 'tree':
      return [tr`${indent}文件夹（--${block.param}）：`, ...treeLines(block.nodes, block, req, more)]
    case 'asks':
      if (block.asks.length === 0) return [`${indent}${block.empty}`]
      return block.asks.flatMap((a) => [
        a.about === null ? tr`${indent}- ${a.text}（${whoText(a.by)}）` : tr`${indent}- ${a.text}（${whoText(a.by)}）  关于 ${a.about} → ${linkCommand({ view: 'item', params: { path: a.about }, target: 'panel' })}`,
        ...(a.open ? [`${indent}    ${a.open.label} → ${linkCommand(a.open.link)}`] : []),
        ...(a.command === undefined ? [] : [`${indent}    ${a.command}`]),
        ...a.actions.map((x, i) => (i === a.suggested ? tr`${actionLine(x, reader, `${indent}    `)}（推荐）` : actionLine(x, reader, `${indent}    `))),
      ])
    case 'steps':
      return block.steps.flatMap((s) => [
        `${indent}[${s.done ? '✓' : ' '}] ${s.summary === null ? s.title : tr`${s.title}：${s.summary}`}`,
        ...s.blocks.flatMap((b) => blockLines(b, reader, depth + 1, `${indent}    `, req)).filter((l) => l !== ''),
      ])
    case 'profile': {
      const { setName, resetName, setPicture, removePicture } = block.actions
      return [
        `${indent}- ${tr`名称`}  ${block.name ?? tr`我（默认）`}`,
        ...actions(resetName === null ? [setName] : [setName, resetName], more),
        `${indent}- ${tr`头像`}  ${block.picture ? tr`已设置` : tr`未设置`}`,
        ...actions(removePicture === null ? [setPicture] : [setPicture, removePicture], more),
      ]
    }
    case 'drop':
      return [tr`${indent}添加到 ${block.to}/，标记为所有者导入：在应用中将文件或文件夹拖到窗口上，或选择文件；在终端中：`, `${indent}$ ${block.command}`]
    case 'chart':
      return [...block.text.split('\n').map((l) => `${indent}${l}`), ...chartTable(block, more)]
  }
}

/** A chart's numbers as the page draws them: a row for each x label, a column for each series, the unit in the header. */
function chartTable(block: Extract<Block, { kind: 'chart' }>, indent: string): string[] {
  const header = ['', ...block.series.map((s) => (block.unit === '' ? s.label : tr`${s.label}（${block.unit}）`))]
  return aligned([header, ...block.x.map((x, i) => [x, ...block.series.map((s) => String(s.values[i]))])], indent)
}

/** A plugin's problems as every answer's last lines say them. */
export const problemLines = (r: { problems: readonly { plugin: string; message: string }[] }) => r.problems.map((p) => tr`  插件 ${p.plugin} 出错：${p.message}`)

/** Each filter the answer gave options for, as the page's segments: its label and flag, each option with its count, the one in effect marked. */
function filterLines(r: Shown, req: ViewRequest, decl: ViewDecl | undefined): string[] {
  return (r.filters ?? []).flatMap((f) => {
    const declared = decl?.filters.find((d) => d.name === f.name)
    if (declared === undefined) return []
    const current = req.params[f.name] ?? declared.default
    const options = f.options.map((o) => `${o.value === current ? '*' : ''}${o.label}${o.count === undefined ? '' : ` ${o.count}`}`)
    return [tr`${declared.label}（--${f.name}）：${options.join(' · ')}`]
  })
}

/** A shown page in words: its title, the folder above it when it stands in a trail, its filters with their counts, then each block as the page shows it, then what went wrong. */
export function pageText(r: Shown, reader: Reader, req: ViewRequest, decl?: ViewDecl): string[] {
  const up = r.trail && r.trail.length > 1 ? (r.trail[r.trail.length - 2] as Crumb) : null
  const head = [`# ${r.title}`, ...(r.subtitle === null ? [] : [r.subtitle]), ...(up === null ? [] : [`.. → ${linkCommand(up.link)}`]), ...filterLines(r, req, decl)]
  const body = [...head, ...r.blocks.flatMap((b) => blockLines(b, reader, 2, '', req))]
  // A section opens and closes with a blank line, so where it ends shows; one blank line is enough.
  const lines = body.filter((l, i) => l !== '' || (body[i - 1] !== '' && i < body.length - 1))
  return [...lines, ...problemLines(r)]
}

/**
 * The views of a library: each one's id, title and who gives it, its filters as flags, and whether it is
 * the owner's, shares a navigation entry with another view of the list (`with`), or is only reached by a link.
 */
export function viewListText(list: ViewList): string[] {
  const shares = (v: ViewList['views'][number]) => v.nav && v.with !== undefined && list.views.some((o) => o.id === v.with)
  const rows = list.views.map((v) => [
    v.id,
    v.title,
    v.by,
    [
      ...v.filters.map((f) => `[--${f.name} ${f.as === 'search' ? '<' + f.label + '>' : f.options.flatMap((o) => (o.value === '' ? [] : [o.value])).join('|')}]`),
      ...(v.ownerOnly === true ? [tr`仅所有者`] : []),
      ...(shares(v) ? [tr`与 ${v.with} 共用入口`] : []),
      ...(v.nav ? [] : [tr`从其他页面的链接打开`]),
    ].join(' '),
  ])
  return [tr`此资料库的页面，pneuma-base show <页面 ID> 打开页面：`, ...aligned(rows, '  '), ...problemLines(list)]
}
