import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { basename, resolve } from 'node:path'
import {
  configFile, isFailure, makeContext, parseLibraryPath, pluginContext, pluginName, provenanceVersion, recordedProvenanceForPath,
  type Library, type LibraryPath, type PluginContext,
} from '@pneuma-base/kernel'
import { tr } from './tr.js'
import type { StagedWork, SkillsSession } from './source.js'

export const NAME = pluginName('pneuma-skills')
export const ORIGIN = 'pneuma-skills/session'
const hash = (input: string) => createHash('sha256').update(input).digest('hex')

function label(text: string, fallback: string): string {
  const cleaned = text.normalize('NFC').replace(/[^\p{L}\p{M}\p{N} _-]+/gu, ' ').replace(/\s+/gu, ' ').trim()
  return Array.from(cleaned).slice(0, 40).join('').trim() || fallback
}

async function projectFolder(ctx: PluginContext, session: SkillsSession): Promise<string> {
  if (session.kind === 'quick') return 'Quick Sessions'
  // Skills project sessions live at <root>/.pneuma/sessions/<id>, independently of the project's display name.
  const root = resolve(session.workspace, '../../..')
  const key = hash(root)
  const suffix = '-' + key.slice(0, 16)
  const file = 'projects/' + key + '.json'
  const saved = configFile(ctx, file, data => {
    if (typeof data !== 'string' || !data.endsWith(suffix) || !/^[\p{L}\p{M}\p{N} _-]+$/u.test(data)) throw new Error('Invalid Skills project folder')
    return data
  })
  const known = await saved.read()
  if (known) return known
  const name = label(session.project || basename(root), 'Project') + suffix
  // The first collector chooses the folder. Later display names keep it, including after a restart.
  const created = await ctx.tools.storage.own.write(file, { data: JSON.stringify(name) }, 'empty')
  if (!isFailure(created)) return name
  if (created.reason === 'refused') {
    const winner = await saved.read()
    if (winner) return winner
  }
  throw new Error(file + ': ' + created.reason)
}

function binding(ctx: PluginContext, key: string) {
  return configFile(ctx, 'bindings/' + key + '.json', (data) => {
    if (typeof data !== 'string') throw new Error('Invalid Skills work binding')
    const path = parseLibraryPath(ctx.library.root, data)
    if (!path || path !== data) throw new Error('Invalid Skills work path')
    return path
  })
}

// A small reverse lookup lets a renamed or archived bundle keep its original identity.
function identity(ctx: PluginContext, path: LibraryPath) {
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
}

/** The ordinary put pipeline owns the copy, immutable provenance, replaced bytes and plugin notifications. */
export async function collectWork(library: Library, home: string, session: SkillsSession, work: StagedWork): Promise<void> {
  const id = work.metadata.createdAt ? session.sessionKey + '.' + Date.parse(work.metadata.createdAt) : session.sessionKey
  const ref = { namespace: ORIGIN, id }
  const actor = { kind: 'agent' as const, name: work.metadata.backend || 'pneuma-skills', grant: null }
  const ctx = pluginContext(makeContext(library, actor, {
    id, source: 'flag', cwd: session.workspace, machine: hostname(), transcript: null, references: [ref],
  }, home), NAME)
  const linked = await binding(ctx, work.key).read()
  const title = label(work.metadata.title || work.metadata.contentSet || work.metadata.mode, 'Work')
  const path = linked ?? parseLibraryPath(library.root, 'Pneuma Skills/' + await projectFolder(ctx, session) + '/' + title + '-' + work.key + '.pneuma-skills')
  if (!path || ctx.tools.regionOf(path) !== 'content') return
  const [at] = await ctx.tools.what([path])
  if (!at || (at.kind === 'none' && linked)) return // The owner removed this work.
  if (at.kind !== 'none') {
    const origin = await recordedProvenanceForPath(ctx, path, at.entry?.token)
    if (origin?.kind !== 'agent-generated' || !origin.references.some((r) => r.namespace === ORIGIN && r.id === ref.id)) {
      throw new Error(tr`资料库中的作品已被单独修改：${path}`)
    }
    if ((await provenanceVersion(ctx, origin.creationId))?.fingerprint === work.fingerprint) {
      if (!linked) await bind(ctx, work.key, path)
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
  if (result.problems.length) throw new Error(result.problems.map((p) => p.plugin + ': ' + p.message).join(', '))
}
