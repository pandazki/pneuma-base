// What happened, in groups under a heading such as a day or a scene; a heading with a link opens what
// it names. A row is who (the mark, its name and grant in its tooltip), what, and when. When the row
// comes in parts, what is the act as an icon and the item as its name, the folder grey beside it (or
// what it is about, said whole), and under it the note its actor wrote; else it is the row's sentence,
// with a grey line of whose act it was when the mark does not say it (one the owner approved, one only
// seen) and the row's cells but those in their usual state. The whole sentence is the row's tooltip.
// The feed's moments read one way (time.ts `feedMoments`). A folder or a moment the row above already
// showed is not shown again. The moment stands in a column at the left; where the feed is narrow, it
// opens the grey line instead. `dense`, for the menu bar panel: one line a row, the moment at its
// right. A row with a link opens it on a click or Enter, in a tab of its own with ⌘. At its right, one
// quiet action, or a grey word saying how it ended.
import type { Block, FeedAct, FeedGroup, FeedRow, Link, OwnerVia } from '@pneuma-base/kernel'
import {
  Archive,
  ArchiveRestore,
  ArrowDownToLine,
  ArrowUpFromLine,
  Ban,
  ChevronRight,
  CircleX,
  ClipboardPaste,
  Eye,
  EyeOff,
  Flag,
  FolderInput,
  FolderPlus,
  KeyRound,
  Link2,
  MessageCircleQuestion,
  MessageSquareText,
  PackageMinus,
  PackagePlus,
  Pencil,
  Play,
  Plug,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Unplug,
  Upload,
  type LucideIcon,
} from 'lucide-react'
import { createContext, useContext, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { ActionButton } from '../actions'
import { CellView, wantsTab } from '../cells'
import { SessionButton } from '../session'
import { useEnv } from '../env'
import { feedMoments, fullTime, useNow } from '../time'
import { TileArt } from '../files'
import { ViewIcon } from '../icons'
import { ActorBadge } from './actor'
import { Pager, turns } from './pager'
import { tr } from '../tr'

type Feed = Extract<Block, { kind: 'feed' }>

/** The words for whose act a row was; an agent's own and the owner's own say nothing more than the mark. */
const WHOSE: Record<NonNullable<FeedRow['whose']>, string | null> = { agent: null, owner: null, approved: tr`所有者批准`, observed: tr`检测到` }

/** Each kind of act as the icon a row shows, and its word for a screen reader. */
const ACTS: Record<FeedAct, { icon: LucideIcon; word: string }> = {
  created: { icon: FolderPlus, word: tr`初始化` },
  on: { icon: ToggleRight, word: tr`启用` },
  off: { icon: ToggleLeft, word: tr`停用` },
  connected: { icon: Plug, word: tr`连接` },
  disconnected: { icon: Unplug, word: tr`断开连接` },
  granted: { icon: KeyRound, word: tr`新建授权` },
  revoked: { icon: Ban, word: tr`撤销` },
  installed: { icon: PackagePlus, word: tr`安装` },
  uninstalled: { icon: PackageMinus, word: tr`卸载` },
  set: { icon: SlidersHorizontal, word: tr`设为` },
  synced: { icon: RefreshCw, word: tr`同步` },
  exported: { icon: ArrowUpFromLine, word: tr`导出` },
  declined: { icon: CircleX, word: tr`拒绝` },
  hidden: { icon: EyeOff, word: tr`忽略` },
  shown: { icon: Eye, word: tr`取消忽略` },
  generated: { icon: Sparkles, word: tr`生成` },
  imported: { icon: ArrowDownToLine, word: tr`导入` },
  changed: { icon: Pencil, word: tr`修改` },
  moved: { icon: FolderInput, word: tr`移动` },
  archived: { icon: Archive, word: tr`归档` },
  restored: { icon: ArchiveRestore, word: tr`取消归档` },
  note: { icon: MessageSquareText, word: tr`备注` },
  decision: { icon: Flag, word: tr`决策` },
  task: { icon: Play, word: tr`任务` },
  basis: { icon: Link2, word: tr`补充依据` },
  removed: { icon: Trash2, word: tr`清除` },
  command: { icon: Terminal, word: tr`执行` },
  request: { icon: MessageCircleQuestion, word: tr`请求` },
}

/** How the owner brought an item, as their button draws it. */
const VIAS: Record<OwnerVia, { icon: LucideIcon; word: string }> = {
  upload: { icon: Upload, word: tr`上传` },
  paste: { icon: ClipboardPaste, word: tr`粘贴` },
  clipboard: { icon: ClipboardPaste, word: tr`粘贴` },
}

/**
 * The icon of a row's act: what the owner did, for their imports how they brought the item (an item of a
 * kind a plugin presents, such as a link, by that kind's icon); any other act by its own.
 */
function actIcon(row: FeedRow, act: { icon: LucideIcon; word: string }): ReactNode {
  const drawn = (Icon: LucideIcon, word: string) => <Icon className="feed-act" strokeWidth={1.75} role="img" aria-label={word} />
  const owner = typeof row.actor !== 'string' && row.actor.kind === 'owner'
  if (!owner || row.act !== 'imported') return drawn(act.icon, act.word)
  if (row.via) return drawn(VIAS[row.via].icon, VIAS[row.via].word)
  if (row.icon)
    return (
      <span className="feed-act" role="img" aria-label={act.word}>
        <ViewIcon name={row.icon} />
      </span>
    )
  return drawn(Upload, act.word)
}

/** The row of the feed shown as the one open in the panel: the one last opened from it, else the first whose link is open. */
const Current = createContext<{ key: string | null; choose(key: string): void }>({ key: null, choose: () => {} })

/** What following a link takes from a click or a key: a tab of its own with ⌘ or Ctrl, or the middle button. */
function useOpen(link: Link | null | undefined) {
  const { onLink } = useEnv()
  if (!link) return null
  return {
    onClick: (e: MouseEvent) => {
      e.stopPropagation()
      onLink(link, wantsTab(e))
    },
    onAuxClick: (e: MouseEvent) => {
      if (e.button !== 1) return
      e.stopPropagation()
      onLink(link, true)
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return
      e.preventDefault()
      onLink(link, wantsTab(e))
    },
  }
}

function Head({ group }: { group: FeedGroup }) {
  const open = useOpen(group.link)
  const inner = (
    <>
      <span className="feed-head-title">{group.title}</span>
      {group.count !== null && (group.count > 1 || !group.link) ? <span className="feed-count">{group.count}</span> : null}
    </>
  )
  return (
    <h4 className="feed-head">
      {open ? (
        <button type="button" onClick={open.onClick} onAuxClick={open.onAuxClick}>
          {inner}
          <ChevronRight className="feed-head-chev" strokeWidth={2} aria-hidden />
        </button>
      ) : (
        <span>{inner}</span>
      )}
      {group.sessionSource ? <SessionButton source={group.sessionSource} /> : null}
    </h4>
  )
}

/** The folder of a library path, '' at the root, and its last part; an address, such as an act's object, is one name without its scheme. */
const split = (path: string) => {
  const scheme = path.indexOf('://')
  if (scheme >= 0) return { folder: '', name: path.slice(scheme + 3) }
  const cut = path.lastIndexOf('/')
  return { folder: cut < 0 ? '' : path.slice(0, cut), name: cut < 0 ? path : path.slice(cut + 1) }
}

/** Acts whose words are the point: on one line their note stands in the folder's place. */
const SPOKEN: ReadonlySet<FeedAct> = new Set(['note', 'decision'])

/** What a row says in its first line: the act and the item, else the note, else its sentence; on one line, a note or a decision's words in grey. */
function Line({ row, folder, dense }: { row: FeedRow; folder: string | null; dense: boolean }) {
  const act = row.act ? ACTS[row.act] : null
  if (!act) return <>{row.text}</>
  const item = row.path !== undefined ? { ...split(row.path), ...(row.title === undefined ? {} : { name: row.title }) } : row.name !== undefined ? { folder: '', name: row.name } : null
  const grey = noteInPlace(row, dense) ? row.note : folder
  return (
    <>
      {actIcon(row, act)}
      {item ? (
        <>
          <span className="feed-name">{item.name}</span>
          {grey ? <span className="feed-folder">{grey}</span> : null}
        </>
      ) : (
        <span className="feed-name" data-said="">
          {row.note ?? row.text}
        </span>
      )}
    </>
  )
}

/** Whether a row on one line shows its note where its folder would be. */
const noteInPlace = (row: FeedRow, dense: boolean) => dense && row.act !== undefined && SPOKEN.has(row.act) && row.note !== undefined

/** The feed's moments, as `feedMoments` says them, by row. */
type Moments = ReadonlyMap<FeedRow, string>

/** What the rows of one group show of their folders and moments: each only where it differs from the row above. */
function said(rows: FeedRow[], moments: Moments, dense: boolean): { folder: string | null; moment: string | null }[] {
  let folder: string | null = null
  let moment: string | null = null
  return rows.map((row) => {
    const own = row.act && row.path !== undefined && !noteInPlace(row, dense) ? split(row.path).folder : null
    const shown = own !== null && own !== '' && own !== folder ? own : null
    if (own !== null) folder = own
    const at = moments.get(row) ?? null
    const fresh = at !== moment ? at : null
    moment = at
    return { folder: shown, moment: fresh }
  })
}

/** A row's moment as the feed says it, the whole of it on hover. */
const When = ({ row, text }: { row: FeedRow; text: string }) => (
  <time dateTime={row.at} title={fullTime(row.at)} className="tabular-nums">
    {text}
  </time>
)

function Row({ row, folder, moment, dense }: { row: FeedRow; folder: string | null; moment: string | null; dense: boolean }) {
  const shown = useContext(Current)
  const followed = useOpen(row.link)
  const open = followed && {
    ...followed,
    onClick: (e: MouseEvent) => {
      shown.choose(row.key)
      followed.onClick(e)
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') shown.choose(row.key)
      followed.onKeyDown(e)
    },
  }
  const whose = row.whose ? WHOSE[row.whose] : null
  const current = shown.key === row.key
  const parts = row.act !== undefined
  const about = row.path !== undefined || row.name !== undefined
  // With parts, the note is the second line in place of the cells, which stay in the tooltip; a note that is the first line is not said twice.
  const note = parts && about ? (row.note ?? null) : null
  const cells = row.meta.filter((cell) => cell.normal !== true)
  const drawn = note !== null || (parts && !about && row.note !== undefined) ? [] : cells
  const tip = [row.text, ...(drawn === cells ? [] : cells.map((c) => c.text))].join('\n')
  const source = row.meta.find((c) => c.sessionSource !== undefined)?.sessionSource
  const line = open ? (
    <span role="link" tabIndex={0} className="feed-line" aria-current={current || undefined} onKeyDown={open.onKeyDown} title={tip}>
      <Line row={row} folder={folder} dense={dense} />
    </span>
  ) : (
    <span className="feed-line" title={tip}>
      <Line row={row} folder={folder} dense={dense} />
    </span>
  )
  if (dense)
    return (
      <li className="feed-row" data-key={row.key} data-dense="" data-link={open ? '' : undefined} onClick={open?.onClick} onAuxClick={open?.onAuxClick}>
        <ActorBadge actor={row.actor} size={18} titled />
        <div className="feed-main">{line}</div>
        <span className="feed-time">{moment !== null ? <When row={row} text={moment} /> : null}</span>
      </li>
    )
  return (
    <li className="feed-row" data-key={row.key} data-link={open ? '' : undefined} data-current={current || undefined} onClick={open?.onClick} onAuxClick={open?.onAuxClick}>
      <span className="feed-time">{moment !== null ? <When row={row} text={moment} /> : null}</span>
      <ActorBadge actor={row.actor} size={24} titled />
      <span className="feed-thumb" aria-hidden>
        {row.place ? <TileArt place={row.place} icon={row.icon} /> : null}
      </span>
      <div className="feed-main">
        {line}
        <span className="feed-meta">
          {moment !== null ? (
            <span className="feed-meta-time">
              <When row={row} text={moment} />
            </span>
          ) : null}
          {whose ? (
            <span className="feed-whose" data-whose={row.whose}>
              {whose}
            </span>
          ) : null}
          {note !== null ? <span className="feed-cell feed-note">{note}</span> : null}
          {drawn.map((cell, i) => (
            <span key={i} className="feed-cell">
              <CellView cell={cell} />
            </span>
          ))}
        </span>
      </div>
      {row.action ? (
        <div className="feed-end">
          <ActionButton action={row.action} small />
        </div>
      ) : row.settled ? (
        <div className="feed-end">
          <span className="tag">{row.settled}</span>
        </div>
      ) : source && drawn !== cells ? (
        <div className="feed-end feed-hover">
          <SessionButton source={source} />
        </div>
      ) : null}
    </li>
  )
}

function Rows({ rows, moments, dense }: { rows: FeedRow[]; moments: Moments; dense: boolean }) {
  const shown = said(rows, moments, dense)
  return (
    <ul className="feed-rows">
      {rows.map((row, i) => (
        <Row key={row.key} row={row} folder={shown[i]?.folder ?? null} moment={shown[i]?.moment ?? null} dense={dense} />
      ))}
    </ul>
  )
}

/** How many rows a group holds: its own and those of the groups under it. */
const rowsIn = (group: FeedGroup): number => group.rows.length + (group.groups ?? []).reduce((n, g) => n + rowsIn(g), 0)

/** Every row of the groups in the order shown, with whether a day heads it. */
const ordered = (groups: readonly FeedGroup[], day = false): { row: FeedRow; day: boolean }[] =>
  groups.flatMap((g) => [...g.rows.map((row) => ({ row, day: day || g.day === true })), ...ordered(g.groups ?? [], day || g.day === true)])

/** A group with a heading is a region of the page by that name; one with groups under it, such as a day of scenes, heads them. */
function Group({ group, moments, dense }: { group: FeedGroup; moments: Moments; dense: boolean }) {
  const inner = group.groups ? group.groups.map((g, i) => <Group key={`${g.title}-${i}`} group={g} moments={moments} dense={dense} />) : <Rows rows={group.rows} moments={moments} dense={dense} />
  if (group.title === '') return <div className="feed-group">{inner}</div>
  return (
    <section className="feed-group" aria-label={group.title} data-outer={group.groups ? '' : undefined}>
      <Head group={group} />
      {inner}
    </section>
  )
}

export function FeedView({ block, dense = false }: { block: Feed; dense?: boolean }) {
  const now = useNow()
  const { selected, landed } = useEnv()
  const [chosen, setChosen] = useState<{ key: string; at: number } | null>(null)
  const choose = (key: string) => setChosen({ key, at: Date.now() })
  if (block.groups.every((g) => rowsIn(g) === 0)) return <p className="feed-empty">{block.empty}</p>
  const rows = ordered(block.groups)
  const texts = feedMoments(rows.map(({ row, day }) => ({ at: row.at, day })), now)
  const moments: Moments = new Map(rows.map(({ row }, i) => [row, texts[i] ?? row.at]))
  const open = rows.filter(({ row }) => selected(row.link)).map(({ row }) => row.key)
  // The row chosen here, or the one a link from outside named, whichever came last; else the first open one.
  const named = [chosen, landed].filter((n): n is { key: string; at: number } => n != null && open.includes(n.key)).sort((a, b) => b.at - a.at)[0]
  const current = named?.key ?? open[0] ?? null
  return (
    <Current.Provider value={{ key: current, choose }}>
      <div className="feed" data-dense={dense || undefined}>
        {block.groups.map((group, i) => (
          <Group key={`${group.title}-${i}`} group={group} moments={moments} dense={dense} />
        ))}
        {turns(block.page) ? (
          <div className="feed-pager">
            <Pager page={block.page} />
          </div>
        ) : null}
      </div>
    </Current.Provider>
  )
}
