// What a plugin's view answers, checked at the kernel's boundary (ARCHITECTURE.md「内核核对块」). A block
// that is not a known kind, lacks a required field, or carries an action that calls nothing the
// library runs is replaced by one that says whose it was and why, and is listed as a problem (K8);
// the rest of the page stands. Optional fields are checked only when given; fields the kernel does
// not know are left as they are.
import { isObject, parseCall } from './call.js'
import { pluginTitle } from './claims.js'
import { ownerFace } from './owner.js'
import { checkArgs } from './params.js'
import { insideUi } from './plugin-table.js'
import { CHART_SERIES_MAX, FEED_ACTS, OWNER_VIAS, type Action, type Block, type Library, type Link, type OwnerParams, type Plugin, type PluginProblem, type ViewAnswer, type ViewDecl } from '@pneuma-base/sdk'
import { tr } from './tr.js'

type Raw = Record<string, unknown>

/** What is wrong with `value` at `at`, or null when it fits. */
type Check = (value: unknown, at: string) => string | null


const string: Check = (v, at) => (typeof v === 'string' ? null : tr`${at} 应为字符串`)
const number: Check = (v, at) => (typeof v === 'number' && Number.isFinite(v) ? null : tr`${at} 应为数字`)
const boolean: Check = (v, at) => (typeof v === 'boolean' ? null : tr`${at} 应为 true 或 false`)
const anything: Check = () => null
const oneOf =
  (...values: string[]): Check =>
  (v, at) =>
    values.includes(v as string) ? null : tr`${at} 应为 ${values.join(tr`、`)} 之一`
const nullable =
  (check: Check): Check =>
  (v, at) =>
    v === null ? null : check(v, at)
const listOf =
  (check: Check): Check =>
  (v, at) => {
    if (!Array.isArray(v)) return tr`${at} 应为列表`
    for (const [i, item] of v.entries()) {
      const wrong = check(item, `${at}[${i}]`)
      if (wrong) return wrong
    }
    return null
  }
const recordOf =
  (check: Check): Check =>
  (v, at) => {
    if (!isObject(v)) return tr`${at} 应为对象`
    for (const [key, item] of Object.entries(v)) {
      const wrong = check(item, `${at}.${key}`)
      if (wrong) return wrong
    }
    return null
  }

/** An object with these fields; a key ending in `?` is optional and checked only when given. */
function shape(fields: Record<string, Check>): Check {
  return (v, at) => {
    if (!isObject(v)) return tr`${at} 应为对象`
    for (const [spec, check] of Object.entries(fields)) {
      const optional = spec.endsWith('?')
      const key = optional ? spec.slice(0, -1) : spec
      const value = v[key]
      if (value === undefined) {
        if (optional) continue
        return tr`${at} 缺少 ${key}`
      }
      const wrong = check(value, `${at}.${key}`)
      if (wrong) return wrong
    }
    return null
  }
}

const httpUrl: Check = (v, at) => {
  if (typeof v !== 'string') return tr`${at} 应为字符串`
  const protocol = URL.canParse(v) ? new URL(v).protocol : null
  return protocol === 'http:' || protocol === 'https:' ? null : tr`${at} 不是 http 或 https URL`
}

/** A pattern as the page applies it: the whole value, with the `u` flag. */
const pattern: Check = (v, at) => {
  if (typeof v !== 'string') return tr`${at} 应为字符串`
  try {
    new RegExp(`^(?:${v})$`, 'u')
    return null
  } catch {
    return tr`${at} 不是正则表达式`
  }
}

const entry: Check = (v, at) => {
  if (typeof v !== 'string') return tr`${at} 应为字符串`
  return insideUi(v) ? null : tr`${at} 应为 ui 目录中的相对路径`
}

const tone = oneOf('neutral', 'good', 'warn', 'bad', 'info')
const tag = shape({ text: string, tone, 'tip?': string })
const link = shape({ view: string, params: recordOf(string), target: oneOf('main', 'panel') })
const actorMark = shape({ kind: oneOf('agent', 'owner'), name: string, 'grant?': string })
/** Who, as a block says it: a name, or an actor whose mark the page draws. */
const who: Check = (v, at) => (typeof v === 'string' ? null : actorMark(v, at))
const truth: Check = (v, at) => (v === true ? null : tr`${at} 只能为 true`)
const reopen = shape({ url: nullable(string), run: nullable(shape({ command: string, cwd: string })), reveal: string })
const cell = shape({ text: string, 'mono?': boolean, 'muted?': boolean, 'tag?': tag, 'link?': link, 'at?': string, 'icon?': string, 'href?': string, 'copy?': boolean, 'actor?': actorMark, 'normal?': truth, 'reopen?': reopen, 'sessionSource?': string, 'download?': string, 'local?': truth })
const paging = shape({ first: number, shown: number, total: number, 'atLeast?': boolean, prev: nullable(link), next: nullable(link) })

