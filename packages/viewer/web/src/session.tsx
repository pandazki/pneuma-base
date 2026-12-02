// Going back into the conversation that made something, and starting one with it. The pill opens the
// work's session in its client; its chevron lists the clients, each with its mark, the one it opens in
// checked, and choosing one opens it there and keeps it for that kind of work. A new session is a
// dialog: the client, and a task to give it. The settings page sets the default client (machine.tsx).
// Every decision about processes stays with the owner service.
import type { Action } from '@pneuma-base/kernel'
import { AppWindow, ChevronDown, MessageSquarePlus, MessageSquareReply, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAgentIcon } from './agents'
import { api } from './api'
import { Layer } from './chrome'
import { Menu, Select, usePresence, type MenuEntry } from './controls'
import { useEnv } from './env'
import { tr } from './tr'

type Option = { id: string; label: string; available: boolean; reason?: string; delivery?: 'draft' | 'send' }
type Selection = { paths: string[]; tokens?: string[] }
/** The clients a work, or a new session, can open in; `preferred`, the one it opens in; `saved`, the machine's default when one is set. */
type Clients = { options: Option[]; preferred: string | null; saved: string | null; reason: string }

const isOption = (o: unknown): o is Option =>
  typeof o === 'object' && o !== null && 'id' in o && typeof o.id === 'string' && 'label' in o && typeof o.label === 'string' && 'available' in o && typeof o.available === 'boolean' && (!('reason' in o) || o.reason === undefined || typeof o.reason === 'string')
function parseClients(value: unknown): Clients | null {
  if (typeof value !== 'object' || value === null || !('data' in value)) return null
  const data = value.data
  if (typeof data !== 'object' || data === null || !('options' in data) || !Array.isArray(data.options)) return null
  const text = (key: string) => (key in data && typeof (data as Record<string, unknown>)[key] === 'string' ? ((data as Record<string, unknown>)[key] as string) : null)
  return { options: data.options.filter(isOption), preferred: text('preferred'), saved: text('saved'), reason: text('reason') ?? '' }
}

const call = (command: string, flags: Record<string, string[] | true>) => api.call({ face: 'owner', command, args: { positional: [], flags } }, false)

/** The clients, asked once wanted and again by `load(true)`; null until they come. */
export function useClients(source?: string): [Clients | null, (again?: boolean) => void] {
  const [clients, setClients] = useState<Clients | null>(null)
  const asked = useRef(false)
  const load = useCallback(
    (again = false) => {
      if (asked.current && !again) return
      asked.current = true
      void call('session options', source ? { source: [source] } : {}).then(
        (reply) => setClients(parseClients(reply.result) ?? { options: [], preferred: null, saved: null, reason: reply.text }),
        (error: unknown) => setClients({ options: [], preferred: null, saved: null, reason: String(error) }),
      )
    },
    [source],
  )
  return [clients, load]
}

/** A client's mark: its product's icon in one colour, else a window. */
export function ClientMark({ label }: { label: string }) {
  const svg = useAgentIcon(label)
  return svg ? <span className="menu-logo" aria-hidden dangerouslySetInnerHTML={{ __html: svg }} /> : <AppWindow strokeWidth={1.75} aria-hidden />
}

/** What a client cannot do now, or that it takes the context as a draft to send. */
export const hintOf = (o: Option): string | undefined => (!o.available ? o.reason : o.delivery === 'draft' ? tr`作为草稿交给客户端` : undefined)

/** Opening the work `source` again, in `target` or the client it opens in; each press is a request of its own. */
const resumeAction = (source: string, target?: Option): Action => ({
  label: target ? tr`在 ${target.label} 中恢复会话` : tr`恢复会话`,
  tone: 'default',
  confirm: null,
  inputs: [],
  call: { face: 'owner', command: 'session resume', args: { positional: [], flags: { source: [source], ...(target ? { target: [target.id] } : {}), request: [crypto.randomUUID()] } } },
})

