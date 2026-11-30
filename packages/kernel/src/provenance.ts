import { createHash, randomUUID } from 'node:crypto'
import { isFailure, isOriginRef, type AcceptedPut, type Context, type Fingerprint, type LibraryPath, type Origin, type OriginEvidence, type OriginRef, type Provenance, type ProvenanceVersion, type RecordPlace, type Row } from '@pneuma-base/sdk'
import { eachPlugin } from './pipeline.js'
import { isObject } from './call.js'
import { mayRead } from './access.js'
import { fingerprintOf, whatIsOne, markBundle, ITEM_RULE, ITEM_FILES } from './items.js'
import { storageOf } from './storage.js'

type Version = ProvenanceVersion & { previous: string | null }
type Binding = { version: string | null; token: string; stamp: number; id: string }
type Fact = { format: 1; path: LibraryPath; binding: Binding; version?: Version }

const recordsOf = (ctx: Context) => storageOf(ctx.library.root).records('provenance')
const unknown: Provenance = { kind: 'unknown' }

function isVersion(v: unknown): v is Version {
  if (!isObject(v) || typeof v.id !== 'string' || typeof v.at !== 'string' || typeof v.token !== 'string' || !(v.fingerprint === null || typeof v.fingerprint === 'string') ||
      !(v.previous === null || typeof v.previous === 'string') || !isObject(v.provenance)) return false
  const p = v.provenance
  if (p.kind === 'unknown' || p.kind === 'user-uploaded') return true
  return p.kind === 'agent-generated' && p.creationId === v.id && typeof p.at === 'string' && isObject(p.actor) &&
    (p.actor.kind === 'agent' && typeof p.actor.name === 'string' && (p.actor.grant === null || typeof p.actor.grant === 'string') || p.actor.kind === 'owner' || p.actor.kind === 'plugin' && typeof p.actor.name === 'string') &&
    typeof p.scene === 'string' && typeof p.machine === 'string' && typeof p.cwd === 'string' &&
    (p.note === null || typeof p.note === 'string') && Array.isArray(p.references) && p.references.every(isOriginRef) &&
    Array.isArray(p.from) && p.from.every(s => typeof s === 'string') && Array.isArray(p.outside) && p.outside.every(s => typeof s === 'string') &&
    Array.isArray(p.claims) && p.claims.every(c => isObject(c) && ['reported','detected','legacy'].includes(String(c.evidence)) && isOriginRef(c.ref))
}

function isFact(f: unknown): f is Fact {
  if (!isObject(f) || f.format !== 1 || typeof f.path !== 'string' || !isObject(f.binding)) return false
  const b = f.binding
  return typeof b.stamp === 'number' && Number.isSafeInteger(b.stamp) && typeof b.id === 'string' && typeof b.token === 'string' &&
    (b.version === null || typeof b.version === 'string') && (f.version === undefined || isVersion(f.version) && f.version.id === b.version)
}

/** A carried stream may arrive after a newer write. Bindings have a per-path logical clock; versions are immutable. */
async function bindings(records: RecordPlace, paths: readonly LibraryPath[]): Promise<Map<string, Binding>> {
  for (;;) {
    const before = await records.get<Binding>('paths', paths)
    const batch = await records.since(before.cursor, 2000)
    if (!batch) {
      await records.reset()
      continue
    }
    if (!batch.facts.length) return new Map(before.rows.map(r => [r.key, r.value]))
    const facts = batch.facts.map(f => f.fact).filter(isFact)
    const keys = [...new Set(facts.map(f => f.path))]
    const prior = await records.get<Binding>('paths', keys)
    if (prior.cursor !== before.cursor) continue
    const heads = new Map(prior.rows.map(r => [r.key, r.value]))
    const changed = new Map<string, Binding>()
    const versions = new Map<string, Version>()
    for (const f of facts) {
      const old = heads.get(f.path)
      if (!old || old.stamp < f.binding.stamp || old.stamp === f.binding.stamp && old.id < f.binding.id) {
        heads.set(f.path, f.binding)
        changed.set(f.path, f.binding)
      }
      if (f.version) versions.set(f.version.id, f.version)
    }
    const rows = <T>(m: Map<string, T>): Row<T>[] => [...m].map(([key, value]) => ({ key, value }))
    await records.put({ paths: rows(changed), versions: rows(versions) }, { cursor: batch.cursor, expect: before.cursor })
  }
}

