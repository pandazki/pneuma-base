import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, MessageSquareReply } from 'lucide-react'
import { tr } from './tr'
import { api } from './api'

type Option = { id: string; label: string; available: boolean; reason?: string; delivery?: 'draft' | 'send' }
type Selection = { paths: string[]; tokens?: string[]; source?: string }

type Options = { options: Option[]; preferred: string | null; reason: string }
function parseOptions(value: unknown): Options | null {
  if (typeof value !== 'object' || value === null || !('data' in value)) return null
  const data = value.data
  if (typeof data !== 'object' || data === null || !('options' in data) || !Array.isArray(data.options)) return null
  const options = data.options.filter((o: unknown): o is Option => typeof o === 'object' && o !== null && 'id' in o && typeof o.id === 'string' && 'label' in o && typeof o.label === 'string' && 'available' in o && typeof o.available === 'boolean' && (!('reason' in o) || o.reason === undefined || typeof o.reason === 'string'))
  return { options, reason: 'reason' in data && typeof data.reason === 'string' ? data.reason : '', preferred: 'preferred' in data && typeof data.preferred === 'string' ? data.preferred : null }
}
const requestId = () => crypto.randomUUID()
const call = (command: string, flags: Record<string, string[] | true>) => api.call({ face: 'owner', command, args: { positional: [], flags } }, false)

/** All process decisions remain with the owner service. */
export function SessionPanel({ source, selection, settings = false, initialStatus = '', onClose }: { source?: string; selection?: Selection; settings?: boolean; initialStatus?: string; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeButton.current?.focus() }, [])
  const [mode, setMode] = useState<'resume' | 'new' | 'settings'>(settings ? 'settings' : selection ? 'new' : 'resume')
  const [options, setOptions] = useState<Option[]>([])
  const [target, setTarget] = useState('')
  const [task, setTask] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [adapters, setAdapters] = useState<string[] | null>(null)
  const [reload, setReload] = useState(0)
  const request = useRef(requestId())
  const pending = useRef(false)
  useEffect(() => {
    let live = true
    const previous = mode === 'resume' ? initialStatus : ''
    setStatus(previous || tr`正在检查客户端…`)
    if (mode === 'settings') void call('plugin list', {}).then(reply => {
      const result = reply.result
      if (!live || typeof result !== 'object' || !result || !('data' in result)) return
      const data = result.data
      if (data && typeof data === 'object' && 'plugins' in data && Array.isArray(data.plugins)) {
        setAdapters(data.plugins.flatMap((plugin: unknown) => plugin && typeof plugin === 'object' && 'name' in plugin && typeof plugin.name === 'string' ? [plugin.name] : []))
      }
    }, (error: unknown) => { if (live) setStatus(String(error)) })
    const flags: Record<string, string[] | true> = mode === 'resume' && source ? { source: [source] } : {}
    void call('session options', flags).then((reply) => {
      if (!live) return
      const found = parseOptions(reply.result)
      setOptions(found?.options ?? [])
      setTarget(found?.options.find((o) => o.available && o.id === found.preferred)?.id ?? found?.options.find((o) => o.available)?.id ?? '')
      setStatus(previous || (found ? found.reason : reply.text))
    }, (error: unknown) => { if (live) setStatus(String(error)) })
    return () => { live = false }
  }, [mode, source, initialStatus, reload])
  const perform = async (command: string, flags: Record<string, string[] | true>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try { const reply = await call(command, flags); setStatus(reply.text) } catch (error) { setStatus(String(error)) } finally { pending.current = false; setBusy(false) }
  }
  const install = async (name: string) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      const reply = await api.call({ face: 'owner', command: 'plugin install', args: { positional: [name], flags: {} } }, false)
      setStatus(reply.text)
      if (reply.tone === 'good') setReload(n => n + 1)
    } catch (error) { setStatus(String(error)) } finally { pending.current = false; setBusy(false) }
  }
  const sourceFlags: Record<string, string[] | true> = source ? { source: [source] } : {}
  const submit = () => {
    if (mode === 'resume') void perform('session resume', { ...sourceFlags, ...(target ? { target: [target] } : {}), request: [request.current] })
    else if (mode === 'new' && target) void perform('session new', { paths: selection?.paths ?? [], ...(selection?.tokens ? { tokens: selection.tokens } : {}), target: [target], ...(task ? { task: [task] } : {}), ...sourceFlags, request: [request.current] })
  }
  return createPortal(<div className="session-panel" role="dialog" aria-label={mode === 'new' ? tr`新建会话` : tr`会话选项`} onClick={(e) => e.stopPropagation()} onKeyDown={e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
  }}>
    <div className="session-card">
      <button ref={closeButton} type="button" className="icon-btn session-close" onClick={onClose} aria-label={tr`关闭`}>×</button>
      <h3>{mode === 'new' ? selection ? tr`用选中的 ${selection.paths.length} 个条目新建会话` : tr`在新会话中重建` : mode === 'settings' ? tr`默认客户端` : tr`恢复会话`}</h3>
      {selection?.paths.length ? <p>{selection.paths.join(', ')}</p> : null}
      <label>{tr`客户端`} <select value={target} onChange={(e) => { request.current = requestId(); setTarget(e.target.value) }}><option value="">{mode === 'resume' ? tr`使用默认值` : tr`选择客户端`}</option>{options.map((o) => <option key={o.id} value={o.id} disabled={!o.available}>{o.label}{o.delivery === 'draft' ? tr`（草稿）` : ''}{o.reason ? ` — ${o.reason}` : ''}</option>)}</select></label>
      {mode === 'new' ? <label>{tr`任务（可选）`} <input value={task} onChange={(e) => { request.current = requestId(); setTask(e.target.value) }} /></label> : null}
      {mode !== 'settings' ? <button type="button" className="btn btn-primary" disabled={busy || (mode === 'new' && !target)} onClick={submit}>{mode === 'resume' ? tr`恢复` : tr`开始会话`}</button> : null}
      <button type="button" className="btn btn-quiet" disabled={busy || !target} onClick={() => void perform('session default', { target: [target], ...(mode === 'resume' ? sourceFlags : {}) })}>{mode === 'resume' ? tr`设为此类来源的默认客户端` : tr`设为全局默认客户端`}</button>
      <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void perform('session default', { reset: true, ...(mode === 'resume' ? sourceFlags : {}) })}>{mode === 'resume' ? tr`重置此类来源的默认客户端` : tr`重置全局默认客户端`}</button>
      {mode === 'resume' ? <button type="button" className="btn btn-quiet" onClick={() => { request.current = requestId(); setMode('new') }}>{tr`带着来源材料新建会话…`}</button> : null}
      {mode === 'settings' && adapters ? ['orca', 'cursor'].filter(id => !adapters.includes(id)).map(id => <button key={id} type="button" className="btn btn-quiet" disabled={busy} onClick={() => void install(id)}>{tr`安装 ${id === 'orca' ? 'Orca' : 'Cursor'} 集成`}</button>) : null}
      {status ? <p role="status">{status}</p> : null}
    </div>
  </div>, document.body)
}

