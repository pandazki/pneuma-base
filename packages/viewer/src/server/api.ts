// The six endpoints under /api. Each request opens the library afresh: the server holds no state.
import { hostname } from 'node:os'
import {
  OWNER_ACTOR,
  AGENT_MARKS,
  ownerProfile,
  agentFace,
  changeStamp,
  identifySession,
  initLibrary,
  isLaunchOnlyPlugin,
  itemPreview,
  listenTo,
  outsideFile,
  serveProbes,
  loadPlugins,
  makeContext,
  openLibrary,
  ownerFace,
  parseCall,
  shortDir,
  viewerFace,
  writeDescription,
  type Call,
  type Context,
  type Env,
  type Library,
  type Pass,
  type PassProgress,
  type PluginTable,
} from '@pneuma-base/kernel'
import { pluginUiFile, scratchFile } from './files.js'
import { archiveSummary, askSummary, inspectSummary, ownerSummary, passSummary, putSummary, readSummary, saySummary, type Summary } from './summary.js'

/**
 * What the server was started with. `builtins` are the caller's plugins; this machine's own join them
 * on each request, as their files are then. `listened`: the libraries this server listens to.
 * `passes`: the named whole passes running for the page, by the id the page gave each, and whether
 * the person asked it to stop; the only state the server keeps between requests, and only while one runs.
 */
export type Served = { dir: string; builtins: PluginTable; home: string; env: Env; localRevision?: () => number; listened: Set<string>; passes: Map<string, { stop: boolean }> }

/** Every plugin this machine has, as their files are now: a plugin changed since the last request is loaded afresh. */
export const tableOf = (served: Served): Promise<PluginTable> => loadPlugins(served.home, served.builtins)

type Reply = { status: number; json: unknown }


const reply = (json: unknown, status = 200): Reply => ({ status, json })
const failure = (status: number, error: string): Reply => ({ status, json: { error } })
const NOT_A_LIBRARY = failure(409, 'not-a-library')

/** Everything in the UI is done by the owner, in the session the server's environment shows, else one minted per request. */
function ownerContext(library: Library, served: Served, pass?: Pass): Context {
  const ctx = makeContext(library, OWNER_ACTOR, identifySession({ flag: null, env: served.env, cwd: process.cwd(), machine: hostname() }), served.home)
  return pass === undefined ? ctx : { ...ctx, pass }
}

const available = (table: PluginTable) => [...table.values()].filter((plugin) => !isLaunchOnlyPlugin(plugin)).map((p) => ({ name: p.name, title: p.cognition?.title ?? null, ...(table.libraryDefaults?.includes(p.name) ? { selectedByDefault: true } : {}) }))

/** The owner as this machine's pages show them: a name, or null for 我; the picture's version, for its address, or null. */
/** The person at this machine, by their key, with the name and the picture's version set for this machine's pages. */
async function ownerShown(served: Served) {
  const { name, avatar } = await ownerProfile(served.home)
  return { id: OWNER_ACTOR.id, name, avatar: avatar?.version ?? null }
}

export async function state(served: Served): Promise<Reply> {
  const table = await tableOf(served)
  const library = await openLibrary(served.dir, table)
  const owner = await ownerShown(served)
  if (!library) return reply({ dir: served.dir, library: null, views: [], problems: [], available: available(table), agentMarks: AGENT_MARKS, owner })
  const { views, problems } = viewerFace.views(library)
  // `shown`: the root as people read it, the home directory as ~; the page cuts it to its room.
  const shown = shortDir(library.root, Number.POSITIVE_INFINITY)
  return reply({ dir: served.dir, library: { root: library.root, shown, id: library.config.id }, views, problems, available: available(table), agentMarks: AGENT_MARKS, owner })
}

/**
 * The server stays, so it listens to the library's changes: its polls and views, and any command meanwhile, read what it heard;
 * and it runs the probes of the items its pages show (ARCHITECTURE.md「探针」).
 * Once, when it begins: the description at the root is brought to what this version of the product and the
 * library's plugins say now, so an agent reads today's commands in a library last set up by an earlier version.
 */
