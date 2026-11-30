// The pulse plugin: how busy the library is. Each time something is put into the library or
// archived, it writes one record (who, when, which thing). Its page draws the last 30 days as a
// grid of day cells (ui/heat.html) and lists how many each actor did; the owner can clear the
// records with `pulse clear`, a destructive command.
//
// Records are append-only (PLUGINS.md 3.7): clearing deletes nothing, it appends a clear record, and
// every activity record at or before the latest clear no longer counts. Both kinds are stores of the
// plugin's record place; the kit reads with them what this plugin wrote in activity/ and clears/
// before it kept them there.
import { fileURLToPath } from 'node:url'
import { CONTRACT, defineCommand, definePlugin, LOCALE, localizedText, pluginName, sentences, type Action, type Block, type PluginContext } from '@pneuma-base/sdk'
import { recordStore, type Envelope, type RecordActor } from '@pneuma-base/sdk/kit'
import { tr } from './tr.ts'

const NAME = pluginName('pulse')
const PAGE = `${NAME}.heat`
const TITLE = tr`活动热度`
export const DAYS = 30

/** One counted event: something put into the library (`put`) or archived (`archive`). */
export type Activity = { what: 'put' | 'archive'; path: string }
/** A clear by the owner: activity at or before its `at` no longer counts. */
export type Clear = { cleared: true }

export function parseActivity(raw: Record<string, unknown>): Activity | string {
  return (raw.what === 'put' || raw.what === 'archive') && typeof raw.path === 'string' ? { what: raw.what, path: raw.path } : tr`不是有效的活动记录`
}
export function parseClear(raw: Record<string, unknown>): Clear | string {
  return raw.cleared === true ? { cleared: true } : tr`不是有效的清空记录`
}

const activity = (ctx: PluginContext) => recordStore(ctx, 'activity', parseActivity)
const clears = (ctx: PluginContext) => recordStore(ctx, 'clears', parseClear)

/** One record each, written together. */
async function record(ctx: PluginContext, bodies: readonly Activity[]): Promise<void> {
  const store = activity(ctx)
  await store.append(bodies.map((body) => store.stamp(ctx, body)))
}

/** The activity that still counts: after the latest clear. Records synced in later from before it stay cleared. */
export function counted<T extends Envelope>(all: readonly T[], clearAts: readonly string[]): T[] {
  const cut = clearAts.reduce<string | null>((latest, at) => (latest === null || at > latest ? at : latest), null)
  return cut === null ? [...all] : all.filter((r) => r.at > cut)
}

async function current(ctx: PluginContext) {
  const [acts, cls] = await Promise.all([activity(ctx).read(), clears(ctx).read()])
  return counted(acts.records, cls.records.map((c) => c.at))
}

/** Who did it, as a person reads it. */
export const who = (actor: RecordActor): string => (actor.kind === 'owner' ? tr`我` : actor.name)

/** One day of the grid: `YYYY-MM-DD`, its weekday (0 = Sunday), and how many records fall on it. */
export type Day = { day: string; weekday: number; count: number }

// Dates in the product's language, in this process's time zone, as the days are counted.
const dayFormat = new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric' })
const monthFormat = new Intl.DateTimeFormat(LOCALE, { month: 'short' })
const weekdayFormat = new Intl.DateTimeFormat(LOCALE, { weekday: 'short' })
const dateOf = (day: string) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)))
/** A day as a person reads it: 「11月26日」, 「Nov 26」. */
export const dayLabel = (day: string): string => dayFormat.format(dateOf(day))

/** A day and its count, as the cell's tip and a line of the text say it. */
const countOn = (d: Day) => (d.count === 0 ? tr`${dayLabel(d.day)}：无活动` : tr`${dayLabel(d.day)}：${d.count} 次`)
/** The first day with the most records, or null when no day had any. */
const busiest = (grid: readonly Day[]) => grid.reduce<Day | null>((best, d) => (d.count > 0 && (best === null || d.count > best.count) ? d : best), null)
const busiestSentence = (peak: Day) => tr`最活跃的一天：${dayLabel(peak.day)}，${peak.count} 次。`

/**
 * The heat map in words, from the same days the frame draws: the total, how many days had activity,
 * the busiest one, and the count of each day that had any, a line each.
 */
export function heatText(grid: readonly Day[], total: number): string {
  const active = grid.filter((d) => d.count > 0)
  const peak = busiest(grid)
  const head = tr`最近 ${DAYS} 天的添加和归档：${total} 次，活跃天数：${active.length}。`
  if (peak === null) return sentences(head, tr`暂无活动。`)
  return [sentences(head, busiestSentence(peak)), tr`每日（按本机时区）：`, ...active.map(countOn)].join('\n')
}

/** What heat.html draws, every word in the product's language: the page writes none of its own. */
export function heatData(grid: readonly Day[], total: number) {
  const peak = busiest(grid)
  return {
    days: grid.map((d) => ({ ...d, tip: countOn(d), month: monthFormat.format(dateOf(d.day)) })),
    total,
    words: {
      figure: tr`最近 ${DAYS} 天每日的添加和归档次数`,
      // Rows run Monday to Sunday (2026-11-23 is a Monday); every other one is named.
      weekdays: [1, 2, 3, 4, 5, 6, 7].map((i) => (i % 2 === 1 ? weekdayFormat.format(new Date(2026, 10, 22 + i)) : '')),
      less: tr`少`,
      more: tr`多`,
      total: tr`最近 ${DAYS} 天的添加和归档`,
      active: tr`活跃天数`,
      peak: peak === null ? tr`暂无活动` : busiestSentence(peak),
    },
  }
}