const call: Check = (v, at) => {
  const parsed = parseCall(v)
  return typeof parsed === 'string' ? tr`${at} 不是基本命令或所有者命令的调用：${parsed}` : null
}
const input = shape({
  name: string,
  label: string,
  placeholder: nullable(string),
  value: nullable(string),
  options: nullable(listOf(shape({ value: string, label: string }))),
  'multiple?': boolean,
  'pattern?': pattern,
  'hint?': string,
  'secret?': truth,
  'when?': listOf(shape({ input: string, is: listOf(string) })),
})
const action = shape({ label: string, tone: oneOf('default', 'danger'), confirm: nullable(string), inputs: listOf(input), call, 'as?': oneOf('primary', 'icon', 'menu', 'inline'), 'icon?': string, 'key?': string, 'save?': shape({ input: string, name: string }) })
const actions = listOf(action)

/** Both checks, the first fault first. */
const both =
  (a: Check, b: Check): Check =>
  (v, at) =>
    a(v, at) ?? b(v, at)

const rowPlace = shape({ path: string, kind: oneOf('file', 'bundle', 'open', 'closed'), token: nullable(string), 'elsewhere?': truth, 'unseen?': truth })
const feedRow = both(
  shape({ key: string, at: string, actor: who, text: string, meta: listOf(cell), 'whose?': oneOf('agent', 'owner', 'approved', 'observed'), 'action?': action, 'settled?': string, link: nullable(link), 'act?': oneOf(...FEED_ACTS), 'path?': string, 'name?': string, 'note?': string, 'place?': rowPlace, 'icon?': string, 'via?': oneOf(...OWNER_VIAS) }),
  (v, at) => ((v as Raw).action !== undefined && (v as Raw).settled !== undefined ? tr`${at} 不能同时有 action 和 settled` : null),
)
const feedGroup: Check = (v, at) => shape({ title: string, count: nullable(number), 'link?': link, rows: listOf(feedRow), 'reopen?': reopen, 'sessionSource?': string, 'groups?': listOf(feedGroup), 'day?': truth })(v, at)
const treeNode: Check = (v, at) => shape({ value: string, label: string, count: nullable(number), children: listOf(treeNode) })(v, at)
const ask = both(
  shape({ key: string, by: who, text: string, 'command?': string, 'open?': shape({ label: string, link }), about: nullable(string), actions, 'suggested?': number, 'name?': cell, 'kind?': string, 'code?': string, 'why?': string, 'note?': string, 'more?': string }),
  (v, at) => {
    const { suggested, actions: list } = v as { suggested?: number; actions: unknown[] }
    return suggested === undefined || (Number.isInteger(suggested) && suggested >= 0 && suggested < list.length) ? null : tr`${at}.suggested 应为 actions 中的索引`
  },
)

/** A chart: one to `CHART_SERIES_MAX` series, each with a value for every x label; a stacked one has no negative value. */
const chart = both(
  shape({ form: oneOf('bars', 'stacked', 'line'), text: string, unit: string, x: listOf(string), series: listOf(shape({ label: string, values: listOf(number) })) }),
  (v, at) => {
    const { form, x, series } = v as { form: string; x: string[]; series: { values: number[] }[] }
    if (series.length === 0 || series.length > CHART_SERIES_MAX) return tr`${at}.series 应有 1 到 ${CHART_SERIES_MAX} 个`
    const uneven = series.findIndex((s) => s.values.length !== x.length)
    if (uneven >= 0) return tr`${at}.series[${uneven}].values 的数量应与 x 相同（${x.length} 个）`
    const negative = form === 'stacked' ? series.findIndex((s) => s.values.some((n) => n < 0)) : -1
    return negative >= 0 ? tr`${at}.series[${negative}].values 在堆叠柱状图中不能为负数` : null
  },
)

