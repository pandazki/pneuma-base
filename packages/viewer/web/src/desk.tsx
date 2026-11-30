// The desktop panel: the desk page's blocks in the Mac app's panel on the desktop, drawn on the
// system's glass, so the page has no ground of its own. Its head is the library's name, which opens
// the main window, and the area that moves the panel. Then each section a plugin gives it: a table's
// rows as items, each opening its panel in the main window on a click and dragged out as a copy; a
// feed one line a row; any other block as a page draws it. Files dropped on the panel are the app's to
// put into the library. It asks the server again when the library changes, while it can be seen.
import type { Block, Link, TableRow, ViewResult } from '@pneuma-base/kernel'
import { AppWindow } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, type State } from './api'
import { BlockView } from './blocks'
import { CellView, Moment } from './cells'
import { BlockEnvContext, type BlockEnv } from './env'
import { ViewIcon } from './icons'
import { usePanelActions } from './panel-actions'
import { FeedView } from './pieces/feed'
import { tellShell } from './shell'
import { POLL_MS } from './sidebar'
import { nameOf } from './tray'
import { tr } from './tr'

const HOME: Link = { view: 'home', params: {}, target: 'main' }

/** A row of a table: its path with the folder grey, who brought or made it and how, and when it last changed. */
function DeskItem({ row }: { row: TableRow }) {
  const { path, origin, who, at } = row.cells
  const text = path?.text ?? row.key
  const cut = text.lastIndexOf('/') + 1
  const open = () => row.link && tellShell({ type: 'open', link: row.link })
  return (
    <li
      className="desk-item"
      role="link"
      tabIndex={0}
      data-tip={text}
      draggable={row.place !== undefined}
      onDragStart={(e) => {
        e.preventDefault()
        if (row.place) tellShell({ type: 'drag', paths: [row.place.path] })
      }}
      onClick={open}
      onKeyDown={(e) => e.key === 'Enter' && open()}
    >
      <ViewIcon name={path?.icon ?? 'file'} className="desk-item-icon" />
      <span className="desk-item-text">
        <span className="truncate desk-item-name">
          <span className="desk-item-dir">{text.slice(0, cut)}</span>
          {text.slice(cut)}
        </span>
        <span className="desk-item-sub">
          {who ? <CellView cell={who} /> : null}
          {origin?.text ? <span className="truncate">{origin.text}</span> : null}
        </span>
      </span>
      {at?.at ? (
        <span className="desk-item-at">
          <Moment at={at.at} />
        </span>
      ) : null}
    </li>
  )
}

function DeskBlock({ block }: { block: Block }) {
  if (block.kind === 'table') {
    if (block.rows.length === 0) return <p className="desk-empty">{block.empty}</p>
    return (
      <ul className="desk-items">
        {block.rows.map((row) => (
          <DeskItem key={row.key} row={row} />
        ))}
      </ul>
    )
  }
  if (block.kind === 'feed') return <FeedView block={block} dense />
  return <BlockView block={block} />
}

export function Desk() {
  const [tick, setTick] = useState(0)
  const [state, setState] = useState<State | null>(null)
  const [desk, setDesk] = useState<ViewResult | null>(null)
  const [down, setDown] = useState(false)
  const refresh = useCallback(() => setTick((t) => t + 1), [])
  const actions = usePanelActions(refresh)

  // The library changed, or the panel can be seen again after windows covered it: ask anew.
  useEffect(() => {
    let last: string | null = null
    const poll = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const { rev } = await api.rev()
        if (last !== null && rev !== last) refresh()
        last = rev
        setDown(false)
      } catch {
        setDown(true)
      }
    }
    const seen = () => document.visibilityState === 'visible' && refresh()
    document.addEventListener('visibilitychange', seen)
    const timer = window.setInterval(poll, POLL_MS)
    return () => {
      document.removeEventListener('visibilitychange', seen)
      window.clearInterval(timer)
    }
  }, [refresh])

  useEffect(() => {
    let live = true
    Promise.all([api.state(), api.view({ view: 'desk', params: {} })]).then(
      ([s, d]) => {
        if (!live) return
        setState(s)
        setDesk(d)
        setDown(false)
      },
      () => live && setDown(true),
    )
    return () => {
      live = false
    }
  }, [tick])

  const env: BlockEnv = useMemo(
    () => ({
      tick,
      onLink: (link: Link) => tellShell({ type: 'open', link }),
      onAction: actions.onAction,
      onParam: () => undefined,
      onPage: (link: Link) => tellShell({ type: 'open', link }),
      selected: () => false,
      look: 'list' as const,
      root: null,
    }),
    [tick, actions.onAction],
  )
  const blocks = desk?.outcome === 'shown' ? desk.blocks : []
  const openHome = () => tellShell({ type: 'open', link: HOME })

  return (
    <BlockEnvContext.Provider value={env}>
      <div className="desk">
        <header className="desk-head" data-drag>
          <span role="link" tabIndex={0} className="desk-library" onClick={openHome} onKeyDown={(e) => e.key === 'Enter' && openHome()} data-tip={tr`打开主窗口`}>
            <span className="truncate">{nameOf(state)}</span>
          </span>
          <button type="button" className="icon-btn desk-open" aria-label={tr`打开主窗口`} data-tip={tr`打开主窗口`} onClick={() => tellShell({ type: 'open' })}>
            <AppWindow strokeWidth={1.75} aria-hidden />
          </button>
        </header>
        <div className="desk-body">
          {down ? (
            <p className="desk-empty" role="alert">
              {tr`无法连接服务，正在重新连接。`}
            </p>
          ) : null}
          {blocks.map((block, i) =>
            block.kind === 'section' ? (
              <section key={i} className="desk-part" aria-label={block.title}>
                <h2 className="desk-title">{block.title}</h2>
                {block.blocks.map((b, j) => (
                  <DeskBlock key={j} block={b} />
                ))}
              </section>
            ) : (
              <DeskBlock key={i} block={block} />
            ),
          )}
        </div>
        <p className="desk-foot">{tr`拖到此处的文件记为我导入`}</p>
      </div>
      {actions.view}
    </BlockEnvContext.Provider>
  )
}
