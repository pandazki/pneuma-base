// What PneumaSpace adds to the kit's page and item panel, the same for both kinds: its traffic columns and
// fields, the release history, a preview of the served page where one can be framed; and its own page,
// the board (ui/board.html). All of it is drawn from the Seen each kind's `serving` makes of what its
// API answered. The release history is read-only: which content is published is the library's.
import { instant, sentences, type Block, type Cell, type Tag } from '@pneuma-base/sdk'
import { STATUS, switchAction, type Look, type TargetView } from '@pneuma-base/sdk/kit'
import { tr } from './tr.js'

export type Release = { number: number; publishedAt: number; content: string }

/**
 * Who holds an app name when this library does not: an app made on PneumaSpace by hand, one another
 * manager or library manages, one of another account; one of another space (Cloudflare), or of
 * another owner (self-hosted).
 */
export type Holder =
  | { kind: 'unmanaged' }
  | { kind: 'manager'; name: string }
  | { kind: 'library'; url: string | null }
  | { kind: 'account' }
  | { kind: 'space' }
  | { kind: 'owner'; owner: string }

/** Who holds the app, as a sentence. */
export function heldBy(h: Holder): string {
  switch (h.kind) {
    case 'unmanaged':
      return tr`该应用在 PneumaSpace 上直接创建，不由 pneuma-base 管理。`
    case 'manager':
      return tr`该应用由 ${h.name} 管理。`
    case 'library':
      return h.url === null ? tr`该应用属于另一个资料库。` : tr`该应用属于另一个资料库（${h.url}）。`
    case 'account':
      return tr`该应用属于另一个账户。`
    case 'space':
      return tr`该名称已被此 PneumaSpace 上其他空间的应用占用。`
    case 'owner':
      return tr`该应用属于 ${h.owner}。`
  }
}

/** What `serving` read about an app, in the terms both kinds share. */
export type Seen = {
  /** Who holds the app name when it is not this library; null when this library does. */
  takenBy: Holder | null
  /** PneumaSpace's status of the app: registered, removed, draft, purging. */
  status: string
  /** The release this library's app serves now, with what PneumaSpace counts of it; null when it serves none. */
  live: { release: number; requests: number | null; errors: number | null; lastAccessAt: number | null } | null
  /** Newest first. */
  releases: Release[]
  /** Requests per hour over the last 24 hours, oldest first; only for a drawn answer, only where the API gives it. */
  spark: number[] | null
  /** The app's upload allowance and what it has used; only for a drawn answer, only where there is one. */
  uploads: { used: number; max: number; bytes: number; limit: number | null } | null
  /** When PneumaSpace last observed the app's state, where it says. */
  observedAt: number | null
}

/**
 * How one kind of PneumaSpace is shown. `requests`: what its request count covers, as a column label.
 * `framed`: whether its sites load in a frame of the viewer; where not, `visible` says who can see them.
 */
export type Plane = { requests: string; framed: boolean; visible: string | null; refresh?: number }

/** Nothing to say: not drawn. */
const dash: Cell = { text: '—', muted: true, normal: true }
const THERE: Record<string, string> = { registered: tr`服务中`, removed: tr`已取消发布，发布历史保留`, draft: tr`已创建，未发布`, purging: tr`正在清除` }

const MiB = 1024 * 1024
const size = (bytes: number) => (bytes >= MiB ? `${(bytes / MiB).toFixed(1)} MiB` : `${(bytes / 1024).toFixed(1)} KiB`)

const cell = {
  requests: (s: Seen | null): Cell => {
    const live = s?.live
    // None is what 无访问记录 says.
    if (live?.requests == null || (live.requests === 0 && !live.errors)) return dash
    return { text: live.errors ? tr`${live.requests} · 错误 ${live.errors}` : `${live.requests}` }
  },
  lastAccess: (s: Seen | null): Cell => {
    if (!s?.live) return dash
    const at = s.live.lastAccessAt
    return at === null ? { text: tr`无访问记录`, muted: true } : { text: instant(at), at: instant(at) }
  },
}

