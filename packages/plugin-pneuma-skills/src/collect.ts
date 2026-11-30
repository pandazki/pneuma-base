import { randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, relative, isAbsolute, sep } from 'node:path'
import type { Library, PluginAsk, PluginContext } from '@pneuma-base/kernel'
import { tr } from './tr.js'
import { collectWork, NAME } from './ingest.js'
import { listSkillsSessions, sessionHistorySignature, stageSkillsSession, type SkillsSession } from './source.js'

type SessionWatches = { session: SkillsSession; signature: string; historySignature?: string; directories: Map<string, FSWatcher>; interests: Map<string, Set<string>> }
type WatchOptions = { library(): Promise<Library | null>; home: string; userHome?: string; report(error: string): void; changed?(): void }
type Issue = { key: string; title: string; detail: string }
const issueFile = 'collection-issues.json'
const maxIssues = 20

export async function collectionAsks(ctx: PluginContext): Promise<PluginAsk[]> {
  if (ctx.actor.kind !== 'owner') return []
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(join(ctx.cacheDir, issueFile), 'utf8'))
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
  if (!Array.isArray(raw)) return []
  return raw.slice(0, maxIssues).flatMap((issue: unknown) => {
    if (!issue || typeof issue !== 'object' || !('key' in issue && typeof issue.key === 'string') ||
      !('title' in issue && typeof issue.title === 'string') || !('detail' in issue && typeof issue.detail === 'string')) return []
    return [{ key: 'skills-collection-' + issue.key, about: null, actions: [], name: { text: issue.title }, text: issue.detail,
      kind: tr`作品收录失败`, why: issue.detail, note: tr`已保存的作品仍可使用。收录会自动重试。` }]
  })
}

