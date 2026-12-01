// The shell: the sidebar on the page's ground, the view in a rounded panel, the detail in a second
// one with a tab for each item open. It keeps no state of its own beyond what is open, which the
// address holds, and its widths; every view comes from the server, fetched again when the library
// changed, after an action, and every `refresh` seconds when its answer asks for that.
import type { Action, Block, Crumb, Link, PluginProblem, ViewDecl, ViewRequest, ViewResult } from '@pneuma-base/kernel'
import { LoaderCircle, Unplug } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { api, ApiError, type State, type Tone } from './api'
import { Blocks, sameLink } from './blocks'
import { ActionDialog, perform } from './chrome'
import { Resizer, TipLayer, usePresence } from './controls'
import { DetailPanel } from './detail'
import { BlockEnvContext, type BlockEnv, type Done } from './env'
import { Filters, headActions, HeadActions, LookTools, PathBar, ViewSwitch } from './page-head'
import { pageActions, Palette } from './palette'
import { PANEL, SIDE, useFileLook, usePrefs } from './prefs'
import { InlinePreview } from './preview'
import { MachineSettings } from './machine'
import { activate, back, closeAll, closeTab, follow, retop, shownOf, topOf, useRoute } from './route'
import { confirmInShell, IN_SHELL, type ShellCommand } from './shell'
import { entryOf, firstPage, navOrder, POLL_MS, Sidebar } from './sidebar'
import { localMoments } from './time'
import { Toaster, useToasts } from './toasts'
import { placed, SLOT, tr } from './tr'

type Load<T> = { data: T | null; failed: boolean }

/** How many answers the page keeps to show again at once, while it asks anew. */
const KEPT = 24

/**
 * Loads `load()` whenever `key` or `tick` changes, and again `every(answer)` seconds after an answer
 * that asks for it. The last answer for a key stays on screen while it is asked for again, so a
 * refresh never empties the page; another key shows nothing until its own answer comes, but another
 * page of the same view, whose key differs only in where its lists start, keeps the page it turned
 * from on screen, so the keyboard stays where it was.
 */
