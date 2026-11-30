import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MessageSquareShare } from 'lucide-react'
import { api } from './api'

type Option = { id: string; label: string; available: boolean; reason?: string }
type Selection = { paths: string[]; tokens?: string[]; source?: string }

type Options = { options: Option[]; preferred: string | null }
function parseOptions(value: unknown): Options | null {
  if (typeof value !== 'object' || value === null || !('data' in value)) return null
  const data = value.data
  if (typeof data !== 'object' || data === null || !('options' in data) || !Array.isArray(data.options)) return null
  const options = data.options.filter((o: unknown): o is Option => typeof o === 'object' && o !== null && 'id' in o && typeof o.id === 'string' && 'label' in o && typeof o.label === 'string' && 'available' in o && typeof o.available === 'boolean' && (!('reason' in o) || o.reason === undefined || typeof o.reason === 'string'))
  return { options, preferred: 'preferred' in data && typeof data.preferred === 'string' ? data.preferred : null }
}
const requestId = () => crypto.randomUUID()
const call = (command: string, flags: Record<string, string[] | true>) => api.call({ face: 'owner', command, args: { positional: [], flags } }, false)

/** All process decisions remain with the owner service. */
export function SessionPanel({ source, selection, settings = false, onClose }: { source?: string; selection?: Selection; settings?: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<'resume' | 'new' | 'settings'>(settings ? 'settings' : selection ? 'new' : 'resume')
  const [options, setOptions] = useState<Option[]>([])
  const [target, setTarget] = useState('')
  const [task, setTask] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef(requestId())
  const pending = useRef(false)
  useEffect(() => {
    let live = true
    setStatus('Loading available clients…')
    const flags: Record<string, string[] | true> = mode === 'resume' && source ? { source: [source] } : {}
    void call('session options', flags).then((reply) => {
      if (!live) return
      const found = parseOptions(reply.result)
      setOptions(found?.options ?? [])
      setTarget(found?.options.find((o) => o.available && o.id === found.preferred)?.id ?? found?.options.find((o) => o.available)?.id ?? '')
      setStatus(found ? '' : reply.text)
    }, (error: unknown) => { if (live) setStatus(String(error)) })
    return () => { live = false }
  }, [mode, source])
  const perform = async (command: string, flags: Record<string, string[] | true>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try { const reply = await call(command, flags); setStatus(reply.text) } catch (error) { setStatus(String(error)) } finally { pending.current = false; setBusy(false) }
  }
  const sourceFlags: Record<string, string[] | true> = source ? { source: [source] } : {}
  const submit = () => {
    if (mode === 'resume') void perform('session resume', { ...sourceFlags, ...(target ? { target: [target] } : {}), request: [request.current] })
    else if (mode === 'new' && target) void perform('session new', { paths: selection?.paths ?? [], ...(selection?.tokens ? { tokens: selection.tokens } : {}), target: [target], ...(task ? { task: [task] } : {}), ...sourceFlags, request: [request.current] })
  }
  return createPortal(<div className="session-panel" role="dialog" aria-label={mode === 'new' ? 'Start new session' : 'Session options'} onClick={(e) => e.stopPropagation()}>
    <div className="session-card">
      <button type="button" className="session-close" onClick={onClose} aria-label="Close">×</button>
      <h3>{mode === 'new' ? selection ? `Start new session with ${selection.paths.length} files` : 'Reconstruct in a new session' : mode === 'settings' ? 'Default client' : 'Resume session'}</h3>
      {selection?.paths.length ? <p>{selection.paths.join(', ')}</p> : null}
      <label>Client <select value={target} onChange={(e) => { request.current = requestId(); setTarget(e.target.value) }}><option value="">{mode === 'resume' ? 'Default' : 'Choose a client'}</option>{options.map((o) => <option key={o.id} value={o.id} disabled={!o.available}>{o.label}{o.reason ? ` — ${o.reason}` : ''}</option>)}</select></label>
      {mode === 'new' ? <label>Task (optional) <input value={task} onChange={(e) => { request.current = requestId(); setTask(e.target.value) }} /></label> : null}
      {mode !== 'settings' ? <button type="button" disabled={busy || (mode === 'new' && !target)} onClick={submit}>{mode === 'resume' ? 'Resume' : 'Start session'}</button> : null}
      <button type="button" disabled={busy || !target} onClick={() => void perform('session default', { target: [target], ...(mode === 'resume' ? sourceFlags : {}) })}>{mode === 'resume' ? 'Set default for this source' : 'Set global default'}</button>
      <button type="button" disabled={busy} onClick={() => void perform('session default', { reset: true, ...(mode === 'resume' ? sourceFlags : {}) })}>Reset {mode === 'resume' ? 'source' : 'global'} default</button>
      {mode === 'resume' ? <button type="button" onClick={() => { request.current = requestId(); setMode('new') }}>Start new session from this source…</button> : null}
      {status ? <p role="status">{status}</p> : null}
    </div>
  </div>, document.body)
}

export function SessionButton({ source }: { source: string }) {
  const [open, setOpen] = useState(false)
  return <><button type="button" className="icon-btn reopen" aria-label="Resume session" title="Resume session" onClick={(e) => { e.stopPropagation(); setOpen(true) }}><MessageSquareShare strokeWidth={2} aria-hidden /></button>{open ? <SessionPanel source={source} onClose={() => setOpen(false)} /> : null}</>
}

export function SessionSettings() {
  const [open, setOpen] = useState(false)
  return <><button type="button" onClick={() => setOpen(true)}>Default session client…</button>{open ? <SessionPanel settings onClose={() => setOpen(false)} /> : null}</>
}