/**
 * What the panel says of a site beside its address: its traffic, where PneumaSpace does not have it as
 * it should, and its upload allowance once most of it is used. Which release is live is in 发布历史;
 * a name someone else holds is the row's mark.
 */
function fields(plane: Plane, l: Look, s: Seen | null): { label: string; value: Cell }[] {
  const there: Cell = s === null ? (l.thing.on ? { text: tr`应用不存在`, muted: true } : dash) : s.status === 'registered' || s.takenBy ? dash : { text: THERE[s.status] ?? s.status }
  const u = s?.uploads ?? null
  const full = u ? Math.max(u.used / u.max, u.limit === null ? 0 : u.bytes / u.limit) >= 0.8 : false
  return [
    { label: plane.requests, value: cell.requests(s) },
    { label: tr`最近访问`, value: cell.lastAccess(s) },
    { label: tr`PneumaSpace 状态`, value: there },
    ...(u ? [{ label: tr`上传配额`, value: { text: u.limit === null ? tr`已用 ${u.used}/${u.max} 次，包合计 ${size(u.bytes)}` : tr`已用 ${u.used}/${u.max} 次，包合计 ${size(u.bytes)}/${size(u.limit)}`, ...(full ? {} : { normal: true as const }) } }] : []),
  ]
}

function itemBlocks(plane: Plane, l: Look, s: Seen | null): Block[] {
  if (s?.takenBy) return [{ kind: 'text', tone: 'bad', text: sentences(tr`应用名称 ${l.site} 在 PneumaSpace 上已存在。`, heldBy(s.takenBy), tr`此资料库不发布也不取消发布该应用。请更换应用名称前缀，或在 PneumaSpace 上处理该应用。`) }]
  const blocks: Block[] = []
  if (l.status === 'published' && l.url) blocks.push(plane.framed ? { kind: 'embed', url: l.url, title: tr`${l.site} 的已发布页面`, height: 320 } : { kind: 'text', tone: 'neutral', text: plane.visible ?? '' })
  const releases = s?.releases ?? []
  if (releases.length > 0) {
    blocks.push({
      kind: 'section',
      title: tr`发布历史`,
      note: null,
      count: releases.length,
      collapse: 'open',
      blocks: [
        {
          kind: 'timeline',
          entries: releases.map((r) => ({
            at: instant(r.publishedAt),
            title: { text: tr`版本 ${r.number}` },
            lines: [],
            tag: r.number === s?.live?.release ? { text: tr`当前`, tone: 'good' as const } : null,
          })),
        },
      ],
      actions: [],
    })
  }
  return blocks
}

/**
 * What ui/board.html draws: a card per switched-on site, then the switched-off ones. `key` also names
 * the site's switch among the block's actions. `visible`: where a site cannot be framed, the line the
 * card shows in place of its preview. The page has no words of its own: `words` and each card's
 * `releaseText` and `trafficText` are said here, in the language of the process; a word with `{0}`,
 * `{1}` is filled on the page, with what only the browser knows (its clock, its time zone).
 */
export type BoardData = {
  cards: { key: string; path: string; site: string | null; url: string | null; state: Tag; release: number | null; releaseText: string | null; requests: number | null; errors: number | null; trafficText: string | null; lastAccessAt: number | null; spark: number[] | null }[]
  off: { key: string; path: string; state: Tag }[]
  visible: string | null
  words: typeof BOARD_WORDS
}

/** The board page's words; `{0}`, `{1}` are filled on the page. */
const BOARD_WORDS = {
  none: tr`暂无开关已开启的站点。`,
  off: tr`开关已关闭`,
  open: tr`在新标签页中打开`,
  publish: tr`发布`,
  unpublish: tr`取消发布`,
  never: tr`无访问记录`,
  seen: tr`最近访问 ${'{0}'}`,
  framed: tr`${'{0}'} 的已发布页面`,
  spark: tr`过去 24 小时每小时请求数：${'{0}'}`,
  hour: tr`${'{0}'} 点起：${'{1}'} 次`,
  list: tr`、`,
}

/** A site's traffic in words: its requests, and its errors when there are any. */
const trafficText = (requests: number | null, errors: number | null) => (requests === null ? null : errors ? tr`${requests} 次请求 · 错误 ${errors}` : tr`${requests} 次请求`)