function useLoad<T>(key: string | null, tick: number, load: () => Promise<T>, every: (answer: T) => number | undefined = () => undefined): Load<T> {
  const kept = useRef(new Map<string, T>())
  const lastShown = useRef<{ key: string; data: T } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [, setAnswers] = useState(0)
  const [again, setAgain] = useState(0)
  const loader = useRef({ load, every })
  loader.current = { load, every }
  useEffect(() => {
    if (key === null) return
    let live = true
    let timer: number | undefined
    loader.current.load().then(
      (data) => {
        if (!live) return
        kept.current.delete(key)
        kept.current.set(key, data)
        for (const old of [...kept.current.keys()].slice(0, Math.max(0, kept.current.size - KEPT))) kept.current.delete(old)
        setFailed(null)
        setAnswers((n) => n + 1)
        const seconds = loader.current.every(data)
        if (seconds !== undefined) timer = window.setTimeout(() => setAgain((n) => n + 1), seconds * 1000)
      },
      () => live && setFailed(key),
    )
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [key, tick, again])
  const own = key === null ? null : (kept.current.get(key) ?? null)
  if (own !== null && key !== null) lastShown.current = { key, data: own }
  const turned = own === null && key !== null && lastShown.current !== null && unpaged(lastShown.current.key) === unpaged(key) ? lastShown.current.data : null
  return { data: own ?? turned, failed: key !== null && failed === key }
}

/** A view's key without where its lists start: the same for every page of it. */
const unpaged = (key: string) => {
  const [view, params] = JSON.parse(key) as [string, [string, string][]]
  return JSON.stringify([view, params.filter(([name]) => !/(^|\.)(after|back)$/.test(name))])
}

/** A view's own pace: the seconds its answer gave as `refresh`, for state from outside the library. */
const refreshOf = (r: ViewResult) => (r.outcome === 'shown' ? r.refresh : undefined)

/** The view's parameters with each filter's default filled in, and the sort last chosen on this page when none is asked for. */
function withDefaults(req: ViewRequest, decl: ViewDecl | undefined, sort: string | null = null): ViewRequest {
  const defaults = Object.fromEntries((decl?.filters ?? []).map((f) => [f.name, f.default]))
  return { view: req.view, params: { ...defaults, ...(sort === null ? {} : { sort }), ...req.params } }
}

/** The first table of a page whose rows stand for places: a list of files, which the page's head shows as a list or as icons. */
const filesTable = (blocks: readonly Block[]) => blocks.find((b): b is Extract<Block, { kind: 'table' }> => b.kind === 'table' && b.rows.some((r) => r.place !== undefined)) ?? null

/** A view's parameters without `preview`: the file shown in place of the page is the page's to draw, never the view's to answer. */
function withoutPreview(params: Record<string, string>): Record<string, string> {
  const { preview, ...rest } = params
  return preview === undefined ? params : rest
}

const keyOf = (req: ViewRequest | null) => (req === null ? null : JSON.stringify([req.view, Object.entries(req.params).sort()]))

/** The main panel never gets narrower than this while the sidebar can step aside. */
const MAIN_MIN = 520
/** The panel is at most this share of the window, and the main panel beside it no narrower than `MAIN_BESIDE`. */
const PANEL_SHARE = 2 / 3
const MAIN_BESIDE = 360
/** The folded sidebar; inside the Mac app it leaves room for the window's buttons above it. */
const RAIL = IN_SHELL ? 76 : 48

function useWindowWidth(): number {
  const [width, setWidth] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return width
}

function Problems({ problems }: { problems: PluginProblem[] }) {
  if (problems.length === 0) return null
  return (
    <div className="problems" role="alert">
      {problems.map((p, i) => (
        <p key={i}>{placed(tr`插件 ${SLOT} 出错：${p.message}`, <span className="font-mono">{p.plugin}</span>)}</p>
      ))}
    </div>
  )
}

/** Shown only when loading takes longer than a moment; the rows hold the place of what comes. */
function Loading() {
  return (
    <div className="loading" aria-hidden>
      <div className="skeleton h-5 w-40" />
      <div className="skeleton h-36" />
      <div className="skeleton h-5 w-64" />
    </div>
  )
}

/** A view's answer. Keyed by its page where it is used: what a block keeps (a section folded, an answer) belongs to that page, not to the place. */
function Shown({ result, failed }: { result: ViewResult | null; failed: boolean }) {
  if (result === null) return failed ? <p className="note" data-tone="bad">{tr`页面加载失败。`}</p> : <Loading />
  if (result.outcome === 'no-such-view') return <p className="note">{tr`页面不存在。`}</p>
  if (result.outcome === 'refused') return <p className="note" data-tone="bad">{result.text}</p>
  return (
    <>
      <Problems problems={result.problems} />
      <Blocks blocks={result.blocks} />
    </>
  )
}

function Unreachable() {
  return (
    <div className="screen" role="alert">
      <div className="empty max-w-[480px]">
        <span className="empty-icon">
          <Unplug strokeWidth={1.75} aria-hidden />
        </span>
        <p className="empty-title">{tr`无法连接服务`}</p>
        <p className="empty-hint flex items-center justify-center gap-1.5">
          <LoaderCircle className="spinner" strokeWidth={2} aria-hidden />
          {IN_SHELL ? tr`正在重新连接。` : tr`正在重试。服务由 pneuma-base view 启动；服务已停止时，请重新运行该命令。`}
        </p>
      </div>
    </div>
  )
}

function Denied() {
  return (
    <div className="screen" role="alert">
      <div className="empty max-w-[480px]">
        <p className="empty-title">{tr`URL 无效`}</p>
        <p className="empty-hint">{IN_SHELL ? tr`服务的 token 已更换。按 ⌘R 重新载入。` : tr`URL 中缺少 token，或服务的 token 已更换。请使用 pneuma-base view 输出的 URL 打开。`}</p>
      </div>
    </div>
  )
}

function InitScreen({ state, onInit }: { state: State; onInit(plugins: string[]): Promise<void> }) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(state.available.filter((p) => p.name === 'ledger' || p.selectedByDefault).map((p) => p.name)))
  const [busy, setBusy] = useState(false)
  return (
    <div className="screen">
      <div className="card init">
        <h1>{tr`此目录不是资料库`}</h1>
        <p className="init-dir">{state.dir}</p>
        <p className="init-about">{tr`初始化后，根目录新增资料库说明 PNEUMA-BASE.md 和 .pneuma-base/ 目录，现有内容保持不变。`}</p>
        {state.available.length > 0 ? (
          <fieldset>
            <legend>{tr`启用插件`}</legend>
            {state.available.map((p) => (
              <label key={p.name}>
                <input
                  type="checkbox"
                  className="check"
                  checked={chosen.has(p.name)}
                  onChange={(e) => {
                    const next = new Set(chosen)
                    if (e.target.checked) next.add(p.name)
                    else next.delete(p.name)
                    setChosen(next)
                  }}
                />
                <span>{p.title ?? p.name}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        <button
          type="button"
          className="btn btn-primary"
          aria-busy={busy || undefined}
          onClick={async () => {
            if (busy) return
            setBusy(true)
            await onInit([...chosen])
            setBusy(false)
          }}
        >
          {tr`初始化资料库`}
        </button>
      </div>
    </div>
  )
}

/** The action an owner command's refusal offers instead, such as disabling a plugin anyway when it refused. */
function offerOf(result: unknown): Action | null {
  const offer = (result as { offer?: unknown } | null)?.offer
  return typeof offer === 'object' && offer !== null && 'call' in offer ? (offer as Action) : null
}

/** A tab's name before its view was shown: the file of a `path`, else the view's title. */
const fallbackLabel = (req: ViewRequest, decl: ViewDecl | undefined) => req.params.path?.split('/').filter(Boolean).at(-1) ?? decl?.title ?? req.view

export function App() {
  const [tick, setTick] = useState(0)
  const [down, setDown] = useState(false)
  const [denied, setDenied] = useState(false)
  const [route, go] = useRoute()
  const [pending, setPending] = useState<{ id: number; action: Action; values: Record<string, string>; resolve(done: Done | null): void } | null>(null)
  const [palette, setPalette] = useState(false)
  const [changedAt, setChangedAt] = useState<Date | null>(null)
  const toasts = useToasts()
  const { busy, settle, report } = toasts
  const [prefs, setPrefs] = usePrefs()
  const [resizing, setResizing] = useState(false)
  const [keepSide, setKeepSide] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const width = useWindowWidth()
  const titles = useRef(new Map<string, string>())
  const asked = useRef(0)
  const refresh = useCallback(() => setTick((t) => t + 1), [])
  const cancel = useCallback(
    () =>
      setPending((p) => {
        p?.resolve(null)
        return null
      }),
    [],
  )
  const closePalette = useCallback(() => setPalette(false), [])

  // Ask every two seconds whether the library changed; refetch when it did or when the server is back.
  useEffect(() => {
    let last: string | null = null
    let wasDown = false
    const poll = async () => {
      try {
        const { rev } = await api.rev()
        if (last !== null && rev !== last) setChangedAt(new Date())
        if ((last !== null && rev !== last) || wasDown) refresh()
        last = rev
        wasDown = false
        setDown(false)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) setDenied(true)
        wasDown = true
        setDown(true)
      }
    }
    void poll()
    const timer = window.setInterval(poll, POLL_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  const state = useLoad('state', tick, api.state)
  const views = useMemo(() => state.data?.views ?? [], [state.data])
  const firstNav = firstPage(views)
  const current = route.main !== null && views.some((v) => v.id === route.main?.view) ? route.main : firstNav === null ? null : { view: firstNav, params: {} }
  const previewing = current?.params.preview ?? null
  const page = current === null || previewing === null ? current : { view: current.view, params: withoutPreview(current.params) }
  const decl = views.find((v) => v.id === current?.view)
  const [fileLook, setFileLook] = useFileLook(state.data?.library?.id ?? null, current?.view ?? null)
  const request = page === null ? null : withDefaults(page, decl, fileLook.sort)
  const shown = useLoad(keyOf(request), tick, () => api.view(request as ViewRequest), refreshOf)
  const top = shownOf(route)
  const detail = useLoad(keyOf(top), tick, () => api.view(top as ViewRequest), refreshOf)
  // The item opened in the panel or shown in place of the page is one the person has looked at.
  const opened = top?.view === 'item' ? (top.params.path ?? null) : previewing
  useEffect(() => {
    if (opened !== null) api.look(opened)
  }, [opened])
  const hasTabs = route.tabs.length > 0

  useEffect(() => {
    if (top && detail.data?.outcome === 'shown') titles.current.set(keyOf(top) as string, detail.data.title)
  }, [top, detail.data])

  // A page that names what its panel shows opens it, once each time the page is opened, when no panel
  // is open and the window has room for both without folding the sidebar.
  const arrival = useRef<{ key: string | null; settled: boolean }>({ key: null, settled: false })
  const mainKey = keyOf(request)
  const opens = shown.data?.outcome === 'shown' ? shown.data.open : undefined
  const panelRoom = (prefs.rail ? RAIL : prefs.side) + prefs.panel + MAIN_MIN + 24
  useEffect(() => {
    if (arrival.current.key !== mainKey) arrival.current = { key: mainKey, settled: false }
    if (arrival.current.settled || mainKey === null || shown.data === null) return
    arrival.current.settled = true
    // The window as it is now: a resize may not have reached the page's state yet.
    if (opens === undefined || hasTabs || window.innerWidth < panelRoom) return
    go((r) => follow(r, { view: opens.view, params: opens.params }, false), { replace: true })
  }, [mainKey, shown.data, opens, hasTabs, panelRoom, go])
  useEffect(() => setKeepSide(false), [hasTabs])

  // The sidebar steps aside to a rail when it would leave the main panel too narrow, unless asked to stay.
  const tight = width < prefs.side + (hasTabs ? prefs.panel : 0) + MAIN_MIN + 24
  const crowded = tight && !keepSide
  const rail = prefs.rail || crowded
  const panelMax = Math.max(PANEL.min, Math.min(Math.round(width * PANEL_SHARE), width - (rail ? RAIL : prefs.side) - MAIN_BESIDE))
  const panelWidth = Math.max(PANEL.min, Math.min(prefs.panel, panelMax))
  const toggleSide = useCallback(() => {
    if (prefs.rail) {
      setPrefs({ rail: false })
      setKeepSide(true)
    } else if (crowded) setKeepSide(true)
    else if (tight) setKeepSide(false)
    else setPrefs({ rail: true })
  }, [prefs.rail, crowded, tight, setPrefs])

  // A page of files: list or icons, and up to the folder above, from the app's menus or, in a browser, ⌘1, ⌘2 and ⌘↑.
  const trail = shown.data?.outcome === 'shown' ? shown.data.trail : undefined
  const onLinkRef = useRef<((link: Link) => void) | null>(null)
  const lookCommand = useCallback(
    (c: ShellCommand) => {
      if (c === 'list' || c === 'icons') setFileLook({ look: c })
      else if (c === 'up' && trail && trail.length > 1) onLinkRef.current?.((trail[trail.length - 2] as Crumb).link)
    },
    [setFileLook, trail],
  )
  useEffect(() => {
    if (!IN_SHELL) return
    const heard = (e: Event) => {
      const c = (e as CustomEvent<{ command?: ShellCommand }>).detail?.command
      if (c) lookCommand(c)
    }
    window.addEventListener('pneuma-shell', heard)
    return () => window.removeEventListener('pneuma-shell', heard)
  }, [lookCommand])

  // Escape closes the front tab; ⌘K opens the palette; ⌃⌘S folds the sidebar. A dialog or the palette takes Escape first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable]')
      if (!IN_SHELL && e.metaKey && !typing && (e.key === '1' || e.key === '2' || e.key === 'ArrowUp')) {
        e.preventDefault()
        lookCommand(e.key === '1' ? 'list' : e.key === '2' ? 'icons' : 'up')
      } else if (e.key === 'Escape') go((r) => closeTab(r, r.active))
      else if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (pending === null) setPalette((open) => !open)
      } else if (e.metaKey && e.ctrlKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        toggleSide()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, pending, toggleSide, lookCommand])

  const run = useCallback(
    async (action: Action, values: Record<string, string>, confirmed: boolean): Promise<Done> => {
      const id = busy(action.label)
      let done: Done
      try {
        const reply = await perform(action, values, confirmed, (progress, pass) => report(id, progress, () => void api.stop(pass).catch(() => undefined)))
        settle(id, reply.tone, reply.text, offerOf(reply.result))
        done = { tone: reply.tone, text: reply.text }
        // A deleted item's tabs in the panel have nothing left to show: they close.
        const { call } = action
        if (call.face === 'owner' && call.command === 'delete' && (reply.result as { outcome?: string } | null)?.outcome === 'done') {
          const gone = call.args.positional[0]
          go((r) => r.tabs.reduceRight((at, tab, i) => (topOf(tab).params.path === gone ? closeTab(at, i) : at), r))
        }
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        settle(id, 'bad', text)
        done = { tone: 'bad', text }
      }
      refresh()
      return done
    },
    [refresh, busy, settle, report, go],
  )

  const mainRef = useRef<HTMLElement | null>(null)
  // A panel link with the page under it lands on its row there, the one it names, else the one shown
  // selected: the row shows as the open one while the panel shows the link, and scrolls into view once.
  const [landed, setLanded] = useState<{ top: string | null; row: string | null; at: number } | null>(null)
  const toScroll = useRef(false)
  const landedHere = landed !== null && landed.top === keyOf(top) ? landed : null
  useEffect(() => {
    if (landed !== null && landedHere === null) setLanded(null)
  }, [landed, landedHere])
  useEffect(() => {
    if (!toScroll.current || landedHere === null) return
    const named = landedHere.row === null ? null : `[data-key="${CSS.escape(landedHere.row)}"]`
    const row = mainRef.current?.querySelector(named ?? '[data-key][aria-selected="true"], .feed-row[data-current]')
    if (!row) return
    row.scrollIntoView({ block: 'nearest' })
    toScroll.current = false
  }, [landedHere, shown.data])
  const onLink = useCallback(
    (link: Link, newTab = false, counterpart: Link | null = null) => {
      const req = { view: link.view, params: link.params }
      const over = link.target === 'panel' ? link.over : undefined
      if (over) {
        setLanded({ top: keyOf(req), row: over.row ?? null, at: Date.now() })
        toScroll.current = true
        go((r) => follow({ ...r, main: { view: over.view, params: over.params } }, req, newTab))
      } else if (link.target === 'main') {
        if (counterpart?.target === 'panel') mainRef.current?.focus({ preventScroll: true })
        go((r) => {
          if (counterpart?.target !== 'panel' || !sameLink(counterpart, shownOf(r))) return { ...r, main: req }
          const front = r.tabs[r.active]
          const remaining = front && front.length > 1 ? back(r) : closeTab(r, r.active)
          return { ...remaining, main: req }
        })
      } else if (counterpart?.target === 'main' && sameLink(counterpart, route.main)) {
        mainRef.current?.focus({ preventScroll: true })
      } else go((r) => follow(r, req, newTab))
    },
    [go, route.main],
  )
  onLinkRef.current = onLink
  // In the app, a question with nothing to fill in is the system's sheet.
  const onAction = useCallback(
    (action: Action, values: Record<string, string> = {}, filled = false, confirmed = false): Promise<Done | null> => {
      if (confirmed) return run(action, values, true)
      if (IN_SHELL && action.confirm !== null && action.inputs.length === 0) return confirmInShell(action.confirm, action.label, action.tone === 'danger').then((ok) => (ok ? run(action, values, true) : null))
      return (action.inputs.length > 0 && !filled) || action.confirm !== null ? new Promise((resolve) => setPending({ id: ++asked.current, action, values, resolve })) : run(action, values, false)
    },
    [run],
  )
  const selected = useCallback((link: Link | null) => link !== null && link.target === 'panel' && sameLink(link, top), [top])
  // A parameter set from a block, such as a folder chosen in a tree, changes the view the block is in.
  // The sort chosen on a page is remembered for the page, on this machine.
  const onMainParam = useCallback(
    (name: string, value: string) => {
      if (name === 'sort') setFileLook({ sort: value })
      if (page) go((r) => ({ ...r, main: { view: page.view, params: { ...page.params, [name]: value } } }))
    },
    [page, go, setFileLook],
  )
  // A file shown in place of the page: the page stays, hidden, and comes back where it was scrolled to.
  const scrolledTo = useRef(0)
  const pageRef = useRef(page)
  pageRef.current = page
  const previewingRef = useRef(previewing)
  previewingRef.current = previewing
  const preview = useCallback(
    (path: string) => {
      const at = pageRef.current
      if (at === null) return
      if (previewingRef.current === null) scrolledTo.current = mainRef.current?.scrollTop ?? 0
      go((r) => ({ ...r, main: { view: at.view, params: { ...at.params, preview: path } } }))
    },
    [go],
  )
  const closePreview = useCallback(() => {
    const at = pageRef.current
    if (at !== null) go((r) => ({ ...r, main: at }))
  }, [go])
  const shownInPlace = previewing !== null
  useLayoutEffect(() => {
    const main = mainRef.current
    if (main) main.scrollTop = shownInPlace ? 0 : scrolledTo.current
  }, [shownInPlace])
  const onPanelParam = useCallback((name: string, value: string) => top && go((r) => retop(r, { view: top.view, params: { ...top.params, [name]: value } })), [top, go])
  // The app opens a link it was given, from the menu bar panel, and says what a drop or its watcher did.
  const { push } = toasts
  useEffect(() => {
    if (!IN_SHELL) return
    const heard = (e: Event) => {
      const detail = (e as CustomEvent<{ link?: Link; notice?: { tone: Tone; text: string } }>).detail
      if (detail?.link) onLink(detail.link)
      if (detail?.notice) {
        push(detail.notice.tone, detail.notice.text)
        refresh()
      }
    }
    window.addEventListener('pneuma-shell', heard)
    return () => window.removeEventListener('pneuma-shell', heard)
  }, [onLink, push, refresh])
  const onPage = useCallback(
    (link: Link) => {
      const req = { view: link.view, params: link.params }
      if (link.target === 'main') go((r) => ({ ...r, main: req }))
      else go((r) => retop(r, req))
    },
    [go],
  )
  const root = state.data?.library?.root ?? null
  const env: BlockEnv = useMemo(
    () => ({
      tick, onLink, onAction, onParam: onMainParam, onPage, selected, preview, previewing, look: fileLook.look, where: 'page' as const, root,
      landed: landedHere?.row ? { key: landedHere.row, at: landedHere.at } : null,
    }),
    [tick, onLink, onAction, onMainParam, onPage, selected, preview, previewing, fileLook.look, root, landedHere],
  )
  const panelEnv: BlockEnv = useMemo(() => ({ ...env, onParam: onPanelParam, look: 'list' as const, where: 'panel' as const, landed: null }), [env, onPanelParam])
  const dialog = usePresence(pending, 200)
  const paletteShown = usePresence(palette ? true : null, 150)

  if (denied) return <Denied />
  if (state.data === null) return down || state.failed ? <Unreachable /> : null
  if (state.data.library === null) {
    return (
      <>
        <InitScreen
          state={state.data}
          onInit={async (plugins) => {
            try {
              const reply = await api.init(plugins)
              toasts.push(reply.tone, reply.text)
            } catch (error) {
              toasts.push('bad', error instanceof Error ? error.message : String(error))
            }
            refresh()
          }}
        />
        <Toaster toasts={toasts} />
      </>
    )
  }

  const data = state.data
  const result = shown.data?.outcome === 'shown' ? shown.data : null
  const placedTable = result ? filesTable(result.blocks) : null
  const groupOf = (v: (typeof views)[number]) => {
    const root = entryOf(views, v.id)[0]
    return root !== undefined && root.id !== v.id ? root.title : null
  }
  const entry = entryOf(views, current?.view ?? null)
  const detailShown = detail.data?.outcome === 'shown' ? detail.data : null
  const style = { '--side-w': `${prefs.side}px`, '--panel-w': `${panelWidth}px`, '--rail': `${RAIL}px` } as CSSProperties
  return (
    <BlockEnvContext.Provider value={env}>
      <div className="shell" data-side={rail ? 'rail' : 'full'} data-resizing={resizing || undefined} style={style}>
        <Sidebar
          state={data}
          current={current?.view ?? null}
          rail={rail}
          down={down}
          changedAt={changedAt}
          onSelect={(view) => go((r) => ({ ...r, main: { view, params: {} } }))}
          onSearch={() => setPalette(true)}
          onToggle={toggleSide}
        />
        {rail ? null : (
          <Resizer label={tr`侧边栏宽度`} className="resizer-side" value={prefs.side} min={SIDE.min} max={SIDE.max} initial={SIDE.initial} grows="right" onChange={(side) => setPrefs({ side })} onDrag={setResizing} />
        )}
        <div className="work">
          <main ref={mainRef} tabIndex={-1} className="main" data-scrolled={scrolled || undefined} data-previewing={shownInPlace || undefined} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}>
            {down ? (
              <div className="down" role="alert">
                <Unplug strokeWidth={2} aria-hidden />
                {tr`无法连接服务，正在重试。以下为最后一次加载的内容。`}
              </div>
            ) : null}
            {previewing !== null ? <InlinePreview path={previewing} onClose={closePreview} /> : null}
            <header className="page-head" data-drag hidden={shownInPlace}>
              {result?.trail && result.trail.length > 0 ? (
                <PathBar trail={result.trail} onGo={onLink} />
              ) : (
                <>
                  <h1>{result?.title ?? decl?.title ?? ''}</h1>
                  {result?.subtitle ? <p>{localMoments(result.subtitle)}</p> : null}
                </>
              )}
              <Filters decl={decl} answered={result?.filters} params={request?.params ?? {}} onChange={(name, value) => {
                if (!page) return
                const params = { ...page.params, [name]: value }
                delete params.after
                delete params.back
                go((r) => ({ ...r, main: { view: page.view, params } }))
              }} />
              <div className="page-tools">
                {placedTable ? <LookTools look={fileLook.look} sorted={placedTable.sorted} onLook={(look) => setFileLook({ look })} onSort={(sort) => onMainParam('sort', sort)} /> : null}
                {result ? <HeadActions actions={headActions(result.blocks)} /> : null}
                <ViewSwitch entry={entry} current={current?.view ?? ''} onSelect={(view) => go((r) => ({ ...r, main: { view, params: {} } }))} />
              </div>
            </header>
            <div className="page-body" hidden={shownInPlace}>
              <Problems problems={data.problems} />
              <Shown key={current?.view} result={shown.data} failed={shown.failed} />
              {current?.view === 'settings' && shown.data?.outcome === 'shown' ? <MachineSettings /> : null}
            </div>
          </main>
          {hasTabs ? (
            <div className="detail-col">
              <Resizer label={tr`详情面板宽度`} className="resizer-panel" value={panelWidth} min={PANEL.min} max={panelMax} initial={PANEL.initial} grows="left" onChange={(panel) => setPrefs({ panel })} onDrag={setResizing} />
              <DetailPanel
                tabs={route.tabs}
                active={route.active}
                labelOf={(req) => titles.current.get(keyOf(req) as string) ?? fallbackLabel(req, views.find((v) => v.id === req.view))}
                iconOf={(req) => views.find((v) => v.id === req.view)?.icon ?? 'file'}
                result={detail.data}
                actions={detailShown ? headActions(detailShown.blocks) : []}
                onActivate={(i) => go((r) => activate(r, i))}
                onClose={(i) => go((r) => closeTab(r, i))}
                onCloseAll={() => go(closeAll)}
                onBack={() => go(back)}
              >
                <BlockEnvContext.Provider value={panelEnv}>
                  <div className="blocks">
                    <Shown key={keyOf(top)} result={detail.data} failed={detail.failed} />
                  </div>
                </BlockEnvContext.Provider>
              </DetailPanel>
            </div>
          ) : null}
        </div>
      </div>
      {dialog.shown ? (
        <ActionDialog
          key={dialog.shown.id}
          action={dialog.shown.action}
          preset={dialog.shown.values}
          leaving={dialog.leaving}
          onCancel={cancel}
          onSubmit={(values) => {
            if (!pending) return
            const { action, resolve } = pending
            setPending(null)
            void run(action, values, action.confirm !== null).then(resolve)
          }}
        />
      ) : null}
      {paletteShown.shown ? (
        <Palette
          leaving={paletteShown.leaving}
          views={navOrder(views)}
          groupOf={groupOf}
          actions={result ? pageActions(result.blocks) : []}
          onClose={closePalette}
          onPage={(view) => go((r) => ({ ...r, main: { view, params: {} } }))}
          onOpen={(link) => onLink(link, true)}
          onAction={onAction}
        />
      ) : null}
      <Toaster toasts={toasts} onAction={onAction} />
      <TipLayer />
    </BlockEnvContext.Provider>
  )
}