/** The fields each kind of block requires; a section's own blocks are checked one by one. */
const KINDS: Record<Block['kind'], Check> = {
  section: shape({ title: string, note: nullable(string), count: nullable(number), blocks: listOf(anything), actions, 'collapse?': oneOf('open', 'closed'), 'about?': string, 'normal?': truth }),
  table: shape({
    columns: listOf(shape({ key: string, label: string, 'optional?': boolean })),
    rows: listOf(shape({ key: string, cells: recordOf(cell), link: nullable(link), actions, 'group?': string, 'place?': rowPlace })),
    empty: string,
    'page?': paging,
    'sorted?': shape({ by: oneOf('name', 'modified', 'kind', 'size'), desc: boolean }),
    'each?': shape({ actions, rename: nullable(action) }),
  }),
  fields: shape({ fields: listOf(shape({ label: string, value: cell })), 'line?': truth }),
  list: shape({ items: listOf(shape({ cell, note: nullable(string), actions, 'about?': string, 'toggle?': shape({ on: boolean, action }), 'aside?': cell })), 'page?': paging }),
  timeline: shape({ entries: listOf(shape({ at: string, title: cell, lines: listOf(string), tag: nullable(tag), 'actions?': actions, 'actor?': who })), 'page?': paging }),
  text: shape({ text: string, tone }),
  preview: shape({ path: string, 'file?': string }),
  'media-gallery': shape({ items: listOf(shape({ path: entry, title: string, 'poster?': entry })) }),
  'web-preview': shape({ path: string, revision: string, 'initial?': entry, pages: listOf(shape({ file: entry, title: string })), 'canvas?': shape({ width: number, height: number, 'theme?': entry, 'root?': entry }) }),
  actions: shape({ actions, 'head?': truth }),
  empty: shape({ title: string, hint: nullable(string) }),
  embed: shape({ url: httpUrl, title: string, height: number }),
  custom: shape({ entry, height: number, text: string, 'data?': anything, actions: recordOf(action) }),
  component: shape({ module: entry, text: string, 'data?': anything, 'path?': string, 'height?': number }),
  feed: shape({ groups: listOf(feedGroup), empty: string, 'page?': paging }),
  stats: shape({ stats: listOf(shape({ label: string, value: string, note: nullable(string) })) }),
  'view-tabs': shape({ label: string, selected: string, tabs: listOf(shape({ key: string, label: string, link, 'counterpart?': link })) }),
  tree: shape({ param: string, selected: string, nodes: listOf(treeNode) }),
  asks: shape({ asks: listOf(ask), empty: string }),
  steps: shape({ steps: listOf(shape({ key: string, title: string, done: boolean, summary: nullable(string), blocks: listOf(anything) })) }),
  drop: shape({ to: string, command: string, action }),
  profile: shape({ name: nullable(string), picture: boolean, actions: shape({ setName: action, resetName: nullable(action), setPicture: action, removePicture: nullable(action) }) }),
  chart,
}

/** An ask a plugin's `onAsks` answered, its `by` not yet stamped: what is wrong with it, or null. */
export const askFault = (value: unknown, at: string): string | null => ask(isObject(value) ? { ...value, by: '' } : value, at)

/** What a page's buttons may call: the owner commands the library runs, with their `params`, and the kinds of 「说」 its plugins hear. */
export type Callable = { commands: ReadonlyMap<string, OwnerParams>; heard: ReadonlySet<string> }

export function callableIn(library: Library): Callable {
  return {
    commands: new Map(ownerFace.commands(library.plugins).map((c) => [c.name, c.params])),
    heard: new Set(library.plugins.flatMap((p) => (p.onSay ? p.statements : []))),
  }
}

const PLACEHOLDER = /\{([^{}]+)\}/g
const open = (value: string) => /\{[^{}]+\}/.test(value)
const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : isObject(v) ? Object.values(v).flatMap(strings) : [])

/** What a table's `each` actions may write besides their inputs: the row's place and its folder. */
const EACH_GIVES = ['path', 'in']

/**
 * What is wrong with an action of a well-formed block, or null when it resolves: its call is a verb,
 * or an owner command the library runs with arguments its `params` take, a `say` is of a kind some
 * plugin hears, every `{input}` it writes is one of its inputs, or of the names the block `gives`
 * it, and every input an input's `when` names is one of its inputs. An input's value is checked when
 * the person gives it.
 */