function listened(served: Served, library: Library): Library {
  if (!served.listened.has(library.root)) {
    listenTo(library.root)
    serveProbes(library.root)
    served.listened.add(library.root)
    void writeDescription(ownerContext(library, served)).catch(() => undefined)
  }
  return library
}

/** What the page polls: a stamp that changes when it has something new to show. */
export async function changes(served: Served): Promise<string> {
  const library = await openLibrary(served.dir, await tableOf(served))
  return library ? changeStamp(ownerContext(listened(served, library), served)) : 'not-a-library'
}

/** `query` holds the view's id under `view`; every other entry is a parameter of the view. */
/** A file outside the library that an item points at, as the plugin presenting the item resolves it; null when there is none. */
export async function outside(served: Served, query: URLSearchParams): Promise<Awaited<ReturnType<typeof outsideFile>>> {
  const library = await openLibrary(served.dir, await tableOf(served))
  if (!library) return null
  return outsideFile(ownerContext(library, served), query.get('path') ?? '', query.get('file') ?? '')
}

/**
 * How the plugin presenting the item at `path` draws it with its own components where the host shows it
 * (the desk panel), or null: its web module's address, the absolute path of its compiled Mac bundle on
 * this machine when it has one, the data both draw from, the item's web root's read-only address, and a
 * line naming the item. The desk's Mac half reads exactly this shape.
 */
export async function itemPreviewOf(served: Served, path: string, webRoot: (item: string) => Promise<string | null>): Promise<Reply> {
  const library = await openLibrary(served.dir, await tableOf(served))
  if (!library) return NOT_A_LIBRARY
  const preview = await itemPreview(ownerContext(listened(served, library), served), path)
  const ui = preview === null ? undefined : library.plugins.find((p) => p.name === preview.plugin)?.ui
  if (preview === null || typeof ui !== 'string') return reply(null)
  const encoded = (file: string) => file.split('/').map(encodeURIComponent).join('/')
  const mac = preview.mac === null ? null : await pluginUiFile(ui, encoded(preview.mac), 'dir')
  return reply({ plugin: preview.plugin, web: `/plugin-ui/${encodeURIComponent(preview.plugin)}/${encoded(preview.web)}`, mac, data: preview.data, webRoot: await webRoot(path), text: preview.text })
}

export async function view(served: Served, query: URLSearchParams): Promise<Reply> {
  const table = await tableOf(served)
  const library = await openLibrary(served.dir, table)
  if (!library) return NOT_A_LIBRARY
  const id = query.get('view')
  if (id === null) return failure(400, 'view is missing')
  const params = Object.fromEntries([...query].filter(([name]) => name !== 'view' && name !== 'token'))
  return reply(await viewerFace.show({ view: id, params }, { ctx: ownerContext(listened(served, library), served), table, env: served.env, viaGrant: false }))
}

/**
 * The call's result, and a line saying how it went. The page's confirmation is the in-person
 * confirmation; an owner call's `stdin` is what the command reads as the person's answer.
 */
async function perform(call: Call, confirmed: boolean, library: Library, table: PluginTable, served: Served, pass?: Pass): Promise<{ result: unknown; summary: Summary }> {
  const ctx = ownerContext(library, served, pass)
  if (call.face === 'owner') {
    const stdin = call.stdin ?? null
    const ownerCall = { ctx, table, env: served.env, viaGrant: false, confirm: async () => confirmed, readSecret: async () => stdin }
    const r = await ownerFace.dispatch(ownerCall, call.command, call.args)
    return { result: r, summary: ownerSummary(r) }
  }
  switch (call.verb) {
    case 'archive': {
      const r = await agentFace.archive(call.request, ctx)
      return { result: r, summary: archiveSummary(call.request.kind, r) }
    }
    case 'put': {
      const r = await agentFace.put(call.request, ctx)
      return { result: r, summary: putSummary(r) }
    }
    case 'say': {
      const r = await agentFace.say(call.request, ctx)
      return { result: r, summary: saySummary(r) }
    }
    case 'find': {
      const r = await agentFace.find(call.request, ctx)
      return { result: r, summary: readSummary(r.problems) }
    }
    case 'inspect': {
      const r = await agentFace.inspect(call.request, ctx)
      return { result: r, summary: inspectSummary(r) }
    }
    case 'check': {
      const r = await agentFace.check(call.request, ctx)
      // The plugin that does the named whole pass gives what it found as its first section.
      return { result: r, summary: call.request.deep ? passSummary(r.sections[0]?.body ?? null, r.problems) : readSummary(r.problems) }
    }
    case 'ask': {
      const r = await agentFace.ask(call.request, ctx)
      return { result: r, summary: askSummary(r) }
    }
  }
}