/** The conversation that made something: the pill opens it, its chevron lists where else it can, and a new session with it. */
export function SessionButton({ source }: { source: string }) {
  const env = useEnv()
  const [clients, load] = useClients(source)
  const [rebuilding, setRebuilding] = useState(false)
  const resume = (target?: Option) => void env.onAction(resumeAction(source, target), {}, true)
  const pick = async (o: Option) => {
    // The client chosen is the one this kind of work opens in from now on, the pill's own.
    await call('session default', { source: [source], target: [o.id] }).catch(() => undefined)
    load(true)
    resume(o)
  }
  const entries: MenuEntry[] = [
    ...(clients?.options ?? []).map((o) => ({ label: o.label, icon: <ClientMark label={o.label} />, ...(hintOf(o) ? { hint: hintOf(o) } : {}), disabled: !o.available, checked: o.id === clients?.preferred, onSelect: () => void pick(o) })),
    ...(clients?.options.length ? ['separator' as const] : []),
    ...(clients ? [{ label: tr`在新会话中重建…`, icon: <MessageSquarePlus strokeWidth={1.75} aria-hidden />, onSelect: () => setRebuilding(true) }] : []),
  ]
  return (
    // A row that opens on a click leaves alone what is clicked here, the menu included.
    <span className="reopen-wrap" onClick={(e) => e.stopPropagation()}>
      <Menu
        label={tr`打开方式`}
        align="end"
        head={clients === null ? tr`正在检查客户端…` : clients.reason || tr`打开方式`}
        entries={entries}
        trigger={({ ref, open, toggle, onKeyDown }) => (
          <span className="reopen" onPointerEnter={() => load()}>
            <button type="button" className="reopen-main" title={tr`恢复会话`} onClick={() => resume()}>
              <MessageSquareReply strokeWidth={1.75} aria-hidden />
              <span>{tr`恢复会话`}</span>
            </button>
            <button
              ref={ref}
              type="button"
              className="reopen-more"
              aria-label={tr`选择打开方式`}
              title={tr`选择打开方式`}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => {
                load()
                toggle()
              }}
              onKeyDown={(e) => {
                load()
                onKeyDown(e)
              }}
            >
              <ChevronDown strokeWidth={2} aria-hidden />
            </button>
          </span>
        )}
      />
      {rebuilding ? <NewSession source={source} onClose={() => setRebuilding(false)} /> : null}
    </span>
  )
}

/**
 * A new session as a dialog: the client it starts in and, if any, a task. With `source`, the material of
 * the work it rebuilds; with `selection`, the items chosen in the library.
 */
export function NewSession({ source, selection, onClose }: { source?: string; selection?: Selection; onClose(): void }) {
  const env = useEnv()
  const [clients, load] = useClients()
  const [target, setTarget] = useState<string | null>(null)
  const [task, setTask] = useState('')
  const [open, setOpen] = useState(true)
  const shown = usePresence(open ? true : null, 160)
  useEffect(() => load(), [load])
  useEffect(() => {
    if (!shown.shown) onClose()
  }, [shown.shown, onClose])
  const chosen = target ?? clients?.preferred ?? ''
  const title = selection ? tr`用选中的 ${selection.paths.length} 个条目新建会话` : tr`在新会话中重建`
  const start = () => {
    const option = clients?.options.find((o) => o.id === chosen)
    if (!option?.available) return
    const action: Action = {
      label: tr`开始会话`,
      tone: 'default',
      confirm: null,
      inputs: [],
      call: {
        face: 'owner',
        command: 'session new',
        args: {
          positional: [],
          flags: { paths: selection?.paths ?? [], ...(selection?.tokens ? { tokens: selection.tokens } : {}), target: [option.id], ...(task.trim() ? { task: [task.trim()] } : {}), ...(source ? { source: [source] } : {}), request: [crypto.randomUUID()] },
        },
      },
    }
    setOpen(false)
    void env.onAction(action, {}, true)
  }
  return (
    <Layer leaving={shown.leaving} onDismiss={() => setOpen(false)}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          start()
        }}
      >
        <div className="dialog-head">
          <div>
            <h2>{title}</h2>
            {selection?.paths.length ? <p className="session-paths">{selection.paths.join(tr`、`)}</p> : null}
          </div>
          <button type="button" className="icon-btn" aria-label={tr`关闭`} data-tip={tr`关闭`} onClick={() => setOpen(false)}>
            <X strokeWidth={2} aria-hidden />
          </button>
        </div>
        <div className="dialog-body">
          <div className="form-field">
            <span className="form-label">{tr`客户端`}</span>
            <Select
              label={tr`客户端`}
              className="session-client"
              placeholder={clients === null ? tr`正在检查客户端…` : tr`选择客户端`}
              options={(clients?.options ?? []).map((o) => ({ value: o.id, label: o.label, icon: <ClientMark label={o.label} />, ...(hintOf(o) ? { hint: hintOf(o) } : {}), disabled: !o.available }))}
              value={chosen}
              onChange={setTarget}
            />
            {clients && clients.options.length === 0 ? <span className="form-hint">{clients.reason}</span> : null}
          </div>
          <div className="form-field">
            <label className="form-label" htmlFor="session-task">
              {tr`任务（可选）`}
            </label>
            <input id="session-task" className="field" autoFocus value={task} onChange={(e) => setTask(e.target.value)} />
          </div>
        </div>
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            {tr`取消`}
          </button>
          <button type="submit" className="btn btn-primary" disabled={!clients?.options.some((o) => o.id === chosen && o.available)}>
            {tr`开始会话`}
          </button>
        </div>
      </form>
    </Layer>
  )
}