function recorded(ctx: Context, id: string, origin: Origin, note: string | null, supplied: readonly OriginRef[], ownerUpload: boolean): Provenance {
  if (origin.kind === 'imported') return origin.by === 'owner' || ownerUpload && !origin.source ? { kind: 'user-uploaded' } : unknown
  if (ctx.actor.kind !== 'agent' && !supplied.length && !ctx.session.references?.length) return unknown
  const claims: OriginEvidence[] = []
  for (const [refs, evidence] of [[ctx.session.references ?? [], 'detected'], [supplied, 'reported']] as const) {
    for (const ref of refs) if (!claims.some(c => c.evidence === evidence && sameRef(c.ref, ref))) claims.push({ ref, evidence })
  }
  const references = claims.map(c => c.ref).filter((ref,i,all) => all.findIndex(r => sameRef(r, ref)) === i)
  return { kind: 'agent-generated', creationId: id, at: ctx.now, actor: ctx.actor, scene: ctx.session.id, machine: ctx.session.machine, cwd: ctx.session.cwd,
    references, claims, note, from: origin.from, outside: origin.outside }
}

const sameRef = (a: OriginRef, b: OriginRef) => a.namespace === b.namespace && a.id === b.id && a.scope === b.scope

async function currentVersion(records: RecordPlace, binding: Binding | undefined) {
  return binding?.version ? (await records.get<Version>('versions', [binding.version])).rows[0]?.value : undefined
}

type WrittenPut = Exclude<AcceptedPut, { kind: 'move' }>
async function versionsForPut(ctx: Context, put: WrittenPut, supplied: readonly OriginRef[]): Promise<Fact[]> {
  const entries = put.kind === 'register-files' ? put.files : [{ path: put.path, now: put.now }]
  const records = recordsOf(ctx)
  const heads = await bindings(records, entries.map(e => e.path))
  const ids = [...heads.values()].flatMap(b => b.version ?? [])
  const previous = new Map((await records.get<Version>('versions', ids)).rows.map(r => [r.key, r.value]))
  const facts: Fact[] = []
  for (const { path, now } of entries) {
    const binding = heads.get(path)
    const old = binding?.version ? previous.get(binding.version) : undefined
    const copied = put.kind === 'place' && put.copied
    const fingerprint = put.kind === 'register-files' ? null : put.fingerprint
    const id = 'pv-' + randomUUID()
    const provenance = recorded(ctx, id, put.origin, put.note, supplied, put.kind === 'place' && ctx.actor.kind === 'owner')
    const same = old && (binding?.token === now.token || fingerprint && old.fingerprint === fingerprint)
    if (same && !copied && (old.provenance.kind !== 'unknown' || provenance.kind === 'unknown')) continue
    const previousId = put.kind === 'place' && copied && !put.previous ? null : old?.id ?? null
    const version: Version = { id, at: ctx.now, token: now.token, fingerprint, provenance, previous: previousId }
    facts.push({ format: 1, path, version, binding: { version: id, token: now.token, id, stamp: (binding?.stamp ?? 0) + 1 } })
  }
  return facts
}

export async function recordRegistration(ctx: Context, put: WrittenPut, supplied: readonly OriginRef[]): Promise<void> {
  const facts = await versionsForPut(ctx, put, supplied)
  if (facts.length) await recordsOf(ctx).append(facts)
}

async function moveFacts(ctx: Context, from: LibraryPath, to: LibraryPath): Promise<Fact[]> {
  const records = recordsOf(ctx)
  const heads = await bindings(records, [from, to])
  const source = heads.get(from)
  const dest = heads.get(to)
  if (!source?.version && !dest?.version) return []
  const id = randomUUID()
  const stamp = Math.max(source?.stamp ?? 0, dest?.stamp ?? 0) + 1
  return [
    { format: 1, path: from, binding: { id, stamp, version: null, token: '' } },
    { format: 1, path: to, binding: { id, stamp, version: source?.version ?? null, token: '' } },
  ]
}

