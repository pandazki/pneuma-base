// The page's only way to the library: the server's /api, with the token from the page's address.
import { knowAgentMarks } from './agents'
import { knowOwner } from './owner'
import type { ActorId, Call, ListedView, PassProgress, PluginProblem, ViewRequest, ViewResult } from '@pneuma-base/kernel'
import { tr } from './tr'

const TOKEN = new URLSearchParams(window.location.search).get('token') ?? ''

export type State = {
  dir: string
  /** `shown` is the root as people read it, the home directory as ~. */
  library: { root: string; shown: string; id: string } | null
  /** In the navigation's order: each plugin's in configuration order, then the kernel's. */
  views: ListedView[]
  problems: PluginProblem[]
  available: { name: string; title: string | null; selectedByDefault?: boolean }[]
  /** The agents drawn as their product's icon, and the names each goes by. */
  agentMarks: { product: string; title: string; names: string[] }[]
  /** How this machine's pages show the owner: a name, or null for 我; the picture's version, or null. */
  owner?: { id: ActorId; name: string | null; avatar: string | null }
}

export type Tone = 'good' | 'warn' | 'bad'
export type CallReply = { tone: Tone; text: string; result: unknown }

/** The server answered with an error status. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** No answer at all: the server is not running or not reachable. */
class Unreachable extends Error {}

async function request<T>(path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-pneuma-token': TOKEN, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  } catch {
    throw new Unreachable(tr`无法连接服务`)
  }
  const json = (await res.json().catch(() => null)) as { error?: string } | null
  if (!res.ok) throw new ApiError(res.status, json?.error ?? res.statusText)
  return json as T
}

/**
 * A call whose named whole pass, if it runs one, reports to `onProgress`: the server answers it line by
 * line, each report as it comes, then the reply. `api.stop(pass)` asks it to stop.
 */
async function streamed(call: Call, confirmed: boolean, pass: string, onProgress: (p: PassProgress) => void): Promise<CallReply> {
  let res: Response
  try {
    res = await fetch('/api/call', { method: 'POST', headers: { 'x-pneuma-token': TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ call, confirmed, pass }) })
  } catch {
    throw new Unreachable(tr`无法连接服务`)
  }
  if (!res.ok || res.body === null) {
    const json = (await res.json().catch(() => null)) as { error?: string } | null
    throw new ApiError(res.status, json?.error ?? res.statusText)
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffered = ''
  for (;;) {
    const { value, done } = await reader.read().catch(() => {
      throw new Unreachable(tr`无法连接服务`)
    })
    if (done) break
    buffered += value
    const lines = buffered.split('\n')
    buffered = lines.pop() ?? ''
    for (const line of lines.filter((l) => l.trim() !== '')) {
      const message = JSON.parse(line) as { progress?: PassProgress; reply?: { status: number; json: unknown } }
      if (message.progress) onProgress(message.progress)
      if (message.reply) {
        const json = message.reply.json as { error?: string } | null
        if (message.reply.status >= 400) throw new ApiError(message.reply.status, json?.error ?? String(message.reply.status))
        return message.reply.json as CallReply
      }
    }
  }
  throw new Unreachable(tr`无法连接服务`)
}

/**
 * Runs a call that writes a file at the input `input` (an action's `save`) and hands the file over as
 * a download named `name`: the browser's downloads, the app's save panel. A call that does not finish
 * answers its reply instead.
 */
async function saved(call: Call, confirmed: boolean, input: string, name: string): Promise<CallReply | null> {
  let res: Response
  try {
    res = await fetch('/api/save', { method: 'POST', headers: { 'x-pneuma-token': TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ call, save: input, name, confirmed }) })
  } catch {
    throw new Unreachable(tr`无法连接服务`)
  }
  if ((res.headers.get('content-type') ?? '').startsWith('application/json')) {
    const json = (await res.json().catch(() => null)) as { error?: string } | null
    if (!res.ok) throw new ApiError(res.status, json?.error ?? res.statusText)
    return json as CallReply
  }
  const url = URL.createObjectURL(await res.blob())
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return null
}

const passId = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)

export const api = {
  /** Runs a call, hearing the progress of a named whole pass it may run with the id to stop it by. */
  pass: (call: Call, confirmed: boolean, onProgress: (p: PassProgress, pass: string) => void) => {
    const id = passId()
    return streamed(call, confirmed, id, (p) => onProgress(p, id))
  },
  stop: (pass: string) => request<{ running: boolean }>('/api/stop', { pass }),
  state: () =>
    request<State>('/api/state').then((s) => {
      knowAgentMarks(s.agentMarks)
      knowOwner({ id: s.owner?.id ?? null, name: s.owner?.name ?? null, avatar: s.owner?.avatar ? `/api/owner-avatar?${new URLSearchParams({ v: s.owner.avatar, token: TOKEN })}` : null })
      return s
    }),
  view: (req: ViewRequest) => request<ViewResult>(`/api/view?${new URLSearchParams({ ...req.params, view: req.view })}`),
  call: (call: Call, confirmed: boolean) => request<CallReply>('/api/call', { call, confirmed }),
  /** Opening an item is the person's look at it (their inspect): what an agent added is no longer 未读 to them. Nothing is said. */
  look: (path: string) => void request<CallReply>('/api/call', { call: { face: 'agent', verb: 'inspect', request: { target: path } }, confirmed: false }).catch(() => undefined),
  save: saved,
  init: (plugins: string[]) => request<CallReply>('/api/init', { plugins }),
  rev: () => request<{ rev: string }>('/api/rev'),
  webPreview: (item: string) => request<{ base: string }>(`/api/web-preview?${new URLSearchParams({ item })}`),
  /** The read-only address of the web root of the item at `item` (`PresentedKind.webRoot`), ending in a slash; null when it has none. */
  webRoot: (item: string) => request<{ base: string }>(`/api/web-preview?${new URLSearchParams({ item })}`).then((r) => r.base, () => null),
  fileUrl: (path: string) => `/api/file?${new URLSearchParams({ path, token: TOKEN })}`,
  /** A file the item at `item` points at outside the library, by its path there. */
  outsideUrl: (item: string, file: string) => `/api/outside?${new URLSearchParams({ path: item, file, token: TOKEN })}`,
  /** A file of a plugin's ui directory, for a frame or a component's module. It carries no token: a frame that loads it must never hold one. */
  pluginUiUrl: (plugin: string, entry: string) => `/plugin-ui/${encodeURIComponent(plugin)}/${entry.split('/').map(encodeURIComponent).join('/')}`,
}

/** The address when it is http or https, the only outside addresses the page opens; null for anything else. */
export function outsideUrl(href: string | undefined): string | null {
  if (href === undefined || !URL.canParse(href)) return null
  const url = new URL(href)
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
}