export function actionFault(action: Action, callable: Callable, gives: readonly string[] = []): string | null {
  const asked = new Set([...action.inputs.map((i) => i.name), ...gives])
  const unasked = strings(action.call)
    .flatMap((s) => [...s.matchAll(PLACEHOLDER)].map((m) => m[1] as string))
    .find((name) => !asked.has(name))
  if (unasked !== undefined) return tr`操作「${action.label}」引用了 {${unasked}}，但没有同名输入`
  for (const input of action.inputs) {
    const stray = (input.when ?? []).find((w) => !action.inputs.some((i) => i.name === w.input))
    if (stray !== undefined) return tr`操作「${action.label}」的输入 ${input.name} 的 when 引用了 ${stray.input}，但该操作中没有此输入`
  }
  const call = parseCall(action.call)
  if (typeof call === 'string') return tr`操作「${action.label}」不是基本命令或所有者命令的调用：${call}`
  const { save } = action
  if (save !== undefined && (call.face !== 'owner' || !action.inputs.some((i) => i.name === save.input))) return tr`操作「${action.label}」的 save 须为所有者命令的一个输入，${save.input} 不是`
  if (call.face === 'owner') {
    const params = callable.commands.get(call.command)
    if (params === undefined) return tr`操作「${action.label}」调用的所有者命令「${call.command}」在此资料库中不存在`
    const checked = checkArgs(call.command, params, call.args, open)
    return 'usage' in checked ? tr`操作「${action.label}」的参数不符合「${call.command}」的参数表：${checked.usage.split('\n')[0]}` : null
  }
  if (call.verb === 'say' && !open(call.request.kind) && !callable.heard.has(call.request.kind)) return tr`操作「${action.label}」记录的「${call.request.kind}」在此资料库中没有插件接收`
  return null
}

/** The actions a block carries itself, a section's own blocks aside. */
function ownActions(block: Block): Action[] {
  switch (block.kind) {
    case 'section':
    case 'actions':
      return block.actions
    case 'table':
      return block.rows.flatMap((r) => r.actions)
    case 'list':
      return block.items.flatMap((i) => [...i.actions, ...(i.toggle ? [i.toggle.action] : [])])
    case 'timeline':
      return block.entries.flatMap((e) => e.actions ?? [])
    case 'custom':
      return Object.values(block.actions)
    case 'feed':
      return block.groups.flatMap((g) => g.rows.flatMap((r) => (r.action ? [r.action] : [])))
    case 'asks':
      return block.asks.flatMap((a) => a.actions)
    case 'drop':
      return [block.action]
    case 'profile':
      return Object.values(block.actions).filter((a) => a !== null)
    default:
      return []
  }
}

const known = (kind: unknown): kind is Block['kind'] => typeof kind === 'string' && Object.hasOwn(KINDS, kind)

/** What is wrong with one block of `plugin`'s, its own blocks aside; null when nothing is. */
function wrongWith(value: unknown, where: string, plugin: Plugin, callable: Callable): string | null {
  if (!isObject(value)) return tr`${where} 应为对象`
  const { kind } = value
  if (!known(kind)) return tr`${where} 是未知的区块类型：${String(kind)}`
  const wrong = KINDS[kind](value, where)
  if (wrong !== null) return wrong
  if (kind === 'custom' && typeof plugin.ui !== 'string') return tr`${where} 是 custom 区块，但插件未声明 ui 目录`
  if (kind === 'component' && typeof plugin.ui !== 'string') return tr`${where} 是 component 区块，但插件未声明 ui 目录`
  for (const action of ownActions(value as Block)) {
    const fault = actionFault(action, callable)
    if (fault !== null) return tr`${where} 的${fault}`
  }
  const each = kind === 'table' ? (value as Extract<Block, { kind: 'table' }>).each : undefined
  for (const action of each === undefined ? [] : [...each.actions, ...(each.rename === null ? [] : [each.rename])]) {
    const fault = actionFault(action, callable, EACH_GIVES)
    if (fault !== null) return tr`${where}.each 的${fault}`
  }
  return null
}

type Checked = { blocks: Block[]; problems: PluginProblem[] }