/** A matching state token is enough locally. A copy on another provider can match by content. */
export async function recordedProvenanceForPath(ctx: Context, path: LibraryPath, token?: string): Promise<Provenance | null> {
  await recoverProvenance(ctx, path)
  const records = recordsOf(ctx)
  const head = (await bindings(records, [path])).get(path)
  const version = await currentVersion(records, head)
  if (!head || !version) return null
  const store = storageOf(ctx.library.root)
  const actual = token ?? (await whatIsOne(store, path)).entry?.token
  if (actual === undefined) return null
  if (actual === head.token) return version.provenance
  if (mayRead(ctx, path) && version.fingerprint && (await fingerprintOf(store, path))?.fingerprint === version.fingerprint) return version.provenance
  return unknown
}

export async function provenanceForPath(ctx: Context, path: LibraryPath, token?: string): Promise<Provenance> {
  const current = await recordedProvenanceForPath(ctx, path, token)
  if (current !== null) return current
  const legacy = await eachPlugin(ctx, (plugin, pctx) => plugin.onWorkContext?.({ kind: 'item', path }, pctx))
  const known = legacy.values.find(row => row.value.provenance && row.value.provenance.kind !== 'unknown')?.value
  if (!known?.provenance) return unknown
  if (token && known.token && token !== known.token) {
    if (!mayRead(ctx, path) || !known.fingerprint || (await fingerprintOf(storageOf(ctx.library.root), path))?.fingerprint !== known.fingerprint) return unknown
  }
  return known.provenance
}

/** A creation id continues to name that version after another version is written or the file is moved. */
export async function provenanceVersion(ctx: Context, id: string): Promise<ProvenanceVersion | null> {
  if (!/^pv-[a-f0-9-]{36}$/.test(id)) return null
  const records = recordsOf(ctx)
  await bindings(records, [])
  const row = (await records.get<Version>('versions', [id])).rows[0]
  if (!row) return null
  const { id: versionId, at, token, fingerprint, provenance } = row.value
  return { id: versionId, at, token, fingerprint, provenance }
}

export async function provenanceHistoryForPath(ctx: Context, path: LibraryPath): Promise<ProvenanceVersion[]> {
  await recoverProvenance(ctx, path)
  const records = recordsOf(ctx)
  const head = (await bindings(records, [path])).get(path)
  const history: ProvenanceVersion[] = []
  const seen = new Set<string>()
  for (let id = head?.version; id && !seen.has(id);) {
    seen.add(id)
    const v: Version | undefined = (await records.get<Version>('versions', [id])).rows[0]?.value
    if (!v) break
    const { previous, ...version } = v
    history.push(version)
    id = previous
  }
  return history
}

/** The kernel's private write-ahead receipt. Only completed facts enter the portable stream. */
type Intent = { target: LibraryPath; from?: LibraryPath; bundle?: true; fingerprint: Fingerprint; facts: Fact[] }
type Prepared = { finish(token: string): Promise<void>; cancel(): Promise<void> }
const pendingPath = (path: LibraryPath) => 'pending-provenance/' + createHash('sha256').update(path).digest('hex')
const journal = (ctx: Context) => storageOf(ctx.library.root).own('kernel')
const noop: Prepared = { finish: async () => {}, cancel: async () => {} }

async function finish(ctx: Context, intent: Intent, token: string): Promise<void> {
  const facts = intent.facts.map(f => f.path === intent.target
    ? { ...f, binding: { ...f.binding, token }, ...(f.version ? { version: { ...f.version, token } } : {}) }
    : f)
  await recordsOf(ctx).append(facts)
}

async function prepare(ctx: Context, intent: Intent): Promise<Prepared> {
  const own = journal(ctx)
  const receipts: { name: string; token: string }[] = []
  const cancel = async () => {
    for (const receipt of receipts) await own.remove(receipt.name, receipt.token)
  }
  try {
    for (const path of intent.from ? [intent.from, intent.target] : [intent.target]) {
      const name = pendingPath(path)
      const [old] = await own.glance([name])
      const expected = old && 'token' in old && old.token ? old.token : 'empty'
      const placed = await own.write(name, { data: JSON.stringify(intent) }, expected)
      if (isFailure(placed) || !placed.entry.token) throw new Error('Could not prepare provenance')
      receipts.push({ name, token: placed.entry.token })
    }
  } catch (error) {
    await cancel()
    throw error
  }
  return { cancel, finish: async (token) => { await finish(ctx, intent, token); await cancel() } }
}