/** Runs for the lifetime of the owner's viewer. Registry refresh is cheap; content is staged only on discovery or source changes. */
export function watchSkillsLibrary(opts: WatchOptions): { stop(): Promise<void> } {
  const home = opts.userHome ?? homedir()
  const stop = new AbortController()
  const sessions = new Map<string, SessionWatches>()
  const dirty = new Set<string>()
  const historyChanged = new Set<string>()
  const retry = new Set<string>()
  const issues = new Map<string, Issue>()
  let published: string | undefined

  async function saveIssues(id: string) {
    const dir = join(opts.home, 'cache', id, NAME)
    const text = JSON.stringify([...issues.values()].slice(0, maxIssues))
    if (text === published) return
    if (!issues.size) await rm(join(dir, issueFile), { force: true })
    else {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const temporary = join(dir, randomUUID() + '.tmp')
      try {
        await writeFile(temporary, text, { mode: 0o600 })
        await rename(temporary, join(dir, issueFile))
      } finally { await rm(temporary, { force: true }) }
    }
    published = text
    opts.changed?.()
  }

  function problem(key: string, title: string, error: unknown) {
    const detail = (error instanceof Error ? error.message : String(error)).slice(0, 1000)
    if (issues.get(key)?.detail !== detail) opts.report(title + ': ' + detail)
    if (issues.size < maxIssues || issues.has(key)) issues.set(key, { key, title: title.slice(0, 150), detail })
  }
  let catalog = true
  let active: string | null = null
  let registry: FSWatcher | null = null
  let timer: NodeJS.Timeout | undefined
  let running: Promise<void> | undefined
  let pending = false

  function schedule() {
    if (stop.signal.aborted) return
    pending = true
    if (running || timer) return
    timer = setTimeout(() => {
      timer = undefined
      pending = false
      running = reconcile().catch((err: unknown) => opts.report(String(err))).finally(() => {
        running = undefined
        if (pending) schedule()
      })
    }, 250)
    timer.unref()
  }

  function forget(key: string) {
    for (const w of sessions.get(key)?.directories.values() ?? []) w.close()
    sessions.delete(key)
    dirty.delete(key)
    historyChanged.delete(key)
    retry.delete(key)
    issues.delete(key)
  }

  function watchDirectory(state: SessionWatches, dir: string) {
    if (state.directories.has(dir)) return
    const w = watch(dir, { persistent: false }, (_event, name) => {
      if (name) {
        const selected = state.interests.get(dir)
        if (!selected?.has(name)) return
        if (name === 'history.json' && selected.has('checkpoints.jsonl') && state.historySignature) {
          historyChanged.add(state.session.sessionKey)
          schedule()
          return
        }
      }
      dirty.add(state.session.sessionKey)
      schedule()
    })
    w.on('error', (err) => { opts.report(String(err)); w.close(); state.directories.delete(dir); retry.add(state.session.sessionKey) })
    state.directories.set(dir, w)
  }

  function watchRegistry() {
    if (registry) return
    try {
      registry = watch(join(home, '.pneuma'), { persistent: false }, (_event, name) => {
        if (name === 'sessions.json' || name === null) { catalog = true; schedule() }
      })
      registry.on('error', () => { registry?.close(); registry = null })
    } catch (err) {
      if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) throw err
    }
  }

  async function reconcile() {
    const library = await opts.library()
    if (stop.signal.aborted) return
    const id = library?.plugins.some((p) => p.name === NAME) ? library.config.id : null
    if (active !== id) {
      for (const key of sessions.keys()) forget(key)
      registry?.close()
      registry = null
      active = id
      issues.clear()
      published = undefined
      catalog = true
    }
    if (!id || !library) return
    watchRegistry()
    if (catalog) {
      catalog = false
      let found: SkillsSession[]
      try {
        const notices: string[] = []
        found = await listSkillsSessions(home, message => notices.push(message))
        if (notices.length) problem('registry', 'Pneuma Skills', notices.join('\n'))
        else issues.delete('registry')
      } catch (error) {
        problem('registry', 'Pneuma Skills', error)
        await saveIssues(id)
        return
      }
      if (stop.signal.aborted) return
      const present = new Set<string>()
      for (const session of found) {
        const rel = relative(library.root, session.workspace)
        if (!rel || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))) continue
        present.add(session.sessionKey)
        const signature = JSON.stringify(session)
        const state = sessions.get(session.sessionKey)
        if (state?.signature === signature) continue
        if (state) forget(session.sessionKey)
        sessions.set(session.sessionKey, { session, signature, directories: new Map(), interests: new Map() })
        dirty.add(session.sessionKey)
      }
      for (const key of sessions.keys()) if (!present.has(key)) forget(key)
    }
    // Skills flushes history periodically during a turn. Only newly named files or a new
    // description justify restaging the already-collected work.
    for (const key of [...historyChanged]) {
      historyChanged.delete(key)
      const state = sessions.get(key)
      if (!state || dirty.has(key)) continue
      try {
        if (await sessionHistorySignature(state.session) !== state.historySignature) dirty.add(key)
      } catch { dirty.add(key) } // The normal capture path records the diagnostic and retries.
    }
    for (const key of [...dirty]) {
      if (stop.signal.aborted) return
      dirty.delete(key)
      const state = sessions.get(key)
      if (!state) continue
      const dir = await mkdtemp(join(tmpdir(), 'pneuma-skills-'))
      const watched = new Map<string, Set<string>>()
      try {
        // Observe before copying; an editor changing the workspace during capture queues the next pass.
        const works = await stageSkillsSession(state.session, dir, {
          excludeRoot: library.root, handoffCache: join(opts.home, 'cache', id, NAME, 'handoffs'), signal: stop.signal,
          historyRead(signature) { state.historySignature = signature },
          watchDirectories: {
            add(place, name) {
              const interest = (watched.get(place) ?? new Set<string>()).add(name)
              watched.set(place, interest)
              state.interests.set(place, interest)
              watchDirectory(state, place)
            },
          },
        })
        if (stop.signal.aborted) return
        for (const [place, w] of state.directories) {
          if (!watched.has(place)) { w.close(); state.directories.delete(place); state.interests.delete(place) }
        }
        const problems: string[] = []
        for (const work of works) {
          if (stop.signal.aborted) return
          const current = await opts.library()
          if (current?.config.id !== id || !current.plugins.some((p) => p.name === NAME)) return
          try {
            await collectWork(current, opts.home, state.session, work)
          } catch (error) {
            problems.push(work.metadata.title + ': ' + (error instanceof Error ? error.message : String(error)))
          }
        }
        if (problems.length) throw new Error(problems.join('\n'))
        issues.delete(key)
        if (watched.size) retry.delete(key)
        else retry.add(key)
      } catch (err) {
        if (!stop.signal.aborted) {
          if (err instanceof Error && 'code' in err && err.code === 'ENOENT') issues.delete(key)
          else problem(key, state.session.sessionName || state.session.displayName || state.session.mode, err)
          retry.add(key)
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
    if (!stop.signal.aborted) await saveIssues(id)
  }

  // Also notices initialization, plugin switches, and registry replacement when the app was closed.
  const clock = setInterval(() => {
    catalog = true
    for (const key of retry) dirty.add(key)
    schedule()
  }, 15_000)
  clock.unref()
  schedule()
  return {
    async stop() {
      stop.abort()
      clearInterval(clock)
      clearTimeout(timer)
      for (const key of sessions.keys()) forget(key)
      registry?.close()
      await running
    },
  }
}