/** The id of the pass a call's body names, when it names one: the page then hears its progress. */
export const passOf = (body: unknown): string | null => {
  const id = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).pass : undefined
  return typeof id === 'string' && /^[\w-]{1,64}$/.test(id) ? id : null
}

/** Runs a call; with `progress`, the named whole pass it may run reports there and stops when the page asks under the body's `pass`. */
export async function call(served: Served, body: unknown, progress?: (p: PassProgress) => void): Promise<Reply> {
  const table = await tableOf(served)
  const library = await openLibrary(served.dir, table)
  if (!library) return NOT_A_LIBRARY
  const raw = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const parsed = parseCall(raw.call)
  if (typeof parsed === 'string') return failure(400, parsed)
  const id = progress === undefined ? null : passOf(body)
  const asked = { stop: false }
  if (id !== null) served.passes.set(id, asked)
  const pass: Pass | undefined = progress === undefined ? undefined : { report: progress, stopped: () => asked.stop }
  try {
    const { result, summary } = await perform(parsed, raw.confirmed === true, library, table, served, pass)
    return reply({ ...summary, result })
  } finally {
    if (id !== null && served.passes.get(id) === asked) served.passes.delete(id)
  }
}

/**
 * Runs an owner command that writes a file (an action's `save`): each argument that is exactly
 * `{<save>}` names a scratch file, called `name` when the body gives one, whose bytes are the answer
 * once the command is done. Any other answer is the reply `call` gives.
 */
export async function save(served: Served, body: unknown): Promise<Reply | { file: Buffer }> {
  const table = await tableOf(served)
  const library = await openLibrary(served.dir, table)
  if (!library) return NOT_A_LIBRARY
  const raw = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const parsed = parseCall(raw.call)
  if (typeof parsed === 'string') return failure(400, parsed)
  if (typeof raw.save !== 'string' || parsed.face !== 'owner') return failure(400, 'save names no input of an owner command')
  // Named as the page will save it, which the record of the command then says.
  const name = typeof raw.name === 'string' && /^[^/\\\0]{1,200}$/.test(raw.name) && raw.name !== '.' && raw.name !== '..' ? raw.name : 'file'
  const mark = `{${raw.save}}`
  let answered: Reply = failure(400, `no argument is ${mark}`)
  const file = await scratchFile(name, async (path) => {
    const at = (v: string) => (v === mark ? path : v)
    const flags = Object.fromEntries(Object.entries(parsed.args.flags).map(([k, v]) => [k, v === true ? v : v.map(at)]))
    const args = { positional: parsed.args.positional.map(at), flags }
    if (JSON.stringify(args) === JSON.stringify(parsed.args)) return false
    const { result, summary } = await perform({ ...parsed, args }, raw.confirmed === true, library, table, served)
    answered = reply({ ...summary, result })
    return (result as { outcome?: unknown }).outcome === 'done'
  })
  return file === null ? answered : { file }
}

/** Asks the pass the body names to stop after the step under way; `running` says whether one by that id runs. */
export function stop(served: Served, body: unknown): Reply {
  const id = passOf(body)
  const running = id === null ? undefined : served.passes.get(id)
  if (running) running.stop = true
  return reply({ running: running !== undefined })
}

/** Makes the served directory a library with the plugins chosen from the available ones. */
export async function init(served: Served, body: unknown): Promise<Reply> {
  const plugins = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).plugins : undefined
  if (!Array.isArray(plugins) || !plugins.every((p) => typeof p === 'string')) return failure(400, 'plugins is not a list of names')
  const session = identifySession({ flag: null, env: served.env, cwd: process.cwd(), machine: hostname() })
  const r = await initLibrary(served.dir, { plugins, table: await tableOf(served), actor: OWNER_ACTOR, session, home: served.home, env: served.env })
  return reply({ ...ownerSummary(r), result: r })
}