/** The plugin's blocks, each malformed one replaced by a block saying so; a custom or a component block carries the plugin's name. */
export function checkBlocks(blocks: unknown[], plugin: Plugin, callable: Callable, at = 'blocks'): Checked {
  const problems: PluginProblem[] = []
  const checked = blocks.map((value, i): Block => {
    const where = `${at}[${i}]`
    const wrong = wrongWith(value, where, plugin, callable)
    if (wrong !== null) {
      problems.push({ plugin: plugin.name, message: tr`一个区块无法显示：${wrong}` })
      return { kind: 'text', tone: 'bad', text: tr`插件 ${pluginTitle(plugin)} 的一个区块无法显示：${wrong}` }
    }
    const block = value as Block
    if (block.kind === 'custom' || block.kind === 'component') return { ...block, plugin: plugin.name }
    if (block.kind === 'steps') {
      const steps = block.steps.map((step, j) => {
        const inner = checkBlocks(step.blocks, plugin, callable, `${where}.steps[${j}].blocks`)
        problems.push(...inner.problems)
        return { ...step, blocks: inner.blocks }
      })
      return { ...block, steps }
    }
    if (block.kind !== 'section') return block
    const inner = checkBlocks(block.blocks, plugin, callable, `${where}.blocks`)
    problems.push(...inner.problems)
    return { ...block, blocks: inner.blocks }
  })
  return { blocks: checked, problems }
}

const answeredFilter = shape({ name: string, options: listOf(shape({ value: string, label: string, 'count?': number })) })

/** A view's `filters`: the options of filters it declares; one that names no declared filter, or is of the wrong shape, is dropped as a problem. */
export function checkFilters(filters: unknown, decl: ViewDecl, plugin: Plugin): { filters?: NonNullable<ViewAnswer['filters']>; problems: PluginProblem[] } {
  if (filters === undefined) return { problems: [] }
  if (!Array.isArray(filters)) return { problems: [{ plugin: plugin.name, message: tr`filters 应为列表` }] }
  const kept: NonNullable<ViewAnswer['filters']> = []
  const problems: PluginProblem[] = []
  for (const [i, f] of filters.entries()) {
    const wrong = answeredFilter(f, `filters[${i}]`) ?? (decl.filters.some((d) => d.name === (f as { name: string }).name) ? null : tr`filters[${i}] 中的筛选 ${(f as { name: string }).name} 未在视图 ${decl.id} 中声明`)
    if (wrong === null) kept.push(f as NonNullable<ViewAnswer['filters']>[number])
    else problems.push({ plugin: plugin.name, message: wrong })
  }
  return { filters: kept, problems }
}

const crumbs = listOf(shape({ label: string, link }))

/** A view's `trail`: folders, each a name and a link; one of the wrong shape is left out as the plugin's problem. */
export function checkTrail(trail: unknown, plugin: Plugin): { trail?: NonNullable<ViewAnswer['trail']>; problems: PluginProblem[] } {
  if (trail === undefined) return { problems: [] }
  const wrong = crumbs(trail, 'trail')
  return wrong === null ? { trail: trail as NonNullable<ViewAnswer['trail']>, problems: [] } : { problems: [{ plugin: plugin.name, message: wrong }] }
}

/** The shortest time, in seconds, after which a view is asked again on its own. */
const MIN_REFRESH = 5

/** A view's `open`: a link to a panel, or left out as the plugin's problem. */
export function checkOpen(open: unknown, plugin: Plugin): { open?: Link; problems: PluginProblem[] } {
  if (open === undefined) return { problems: [] }
  const wrong = link(open, 'open') ?? ((open as Link).target === 'panel' ? null : tr`open 应为在详情面板中打开的链接（target: panel）`)
  return wrong === null ? { open: open as Link, problems: [] } : { problems: [{ plugin: plugin.name, message: wrong }] }
}

/** A view's `refresh`: at least five seconds; one that is not a number is dropped as a problem. */
export function checkRefresh(refresh: unknown, plugin: Plugin): { refresh?: number; problems: PluginProblem[] } {
  if (refresh === undefined) return { problems: [] }
  if (number(refresh, 'refresh') !== null) return { problems: [{ plugin: plugin.name, message: tr`refresh 应为秒数，而非 ${JSON.stringify(refresh)}` }] }
  return { refresh: Math.max(MIN_REFRESH, refresh as number), problems: [] }
}