/** `YYYY-MM-DD` of a moment in this process's local time. */
export function dayOf(at: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`
}

/** The last `DAYS` local days ending today, oldest first, with how many records fall on each. */
export function days(records: readonly Envelope[], now: Date): Day[] {
  const out: Day[] = []
  for (let i = DAYS - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    out.push({ day: dayOf(d), weekday: d.getDay(), count: 0 })
  }
  const index = new Map(out.map((d, i) => [d.day, i]))
  for (const r of records) {
    const i = index.get(dayOf(new Date(r.at)))
    if (i !== undefined) out[i]!.count++
  }
  return out
}

/** Per actor within the window: puts, archives, total; most active first. */
export function byActor(records: readonly (Envelope & Activity)[]) {
  const rows = new Map<string, { name: string; kind: RecordActor['kind']; put: number; archive: number; last: Envelope['at'] }>()
  for (const r of records) {
    const key = `${r.actor.kind}:${r.actor.name}`
    const row = rows.get(key) ?? { name: who(r.actor), kind: r.actor.kind, put: 0, archive: 0, last: r.at }
    row[r.what]++
    if (r.at > row.last) row.last = r.at
    rows.set(key, row)
  }
  return [...rows.entries()].map(([key, r]) => ({ key, ...r, total: r.put + r.archive })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
}

const clear = defineCommand({
  name: `${NAME} clear`,
  summary: tr`清空活动热度的全部记录，不可撤销`,
  params: {},
  destructive: true,
  ownerOnly: false,
  async run(_args, ctx) {
    const before = (await current(ctx)).length
    const store = clears(ctx)
    await store.append([store.stamp(ctx, { cleared: true })])
    const text = before === 0 ? tr`无可清空的记录；此后的活动从现在开始计算。` : tr`已清空 ${before} 条活动记录，此后的活动从现在开始计算。`
    return { outcome: 'done', text, data: { cleared: before } }
  },
})

const CLEAR: Action = {
  label: tr`清空记录`,
  tone: 'danger',
  confirm: tr`清空活动热度的全部记录？此操作不可撤销。`,
  inputs: [],
  call: { face: 'owner', command: clear.name, args: { positional: [], flags: {} } },
}

/** src/cognition.md, or its translation in ja/ or en/, without the notes to the plugin's author. */
const cognition = localizedText(new URL('./', import.meta.url), 'cognition.md')
  .replace(/<!--[\s\S]*?-->\n*/g, '')
  .trim()

export default definePlugin({
  contract: CONTRACT,
  name: NAME,
  version: '0.1.0',
  summary: tr`记录每次添加和归档的执行者、时间和条目，以格子图显示最近 ${DAYS} 天的活动热度。`,
  cognition: { title: TITLE, text: cognition },
  storage: [
    { dir: 'facts', kind: 'body' },
    { dir: 'activity', kind: 'body' },
    { dir: 'clears', kind: 'body' },
  ],
  statements: [],
  ownerCommands: [clear],
  views: [{ id: PAGE, title: TITLE, icon: 'activity', nav: true, filters: [] }],
  ui: fileURLToPath(new URL('./ui/', import.meta.url)),

  /** Registering or placing a thing counts as putting it in, each loose file of a directory registered once; a move only renames, so it does not count. */
  async onPut(req, ctx) {
    if (req.kind === 'register-files') await record(ctx, req.files.map((f) => ({ what: 'put', path: f.path })))
    else if (req.kind !== 'move') await record(ctx, [{ what: 'put', path: req.path }])
    return null
  },

  /** Archiving counts when something actually moved into the archive; taking it back does not. */
  async onArchive(req, ctx) {
    if (req.kind === 'archive' && req.moved) await record(ctx, [{ what: 'archive', path: req.from }])
    return null
  },

  /** Reads the records and writes nothing. */
  async onView(req, ctx) {
    if (req.view !== PAGE) return { title: TITLE, subtitle: null, blocks: [{ kind: 'empty', title: tr`页面不存在`, hint: req.view }] }
    const now = new Date(ctx.now)
    const all = await current(ctx)
    const grid = days(all, now)
    const first = grid[0]!.day
    const inWindow = all.filter((r) => dayOf(new Date(r.at)) >= first)
    const actors = byActor(inWindow)
    const total = inWindow.length
    const blocks: Block[] = [
      { kind: 'custom', entry: 'heat.html', height: 190, text: heatText(grid, total), data: heatData(grid, total), actions: {} },
      {
        kind: 'section',
        title: tr`按执行者`,
        note: tr`最近 ${DAYS} 天，每次添加或归档计一次`,
        count: actors.length,
        actions: [],
        blocks: [
          {
            kind: 'table',
            columns: [
              { key: 'who', label: tr`执行者` },
              { key: 'total', label: tr`次数` },
              { key: 'put', label: tr`添加`, optional: true },
              { key: 'archive', label: tr`归档`, optional: true },
              { key: 'last', label: tr`最近一次`, optional: true },
            ],
            rows: actors.map((a) => ({
              key: a.key,
              cells: {
                who: { text: a.name, icon: a.kind === 'owner' ? 'key' : 'users', ...(a.kind === 'owner' ? { muted: true } : {}) },
                total: { text: String(a.total) },
                put: { text: String(a.put) },
                archive: { text: String(a.archive) },
                last: { text: a.last, at: a.last },
              },
              link: null,
              actions: [],
            })),
            empty: tr`最近 ${DAYS} 天暂无添加或归档`,
          },
        ],
      },
      { kind: 'actions', actions: [CLEAR] },
    ]
    // The window moves at midnight without the library changing, so look again now and then.
    return { title: TITLE, subtitle: tr`最近 ${DAYS} 天 ${total} 次`, blocks, refresh: 600 }
  },
})