/**
 * The board in words, from the same data the frame draws: each card's item, state, address, release
 * and traffic, and why previews are not shown when they are not; then the items switched off.
 */
function boardText(data: BoardData, requests: string): string {
  const minute = (at: number) => `${instant(at).slice(0, 10)} ${instant(at).slice(11, 16)}Z`
  const card = (c: BoardData['cards'][number]) =>
    [
      tr`${c.path}：${c.state.text}`,
      c.url ?? (c.site === null ? null : tr`站点 ${c.site}`),
      c.release === null ? null : tr`版本 ${c.release}`,
      c.requests === null ? null : c.errors ? tr`${requests} ${c.requests}，错误 ${c.errors}` : `${requests} ${c.requests}`,
      c.lastAccessAt === null ? null : tr`最近访问 ${minute(c.lastAccessAt)}`,
      c.spark === null ? null : tr`过去 24 小时每小时请求数 ${c.spark.join(' ')}`,
    ]
      .filter((part) => part !== null)
      .join(' · ')
  const on = data.cards.length === 0 ? [tr`暂无开关已开启的站点。`] : [...data.cards.map(card), ...(data.visible === null ? [] : [data.visible])]
  const off = data.off.length === 0 ? [] : [tr`开关已关闭：${data.off.map((o) => tr`${o.path}（${o.state.text}）`).join(tr`、`)}`]
  return [...on, ...off].join('\n')
}

/** The board, from every declared item as it stands; each switch is the kit's, as the plugin `plugin`'s page offers it. */
function boardBlock(plane: Plane, all: readonly Look<Seen>[], plugin: string): Block {
  const shown = all.filter((l) => l.status !== 'archived')
  const actions = Object.fromEntries(
    shown.flatMap((l) => {
      const action = switchAction(plugin, l)
      return action === null ? [] : [[l.thing.id, action]]
    }),
  )
  const data: BoardData = {
    cards: shown
      .filter((l) => l.thing.on)
      .map((l) => {
        const live = l.detail?.live ?? null
        return {
          key: l.thing.id,
          path: l.thing.path,
          site: l.site,
          url: l.status === 'published' ? l.url : null,
          state: STATUS[l.status],
          release: live?.release ?? null,
          releaseText: live?.release === undefined || live.release === null ? null : tr`版本 ${live.release}`,
          requests: live?.requests ?? null,
          errors: live?.errors ?? null,
          trafficText: trafficText(live?.requests ?? null, live?.errors ?? null),
          lastAccessAt: live?.lastAccessAt ?? null,
          spark: l.detail?.spark ?? null,
        }
      }),
    off: shown.filter((l) => !l.thing.on).map((l) => ({ key: l.thing.id, path: l.thing.path, state: STATUS[l.status] })),
    visible: plane.framed ? null : plane.visible,
    words: BOARD_WORDS,
  }
  return {
    kind: 'section',
    title: tr`站点`,
    note: plane.framed ? tr`开关已开启的站点各一张卡片，缩略图为已发布的页面，折线为过去 24 小时每小时请求数；开关已关闭的列在后面。` : tr`开关已开启的站点各一张卡片，地址在新标签页中打开；开关已关闭的列在后面。`,
    count: data.cards.length,
    blocks: [{ kind: 'custom', entry: 'board.html', height: data.cards.length > 0 ? 330 : 60, text: boardText(data, plane.requests), data, actions }],
    actions: [],
  }
}

/** The views of a target on `plane`, for the plugin `plugin`. */
export function viewOf(plane: Plane, plugin: string): TargetView<Seen> {
  return {
    mark: (l) => (l.detail?.takenBy ? { text: tr`名称已被占用`, tone: 'bad', tip: heldBy(l.detail.takenBy) } : null),
    fields: (l) => fields(plane, l, l.detail),
    item: (l) => itemBlocks(plane, l, l.detail),
    pages: { board: (all) => [boardBlock(plane, all, plugin)] },
    ...(plane.refresh === undefined ? {} : { refresh: plane.refresh }),
  }
}
