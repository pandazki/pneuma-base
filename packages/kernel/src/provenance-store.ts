import { createHash } from 'node:crypto'
import {
  agentActor,
  isOriginRef,
  OWNER_ACTOR,
  pluginActor,
  type Actor,
  type Context,
  type Fingerprint,
  type Instant,
  type LibraryPath,
  type OriginRef,
  type ProvenanceVersion,
  type RecordPlace,
  type Row,
} from '@pneuma-base/sdk'
import { isObject } from './call.js'
import { storageOf } from './storage.js'

export type Version = ProvenanceVersion & { previous: string | null; bundle?: true }
export type Binding = { version: string | null; token: string; stamp: number; id: string }
export type Report = { kind: 'version-reference'; version: string; ref: OriginRef; by: Actor; at: Instant }
export type Digest = { kind: 'version-digest'; version: string; token: string; fingerprint: Fingerprint }
export type Fact = { format: 1; path: LibraryPath; binding: Binding; version?: Version }

export const recordsOf = (ctx: Context) => storageOf(ctx.library.root).records('provenance')

const isDigest = (v: unknown): v is Digest =>
  isObject(v) &&
  v.kind === 'version-digest' &&
  typeof v.version === 'string' &&
  typeof v.token === 'string' &&
  typeof v.fingerprint === 'string' &&
  /^[a-f0-9]{64}$/.test(v.fingerprint)

function isActor(a: unknown): a is Actor {
  if (!isObject(a)) return false
  if (a.kind === 'owner') return true
  if (a.kind === 'plugin') return typeof a.name === 'string'
  return a.kind === 'agent' && typeof a.name === 'string' && (a.grant === null || typeof a.grant === 'string')
}

/** An actor recorded before every actor had its key, given the key it has now. */
const keyed = (a: Actor): Actor =>
  a.id !== undefined ? a : a.kind === 'owner' ? OWNER_ACTOR : a.kind === 'plugin' ? pluginActor(a.name) : agentActor(a.name, a.grant)

const isReport = (v: unknown): v is Report =>
  isObject(v) && v.kind === 'version-reference' && typeof v.version === 'string' && isOriginRef(v.ref) && isActor(v.by) && typeof v.at === 'string'

function isVersion(v: unknown): v is Version {
  if (
    !isObject(v) ||
    typeof v.id !== 'string' ||
    typeof v.at !== 'string' ||
    typeof v.token !== 'string' ||
    !(v.fingerprint === null || typeof v.fingerprint === 'string') ||
    !(v.previous === null || typeof v.previous === 'string') ||
    !isObject(v.provenance)
  )
    return false
  const p = v.provenance
  if (p.kind === 'unknown' || p.kind === 'user-uploaded') return true
  return (
    p.kind === 'agent-generated' &&
    p.creationId === v.id &&
    typeof p.at === 'string' &&
    isActor(p.actor) &&
    typeof p.scene === 'string' &&
    typeof p.machine === 'string' &&
    typeof p.cwd === 'string' &&
    (p.note === null || typeof p.note === 'string') &&
    Array.isArray(p.references) &&
    p.references.every(isOriginRef) &&
    Array.isArray(p.from) &&
    p.from.every((s) => typeof s === 'string') &&
    Array.isArray(p.outside) &&
    p.outside.every((s) => typeof s === 'string') &&
    Array.isArray(p.claims) &&
    p.claims.every((c) => isObject(c) && ['reported', 'detected', 'legacy'].includes(String(c.evidence)) && isOriginRef(c.ref))
  )
}

export function isFact(f: unknown): f is Fact {
  if (!isObject(f) || f.format !== 1 || typeof f.path !== 'string' || !isObject(f.binding)) return false
  const b = f.binding
  return (
    typeof b.stamp === 'number' &&
    Number.isSafeInteger(b.stamp) &&
    typeof b.id === 'string' &&
    typeof b.token === 'string' &&
    (b.version === null || typeof b.version === 'string') &&
    (f.version === undefined || (isVersion(f.version) && f.version.id === b.version))
  )
}

/** A carried stream may arrive after a newer write. Bindings have a per-path logical clock; versions are immutable. */
export async function bindings(records: RecordPlace, paths: readonly LibraryPath[]): Promise<Map<string, Binding>> {
  for (;;) {
    const before = await records.get<Binding>('paths', paths)
    const batch = await records.since(before.cursor, 2000)
    if (!batch) {
      await records.reset()
      continue
    }
    if (!batch.facts.length) return new Map(before.rows.map((r) => [r.key, r.value]))
    const lines = batch.facts.map((f) => f.fact)
    const digests = lines.filter(isDigest).map((d) => ({ key: d.version, value: d }))
    const reports = lines.filter(isReport).map((r) => {
      const key = createHash('sha256')
        .update(JSON.stringify([r.ref.namespace, r.ref.id, r.ref.scope ?? null]))
        .digest('hex')
      return { key: r.version + '/' + key, value: r }
    })
    const facts = lines.filter(isFact)
    const keys = [...new Set(facts.map((f) => f.path))]
    const prior = await records.get<Binding>('paths', keys)
    if (prior.cursor !== before.cursor) continue
    const heads = new Map(prior.rows.map((r) => [r.key, r.value]))
    const changed = new Map<string, Binding>()
    const versions = new Map<string, Version>()
    for (const f of facts) {
      const old = heads.get(f.path)
      if (!old || old.stamp < f.binding.stamp || (old.stamp === f.binding.stamp && old.id < f.binding.id)) {
        heads.set(f.path, f.binding)
        changed.set(f.path, f.binding)
      }
      if (f.version) versions.set(f.version.id, f.version)
    }
    const rows = <T>(m: Map<string, T>): Row<T>[] => [...m].map(([key, value]) => ({ key, value }))
    await records.put({ paths: rows(changed), versions: rows(versions), digests, reports }, { cursor: batch.cursor, expect: before.cursor })
  }
}

export const sameRef = (a: OriginRef, b: OriginRef) => a.namespace === b.namespace && a.id === b.id && a.scope === b.scope

export async function versionById(records: RecordPlace, id: string): Promise<Version | undefined> {
  const version = (await records.get<Version>('versions', [id])).rows[0]?.value
  if (!version) return undefined
  if (!version.fingerprint) {
    const proof = (await records.get<Digest>('digests', [version.id])).rows[0]?.value
    if (proof?.token === version.token) version.fingerprint = proof.fingerprint
  }
  const p = version.provenance
  if (p.kind !== 'agent-generated') return version
  p.actor = keyed(p.actor)
  for (let after: string | undefined; ; ) {
    const page = await records.under<Report>('reports', id + '/', { limit: 64, ...(after ? { after } : {}) })
    for (const { value: r } of page.rows) {
      if (!p.references.some((ref) => sameRef(ref, r.ref))) p.references.push(r.ref)
      if (!p.claims.some((c) => c.evidence === 'reported' && sameRef(c.ref, r.ref))) {
        p.claims.push({ ref: r.ref, evidence: 'reported', reportedAt: r.at, reportedBy: keyed(r.by) })
      }
    }
    if (!page.more) return version
    after = page.more.after
  }
}

export const currentVersion = (records: RecordPlace, binding: Binding | undefined) => (binding?.version ? versionById(records, binding.version) : undefined)
