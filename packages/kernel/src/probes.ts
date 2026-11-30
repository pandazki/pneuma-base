// Probes: checks of what an item stands for outside the library, which plugins declare (`probes`) and
// the kernel runs for them. ARCHITECTURE.md「探针」. Nothing waits for one: they run in the background of
// the process that serves the management UI, for an item someone is looking at, at most once per
// `every`, a few at a time, each with a time limit. What they found is kept on this machine, outside
// the library, one file per plugin; a plugin disabled takes its probes and that file with it.
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { instant, type Action, type Ask, type Context, type LibraryPath, type Plugin, type ProbeDecl, type Probed, type ProbeResult } from '@pneuma-base/sdk'
import { whatIs } from './items.js'
import { writeAtomic } from './machine-files.js'
import { regionOf } from './paths.js'
import { pluginContext } from './pipeline.js'
import { storageOf } from './storage.js'
import { tr } from './tr.js'

const EVERY_S = 600
const PATIENCE_DAYS = 7
/** How many failures in a row, besides the days, before a passing failure is asked about. */
const FAILURES = 3
const RUN_MS = 20_000
const AT_ONCE = 4
const DAY_MS = 86_400_000

/** The libraries whose probes this process runs: the ones it serves the management UI for. */
const serving = new Set<string>()
export const serveProbes = (root: string): void => void serving.add(root)
export const stopProbes = (root: string): void => void serving.delete(root)

const fileOf = (ctx: Context, plugin: string) => join(ctx.home, 'cache', ctx.library.config.id, '.probes', `${plugin}.json`)
const keyOf = (probe: string, path: LibraryPath) => `${probe}\0${path}`

type Kept = Record<string, Probed>

async function readKept(file: string): Promise<Kept> {
  try {
    const kept = JSON.parse(await readFile(file, 'utf8')) as { format?: number; probed?: Kept }
    return kept.format === 1 && typeof kept.probed === 'object' && kept.probed !== null ? kept.probed : {}
  } catch {
    return {}
  }
}

/** Each file's writes, one after another in this process: a run reads what the last one wrote. */
const writing = new Map<string, Promise<void>>()

function keep(file: string, change: (kept: Kept) => void): Promise<void> {
  const next = (writing.get(file) ?? Promise.resolve()).then(async () => {
    const kept = await readKept(file)
    change(kept)
    await writeAtomic(file, `${JSON.stringify({ format: 1, probed: kept })}\n`, join(file, '..', '.scratch'))
  })
  const settled = next.catch(() => undefined)
  writing.set(file, settled)
  return settled
}

/** What one run found, after what the last ones did. */
function after(prev: Probed | undefined, name: string, at: string, r: ProbeResult): Probed {
  const now = instant(at)
  if (r.ok) return { name, at: now, ok: true, problem: null, lasting: false, lastOk: now, failingSince: null, failures: 0 }
  const failing = prev !== undefined && !prev.ok
  return { name, at: now, ok: false, problem: r.problem, lasting: r.lasting === true, lastOk: prev?.lastOk ?? null, failingSince: failing ? prev.failingSince : now, failures: (failing ? prev.failures : 0) + 1 }
}

/** The enabled plugins' probes that are for the item at `path`. */
function probesFor(ctx: Context, path: LibraryPath): { plugin: Plugin; probe: ProbeDecl }[] {
  const out: { plugin: Plugin; probe: ProbeDecl }[] = []
  for (const plugin of ctx.library.plugins) {
    for (const probe of plugin.probes ?? []) {
      try {
        if (probe.applies(path)) out.push({ plugin, probe })
      } catch {
        // A probe whose `applies` throws is for no item.
      }
    }
  }
  return out
}

let active = 0
const waiting: (() => void)[] = []

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (active >= AT_ONCE) await new Promise<void>((go) => waiting.push(go))
  active++
  try {
    return await work()
  } finally {
    active--
    waiting.shift()?.()
  }
}

const running = new Set<string>()

