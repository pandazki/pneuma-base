// The registry names project roots and quick workspaces. Only an explicitly opened or
// followed project is expanded to its one native directory of sessions.
import { lstat, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { canonical, field, internalModes, jsonFile, missing, optionalJson, record, safeName, sha256 } from './native-files.js'
import type { Selection } from './preferences.js'

type Location = { projectRoot: string | null; workspace: string; sessionKey: string }
type Candidate = Location & { mode?: string; sessionName?: string; displayName?: string; description?: string; backend?: string }
export type SkillsSession = Candidate & {
  mode: string
  kind: 'project' | 'quick'
  stateDir: string
  project?: string
  birth: number | null
}
type Registry = { projects: Map<string, string>; recent: Map<string, Candidate> }

function validRoot(value: unknown, home: string): value is string {
  return typeof value === 'string' && isAbsolute(value) && !value.includes('\0') &&
    resolve(value) !== resolve(home) && resolve(value) !== dirname(resolve(value))
}

async function registryAt(home: string): Promise<Registry> {
  const raw = await jsonFile(join(home, '.pneuma', 'sessions.json'), 32 * 1024 * 1024)
  const data = record(raw)
  const projects = new Map<string, string>()
  const archived = new Set<string>()
  for (const entry of Array.isArray(data.projects) ? data.projects : []) {
    const p = record(entry)
    if (!validRoot(p.root, home)) continue
    if (p.archived === true) archived.add(p.root)
    else projects.set(p.root, field(p, 'displayName') ?? field(p, 'name') ?? basename(p.root))
  }
  const recent = new Map<string, Candidate>()
  for (const entry of Array.isArray(raw) ? raw : Array.isArray(data.sessions) ? data.sessions : []) {
    const r = record(entry)
    const mode = field(r, 'mode') ?? (Array.isArray(raw) ? 'doc' : undefined)
    const kind = r.kind ?? (Array.isArray(raw) ? 'quick' : undefined)
    if (!mode || internalModes.has(mode) || (kind !== 'quick' && kind !== 'project') || typeof r.id !== 'string' || !r.id) continue
    const root = kind === 'project' ? r.projectRoot : r.workspace
    if (!validRoot(root, home) || (kind === 'project' && archived.has(root))) continue
    if (kind === 'project' && (typeof r.sessionId !== 'string' || !safeName(r.sessionId))) continue
    if (kind === 'project' && !projects.has(root)) projects.set(root, basename(root))
    const workspace = kind === 'project' ? join(root, '.pneuma/sessions', String(r.sessionId)) : resolve(root)
    const sessionKey = sha256(r.id)
    recent.set(sessionKey, {
      projectRoot: kind === 'project' ? root : null, workspace, sessionKey, mode, sessionName: field(r, 'sessionName'),
      displayName: field(r, 'displayName'), description: field(r, 'description'), backend: field(r, 'backendType'),
    })
  }
  return { projects, recent }
}

export function sessionBirth(info: Record<string, unknown>): number | null {
  const value = info.createdAt
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && Number.isFinite(new Date(value).getTime()) ? value : null
}

async function projectSessions(root: string, candidates: Map<string, Candidate>) {
  const base = await canonical(root)
  if (!base) return
  const parent = join(base, '.pneuma/sessions')
  if (await canonical(parent) !== parent) return
  for (const dir of await readdir(parent, { withFileTypes: true })) {
    if (!dir.isDirectory() || !safeName(dir.name)) continue
    const key = sha256(root + '::' + dir.name)
    if (!candidates.has(key)) candidates.set(key, { sessionKey: key, projectRoot: root, workspace: join(root, '.pneuma/sessions', dir.name) })
  }
}

async function nativeSession(candidate: Candidate, projects: Map<string, string>): Promise<SkillsSession | 'pending' | null> {
  const { projectRoot, workspace } = candidate
  const physical = await canonical(workspace)
  if (!physical) return null
  if (projectRoot !== null) {
    const root = await canonical(projectRoot)
    if (!root || physical !== join(root, '.pneuma/sessions', basename(workspace))) return null
  }
  const stateDir = projectRoot === null ? join(physical, '.pneuma') : physical
  if (projectRoot === null && await canonical(stateDir) !== stateDir) return null
  const info = record(await optionalJson(join(stateDir, 'session.json'), 512 * 1024))
  const mode = field(info, 'mode')
  if (!mode) return 'pending'
  if ((projectRoot === null && candidate.mode && candidate.mode !== mode) || internalModes.has(mode) || info.internal === true || record(info.borrow).role === 'borrow-target') return null
  return {
    ...candidate, mode, stateDir, kind: projectRoot === null ? 'quick' : 'project', project: projectRoot === null ? undefined : projects.get(projectRoot),
    birth: sessionBirth(info), sessionName: candidate.sessionName ?? field(info, 'sessionName'),
    displayName: field(info, 'displayName') ?? candidate.displayName, description: field(info, 'description') ?? candidate.description,
    backend: field(info, 'backendType') ?? candidate.backend,
  }
}

function sessionId(s: SkillsSession, birth = s.birth) {
  return Buffer.from(JSON.stringify([s.projectRoot, s.workspace, s.sessionKey, s.mode, birth])).toString('base64url')
}

function pinnedSession(id: string): (Location & { mode: string; birth: number | null }) | null {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return null
  let tuple: unknown
  try { tuple = JSON.parse(Buffer.from(id, 'base64url').toString('utf8')) } catch { return null }
  if (!Array.isArray(tuple) || tuple.length !== 5) return null
  const [root, workspace, key, mode, birth]: unknown[] = tuple
  if (typeof workspace !== 'string' || !isAbsolute(workspace) || workspace.includes('\0') || dirname(workspace) === workspace ||
      !(root === null || (typeof root === 'string' && isAbsolute(root) && !root.includes('\0') &&
        safeName(basename(workspace)) && workspace === join(root, '.pneuma/sessions', basename(workspace)))) ||
      typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || typeof mode !== 'string' || !safeName(mode) ||
      !(birth === null || (typeof birth === 'number' && Number.isSafeInteger(birth) && birth > 0))) return null
  return { projectRoot: root, workspace, sessionKey: key, mode, birth }
}

export const selectionSessionProject = (id: string) => pinnedSession(id)?.projectRoot ?? null
export function selectionSessionLabel(id: string) {
  const s = pinnedSession(id)
  return s ? basename(s.workspace) + ' · ' + s.mode : id
}

export async function listSkillsProjects(home = homedir()): Promise<{ id: string; title: string }[]> {
  return [...(await registryAt(home)).projects].map(([id, title]) => ({ id, title }))
}

export async function listSkillsSessions(home: string, projectId: string | null) {
  const registry = await registryAt(home)
  if (projectId !== null && !registry.projects.has(projectId)) return []
  const candidates = new Map([...registry.recent].filter(([, s]) => s.projectRoot === projectId))
  if (projectId !== null) await projectSessions(projectId, candidates)
  const choices = []
  for (const candidate of candidates.values()) {
    const s = await nativeSession(candidate, registry.projects)
    if (s && s !== 'pending') choices.push(s)
  }
  return choices
}

function choice(s: SkillsSession) {
  const title = s.sessionName ?? s.displayName ?? s.description ?? (s.kind === 'quick' ? basename(s.workspace) : s.mode)
  return { id: sessionId(s), title, mode: s.mode, birth: s.birth, description: s.description }
}

export async function listSelectableSessions(home: string, projectId: string | null) {
  return (await listSkillsSessions(home, projectId)).map(choice)
}

export async function resolveSelectableSession(home: string, id: string) {
  const s = pinnedSession(id)
  if (!s) return null
  const registry = await registryAt(home)
  const registered = registry.recent.get(s.sessionKey)
  if (s.projectRoot !== null && !registry.projects.has(s.projectRoot)) return null
  if (!registered && (s.projectRoot === null || s.sessionKey !== sha256(s.projectRoot + '::' + basename(s.workspace)))) return null
  const current = await nativeSession(registered ?? s, registry.projects)
  return current && current !== 'pending' && sessionId(current) === id ? choice(current) : null
}

export function permits(selection: Selection, s: SkillsSession, birth = s.birth) {
  return (s.projectRoot !== null && selection.projects.includes(s.projectRoot)) || selection.sessions.includes(sessionId(s, birth)) ||
    (selection.futureSince !== null && birth !== null && birth > Date.parse(selection.futureSince))
}

/** While the viewer stays open, unchanged project directories need no history pass.
 * Active sessions and records awaiting session.json remain direct candidates. */
type DiscoveryCursor = { since: string | null; directories: Map<string, string>; retained: Map<string, Candidate> }
export function discoveryCursor(): DiscoveryCursor {
  return { since: null, directories: new Map<string, string>(), retained: new Map<string, Candidate>() }
}

async function membershipStamp(root: string) {
  try {
    const dir = await lstat(join(root, '.pneuma/sessions'), { bigint: true })
    return dir.isDirectory() ? [dir.dev, dir.ino, dir.mtimeNs, dir.ctimeNs].join(':') : null
  } catch (error) {
    if (missing(error)) return null
    throw error
  }
}

export async function selectedSkillsSessions(home: string, selection: Selection, onProblem?: (message: string) => void, cursor = discoveryCursor(), signal?: AbortSignal): Promise<SkillsSession[]> {
  signal?.throwIfAborted()
  if (cursor.since !== selection.futureSince) {
    cursor.since = selection.futureSince
    cursor.directories.clear()
    cursor.retained.clear()
  }
  if (!selection.projects.length && !selection.sessions.length && !selection.futureSince) return []
  const registry = await registryAt(home)
  const candidates = new Map<string, Candidate>()
  const watched = new Set(selection.projects)
  const directories = new Map(cursor.directories)
  for (const root of directories.keys()) if (!registry.projects.has(root)) directories.delete(root)
  for (const [key, s] of cursor.retained) {
    if (s.projectRoot === null || registry.projects.has(s.projectRoot)) candidates.set(key, s)
  }
  for (const id of selection.sessions) {
    const s = pinnedSession(id)
    if (s && validRoot(s.workspace, home) && (s.projectRoot === null || registry.projects.has(s.projectRoot))) candidates.set(s.sessionKey, s)
  }
  for (const [key, s] of registry.recent) {
    if (candidates.has(key) || (s.projectRoot !== null && watched.has(s.projectRoot)) || selection.futureSince) candidates.set(key, s)
  }
  const report = (error: unknown) => { if (!onProblem) throw error; onProblem(String(error)) }
  for (const root of selection.futureSince ? registry.projects.keys() : watched) {
    signal?.throwIfAborted()
    if (!registry.projects.has(root)) continue
    try {
      if (watched.has(root)) {
        await projectSessions(root, candidates)
        continue
      }
      const stamp = await membershipStamp(root)
      if (stamp === null) { directories.delete(root); continue }
      if (directories.get(root) === stamp) continue
      await projectSessions(root, candidates)
      directories.set(root, stamp)
    } catch (error) { report(error) }
  }
  const found = []
  const retained = new Map<string, Candidate>()
  for (const s of candidates.values()) {
    signal?.throwIfAborted()
    try {
      const current = await nativeSession(s, registry.projects)
      if (current === 'pending') {
        if (selection.futureSince) retained.set(s.sessionKey, s)
      } else if (current && permits(selection, current)) {
        found.push(current)
        if (selection.futureSince && current.birth !== null && current.birth > Date.parse(selection.futureSince)) retained.set(s.sessionKey, s)
      }
    } catch (error) {
      if (selection.futureSince) retained.set(s.sessionKey, s)
      report(error)
    }
  }
  signal?.throwIfAborted()
  cursor.directories = directories
  cursor.retained = retained
  return found
}