export function SessionButton({ source }: { source: string }) {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState('')
  const pending = useRef(false)
  const request = useRef(requestId())
  const resume = async () => {
    if (pending.current) return
    pending.current = true
    setStatus(tr`正在尝试恢复会话…`)
    setOpen(true)
    try {
      const reply = await call('session resume', { source: [source], request: [request.current] })
      setStatus(reply.text)
    } catch (error) { setStatus(String(error)) } finally { pending.current = false }
  }
  // One pill: going back into the conversation that made it, and beside it the choice of the client to open it in.
  return <><span className="reopen">
      <button type="button" className="reopen-main" title={tr`恢复会话`} onClick={(e) => { e.stopPropagation(); void resume() }}><MessageSquareReply strokeWidth={1.75} aria-hidden /><span>{tr`恢复会话`}</span></button>
      <button type="button" className="reopen-more" aria-label={tr`选择打开方式`} title={tr`选择打开方式`} onClick={(e) => { e.stopPropagation(); setStatus(''); setOpen(true) }}><ChevronDown strokeWidth={2} aria-hidden /></button>
    </span>
    {open ? <SessionPanel source={source} initialStatus={status} onClose={() => { setOpen(false); if (!pending.current) request.current = requestId() }} /> : null}</>
}

export function SessionSettings() {
  const [open, setOpen] = useState(false)
  return <><button type="button" onClick={() => setOpen(true)}>{tr`默认会话客户端…`}</button>{open ? <SessionPanel settings onClose={() => setOpen(false)} /> : null}</>
}
