import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { basename, resolve } from 'node:path'
import {
  configFile, isFailure, makeContext, parseLibraryPath, pluginContext, pluginName, provenanceVersion, recordedProvenanceForPath,
  type Library, type LibraryPath, type PluginContext,
} from '@pneuma-base/kernel'
import { workAt } from './work-files.js'
import { isWebcraftSite } from './work-manifest.js'
import { tr } from './tr.js'
import { skillsReference } from './work-manifest.js'
import type { StagedWork, SkillsSession } from './source.js'

export const NAME = pluginName('pneuma-skills')
const hash = (input: string) => createHash('sha256').update(input).digest('hex')

function portableName(text: string) {
  return text.normalize('NFC').replace(/[\p{Cc}<>:"/\\|?*]/gu, ' ').replace(/\s+/gu, ' ').replace(/^[ .]+|[ .]+$/gu, '')
}

function label(text: string, fallback: string) {
  const name = portableName(Array.from(portableName(text)).slice(0, 40).join('')) || fallback
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name) ? '_' + name : name
}

const collection = 'Pneuma Skills'
const quickGroup = 'Quick Sessions'
const fold = (name: string) => name.normalize('NFC').toLowerCase()
const claimFile = (path: string) => 'places/names/' + hash(fold(path)) + '.json'

function storedString(data: unknown): string {
  if (typeof data !== 'string') throw new Error('Invalid Skills name binding')
  return data
}

// Compare-and-set retains the first collector's choice through concurrent startup and restarts.
async function claim(ctx: PluginContext, file: string, value: string) {
  const result = await ctx.tools.storage.own.write(file, { data: JSON.stringify(value) }, 'empty')
  if (!isFailure(result)) return value
  if (result.reason === 'refused') {
    const winner = await configFile(ctx, file, storedString).read()
    if (winner !== null) return winner
  }
  throw new Error(file + ': ' + result.reason)
}

// Compare the single level across providers: even a case-sensitive library can later sync to macOS.
async function siblingNames(ctx: PluginContext, parent: string) {
  const names = new Map<string, string>()
  let after: string | undefined
  for (;;) {
    const page = await ctx.tools.storage.overview(parent, { limit: 1000, after })
    if (isFailure(page)) {
      if (page.reason === 'no_such_place') return names
      throw new Error(parent + ': ' + page.reason)
    }
    for (const entry of page.entries) names.set(fold(basename(entry.place)), basename(entry.place))
    if (!page.more) return names
    after = page.more.after
  }
}

async function availableName(ctx: PluginContext, parent: string, title: string, key: string, options: {
  extension?: string
  reserved?: string
  recover?(path: LibraryPath): Promise<boolean>
  legacyQuick?: boolean
}) {
  const [siblings, noise] = await Promise.all([siblingNames(ctx, parent), ctx.tools.storage.noise()])
  for (let i = 0; ; i++) {
    const suffix = i === 0 ? '' : ' (' + key.slice(0, 6) + (i === 1 ? '' : '-' + i) + ')'
    const name = title + suffix + (options.extension ?? '')
    if ((options.reserved && fold(name) === fold(options.reserved)) || noise.names.includes(name)) continue
    const existing = siblings.get(fold(name))
    const path = parseLibraryPath(ctx.library.root, parent + '/' + (existing ?? name))!
    const file = claimFile(path)
    if (existing) {
      const owner = await configFile(ctx, file, storedString).read()
      if (owner === key && (!options.recover || await options.recover(path))) return existing
      // Older quick works used this fixed group without persisting its project binding.
      if (!owner && options.legacyQuick && name === quickGroup && await hasLegacyQuickBundle(ctx, path) && await claim(ctx, file, key) === key) return existing
      continue
    }
    if (await claim(ctx, file, key) === key) return name
  }
}

async function hasLegacyQuickBundle(ctx: PluginContext, folder: LibraryPath) {
  const [at] = await ctx.tools.what([folder])
  if (at?.kind !== 'folder') return false
  for (const name of (await siblingNames(ctx, folder)).values()) {
    const key = /-([a-f0-9]{64})\.pneuma-skills$/.exec(name)?.[1]
    if (key && await binding(ctx, key).read() === folder + '/' + name) return true
  }
  return false
}

const projectRoot = (session: SkillsSession) => resolve(session.workspace, '../../..')

async function projectFolder(ctx: PluginContext, session: SkillsSession) {
  const quick = session.kind === 'quick'
  const root = projectRoot(session)
  const key = hash(quick ? 'pneuma-skills/quick' : root)
  const file = 'projects/' + key + '.json'
  const validate = (data: unknown) => {
    if (typeof data !== 'string' || !data || portableName(data) !== data) throw new Error('Invalid Skills project folder')
    return data
  }
  const known = await configFile(ctx, file, validate).read()
  if (known !== null) return known
  const title = quick ? quickGroup : label(session.project || basename(root), 'Project')
  const name = await availableName(ctx, collection, title, key, quick ? { legacyQuick: true } : { reserved: quickGroup })
  return validate(await claim(ctx, file, name))
}

export function binding(ctx: PluginContext, key: string) {
  return configFile(ctx, 'bindings/' + key + '.json', (data) => {
    if (typeof data !== 'string') throw new Error('Invalid Skills work binding')
    const path = parseLibraryPath(ctx.library.root, data)
    if (!path || path !== data) throw new Error('Invalid Skills work path')
    return path
  })
}

// A small reverse lookup lets a renamed or archived bundle keep its original identity.
export function identity(ctx: PluginContext, path: LibraryPath) {
  return configFile(ctx, 'places/' + hash(path) + '.json', (data) => {
    if (typeof data !== 'string' || !/^[0-9a-f]{64}$/.test(data)) throw new Error('Invalid Skills work identity')
    return data
  })
}

async function bind(ctx: PluginContext, key: string, path: LibraryPath) {
  const reverse = identity(ctx, path)
  if (await reverse.read() !== key) await reverse.write(key)
  const forward = binding(ctx, key)
  if (await forward.read() !== path) await forward.write(path)
}

export async function followMove(ctx: PluginContext, from: LibraryPath, to: LibraryPath) {
  const old = identity(ctx, from)
  const key = await old.read()
  if (!key || await binding(ctx, key).read() !== from) return
  await bind(ctx, key, to)
  await old.remove()
  if (fold(from) !== fold(to)) {
    const file = claimFile(from)
    const own = ctx.tools.storage.own
    const record = await own.read(file)
    if (!isFailure(record) && record.data && JSON.parse(Buffer.from(record.data).toString('utf8')) === key) {
      const removed = await own.remove(file, record.token)
      if (isFailure(removed) && removed.reason !== 'refused') throw new Error(file + ': ' + removed.reason)
    }
  }
}

// Site memberships use work identities so the usual binding continues to own moves and archives.
async function rememberSite(ctx: PluginContext, session: SkillsSession, work: StagedWork) {
  if (!isWebcraftSite(work.metadata)) return
  const group = session.kind === 'project' ? 'project/' + hash(projectRoot(session)) : 'session/' + session.sessionKey
  const records = ctx.tools.storage.records
  if (session.kind === 'project' && !(await records.get('site-groups', [group])).rows.length) {
    const folder = collection + '/' + await projectFolder(ctx, session)
    const sites = []
    // Recover sites collected before the index existed, including works whose source has disappeared.
    for (const name of (await siblingNames(ctx, folder)).values()) {
      if (!name.endsWith('.pneuma-skills')) continue
      const path = parseLibraryPath(ctx.library.root, folder + '/' + name)
      if (!path) continue
      const key = await configFile(ctx, claimFile(path), storedString).read()
      if (!key || !/^[a-f0-9]{64}$/.test(key) || await binding(ctx, key).read() !== path) continue
      const saved = await workAt(ctx, path)
      if (saved && isWebcraftSite(saved.work)) sites.push({ key, fields: { group }, value: true })
    }
    await records.put({ sites, 'site-groups': [{ key: group, value: true }] })
  }
  const { rows } = await records.get('sites', [work.key])
  if (rows[0]?.fields?.group !== group) await records.put({ sites: [{ key: work.key, fields: { group }, value: true }] })
}

/** The ordinary put pipeline owns the copy, immutable provenance, replaced bytes and plugin notifications. */
export async function collectWork(library: Library, home: string, session: SkillsSession, work: StagedWork): Promise<void> {
  const ref = skillsReference(work.metadata)
  const references = [ref]
  if (work.metadata.codexThreadId) references.push({ namespace: 'codex/thread', id: work.metadata.codexThreadId })
  const actor = { kind: 'agent' as const, name: work.metadata.backend || 'pneuma-skills', grant: null }
  const ctx = pluginContext(makeContext(library, actor, {
    id: ref.id, source: 'flag', cwd: session.workspace, machine: hostname(), transcript: null, references,
  }, home), NAME)
  const linked = await binding(ctx, work.key).read()
  const title = label(work.metadata.title || work.metadata.contentSet || work.metadata.mode, 'Work')
  let path = linked
  if (!path) {
    const parent = collection + '/' + await projectFolder(ctx, session)
    const name = await availableName(ctx, parent, title, work.key, {
      extension: '.pneuma-skills',
      async recover(candidate) {
        const [at] = await ctx.tools.what([candidate])
        const origin = await recordedProvenanceForPath(ctx, candidate, at?.entry?.token)
        return origin?.kind === 'agent-generated' && origin.references.some(r => r.namespace === ref.namespace && r.id === ref.id)
      },
    })
    path = parseLibraryPath(library.root, parent + '/' + name)
  }
  if (!path || ctx.tools.regionOf(path) !== 'content') return
  const [at] = await ctx.tools.what([path])
  if (!at || (at.kind === 'none' && linked)) return // The owner removed this work.
  if (at.kind !== 'none') {
    const origin = await recordedProvenanceForPath(ctx, path, at.entry?.token)
    if (origin?.kind !== 'agent-generated' || !origin.references.some((r) => r.namespace === ref.namespace && r.id === ref.id)) {
      throw new Error(tr`资料库中的作品已被单独修改：${path}`)
    }
    if ((await provenanceVersion(ctx, origin.creationId))?.fingerprint === work.fingerprint) {
      if (!linked) await bind(ctx, work.key, path)
      await rememberSite(ctx, session, work)
      return
    }
  }
  const result = await ctx.tools.put({
    kind: 'place', from: { kind: 'directory', path: work.source, expectedFingerprint: work.fingerprint },
    to: path, expect: at.entry?.token ?? 'empty', origin: { kind: 'generated', from: [], outside: [] },
    note: [...new Set([work.metadata.title, work.metadata.sessionTitle, work.metadata.project, work.metadata.description].filter(Boolean))].join(' · '),
  })
  if (result.outcome !== 'accepted') throw new Error(path + ': ' + result.reason + ' (' + result.subject + ')')
  await bind(ctx, work.key, path)
  await rememberSite(ctx, session, work)
  if (result.problems.length) throw new Error(result.problems.map((p) => p.plugin + ': ' + p.message).join(', '))
}