async function run(ctx: Context, plugin: Plugin, probe: ProbeDecl, path: LibraryPath): Promise<ProbeResult> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<ProbeResult>((done) => {
    timer = setTimeout(() => done({ ok: false, problem: tr`${RUN_MS / 1000} 秒内未完成` }), RUN_MS)
  })
  try {
    return await Promise.race([probe.run(path, pluginContext(ctx, plugin.name)), limit])
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Someone is looking at the item at `path`: each probe for it that has not run within its `every`
 * starts, in the background, in a process that serves the library's probes; elsewhere none does.
 * Answers whether one is running for the item, so the page asks again for what it finds.
 */
export async function lookedAt(ctx: Context, path: LibraryPath): Promise<boolean> {
  const root = ctx.library.root
  if (!serving.has(root) || regionOf(path) !== 'content') return false
  let pending = false
  for (const { plugin, probe } of probesFor(ctx, path)) {
    const key = `${root}\0${plugin.name}\0${keyOf(probe.name, path)}`
    if (running.has(key)) {
      pending = true
      continue
    }
    const file = fileOf(ctx, plugin.name)
    const last = (await readKept(file))[keyOf(probe.name, path)]
    if (last !== undefined && Date.now() - Date.parse(last.at) < (probe.every ?? EVERY_S) * 1000) continue
    running.add(key)
    pending = true
    void inTurn(async () => {
      const found = await run(ctx, plugin, probe, path)
      await keep(file, (kept) => {
        kept[keyOf(probe.name, path)] = after(kept[keyOf(probe.name, path)], probe.name, new Date().toISOString(), found)
      })
    }).finally(() => running.delete(key))
  }
  return pending
}

/** What the probes of `plugin` last found of the item at `path` on this machine. */
export async function probedOf(ctx: Context, plugin: string, path: LibraryPath): Promise<Probed[]> {
  const kept = await readKept(fileOf(ctx, plugin))
  return Object.entries(kept).flatMap(([key, p]) => (key.endsWith(`\0${path}`) ? [p] : []))
}

/** Drops what a plugin's probes found on this machine: the plugin was disabled in the library. */
export async function forgetProbes(ctx: Context, plugin: string): Promise<void> {
  await rm(fileOf(ctx, plugin), { force: true })
}

const archive = (path: LibraryPath): Action => ({ label: tr`归档`, tone: 'default', confirm: null, inputs: [], call: { face: 'agent', verb: 'archive', request: { kind: 'archive', path } } })

/**
 * The items whose probe has failed long enough for the owner to decide: at once for a lasting failure,
 * after the probe's `patience` days and a few runs for a passing one. Each is still an item in the
 * library and its plugin still declares the probe. Read from what is kept; nothing runs.
 */
export async function probeAsks(ctx: Context): Promise<Ask[]> {
  const found: { plugin: Plugin; probe: ProbeDecl; path: LibraryPath; p: Probed }[] = []
  for (const plugin of ctx.library.plugins) {
    if ((plugin.probes ?? []).length === 0) continue
    for (const [key, p] of Object.entries(await readKept(fileOf(ctx, plugin.name)))) {
      const probe = plugin.probes?.find((d) => d.name === p.name)
      const path = key.slice(key.indexOf('\0') + 1) as LibraryPath
      if (probe === undefined || p.ok || p.failingSince === null || regionOf(path) !== 'content') continue
      const days = (Date.now() - Date.parse(p.failingSince)) / DAY_MS
      if (p.lasting || (days >= (probe.patience ?? PATIENCE_DAYS) && p.failures >= FAILURES)) found.push({ plugin, probe, path, p })
    }
  }
  if (found.length === 0) return []
  const at = await whatIs(storageOf(ctx.library.root), found.map((f) => f.path))
  return found.flatMap(({ plugin, path, p }, i) => {
    const kind = at[i]?.kind
    if (kind !== 'file' && kind !== 'bundle') return []
    const days = Math.floor((Date.now() - Date.parse(p.failingSince as string)) / DAY_MS)
    const why = p.lasting ? (p.problem ?? '') : tr`已连续 ${days} 天无法访问：${p.problem ?? ''}`
    const more = p.lastOk === null ? {} : { more: tr`最近一次访问成功：${p.lastOk.slice(0, 10)}` }
    return [{ key: `probe:${plugin.name}:${p.name}:${path}`, by: plugin.name, text: tr`${path}：${why}。`, about: path, actions: [archive(path)], note: why, ...more, kind: tr`失效` }]
  })
}