export async function preparePlacedProvenance(ctx: Context, put: Extract<AcceptedPut, {kind:'place'}>, supplied: readonly OriginRef[]): Promise<Prepared> {
  const facts = await versionsForPut(ctx, put, supplied)
  return facts.length ? prepare(ctx, { target: put.path, ...(put.now.kind === 'bundle' ? { bundle: true } : {}), fingerprint: put.fingerprint, facts }) : noop
}

export async function prepareMovedProvenance(ctx: Context, from: LibraryPath, to: LibraryPath, kind: 'file' | 'bundle'): Promise<Prepared> {
  const facts = await moveFacts(ctx, from, to)
  if (!facts.length) return noop
  const records = recordsOf(ctx)
  const [bound] = (await records.get<Binding>('paths', [from])).rows
  const source = await currentVersion(records, bound?.value)
  const store = storageOf(ctx.library.root)
  const at = await whatIsOne(store, from)
  const fp = (at.entry?.token === bound?.value.token && source?.fingerprint) || (await fingerprintOf(store, from, kind))?.fingerprint
  if (source && source.fingerprint !== null && fp !== source.fingerprint) {
    // This path was changed outside a put. A later move cannot attribute the new bytes to its previous author.
    for (const f of facts) if (f.path === to) f.binding.version = null
  }
  if (!fp) throw new Error('Could not identify the version being moved')
  return prepare(ctx, { target: to, from, fingerprint: fp, facts })
}

/** Replays only a receipt whose published bytes match. Failure before publication leaves the old binding intact. */
export async function recoverProvenance(ctx: Context, path: LibraryPath): Promise<boolean> {
  const own = journal(ctx)
  const name = pendingPath(path)
  const data = await own.read(name, {})
  if (isFailure(data)) {
    if (data.reason === 'no_such_place') return false
    throw new Error('Could not read pending provenance: ' + data.reason)
  }
  if (!data.data) return true
  const value: unknown = JSON.parse(new TextDecoder().decode(data.data))
  if (!isObject(value) || typeof value.target !== 'string' || (value.target !== path && value.from !== path) ||
      typeof value.fingerprint !== 'string' || !Array.isArray(value.facts) || !value.facts.length || !value.facts.every(isFact) ||
      (value.from !== undefined && typeof value.from !== 'string') || !value.facts.every(f => f.path === value.target || f.path === value.from)) {
    throw new Error('Invalid provenance receipt')
  }
  const intent = value as Intent
  if (!mayRead(ctx, intent.target) || (intent.from && !mayRead(ctx, intent.from))) return true
  const store = storageOf(ctx.library.root)
  const paths = intent.from ? [intent.from, intent.target] : [intent.target]
  const held = await store.hold(paths, 120_000)
  if (isFailure(held)) return true
  try {
    // A writer may have replaced the receipt between the first read and the hold.
    const [still] = await own.glance([name])
    if (!still || !('token' in still) || still.token !== data.token) return true
    const target = intent.target
    let at = await whatIsOne(store, target)
    if (intent.from && (await whatIsOne(store, intent.from)).entry) return true
    if (intent.bundle && at.kind === 'folder') {
      const content = await store.content(target, { rule: ITEM_RULE, limit: ITEM_FILES })
      if (isFailure(content) || content.fingerprint !== intent.fingerprint) return true
      if (isFailure(await markBundle(store, target, held.hold))) return true
      at = await whatIsOne(store, target)
    }
    if (!at.entry?.token || (at.kind !== 'file' && at.kind !== 'bundle')) return true
    const records = recordsOf(ctx)
    const head = (await bindings(records, [target])).get(target)
    const dest = intent.facts.find(f => f.path === target)
    if (!dest) return true
    if (head?.id !== dest.binding.id) {
      if ((await fingerprintOf(store, target, at.kind))?.fingerprint !== intent.fingerprint) return true
      await finish(ctx, intent, at.entry.token)
    }
    for (const pending of paths.map(pendingPath)) {
      const [g] = await own.glance([pending])
      if (g && 'token' in g && g.token) await own.remove(pending, g.token)
    }
    return false
  } finally {
    await store.release(held.hold)
  }
}
