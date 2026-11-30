import { randomUUID } from 'node:crypto'
import type { AcceptedPut, Context, Fingerprint, LibraryPath, Origin, OriginEvidence, OriginRef, Provenance, ProvenanceVersion, SyncObservation } from '@pneuma-base/sdk'
import { eachPlugin } from './pipeline.js'
import { mayRead } from './access.js'
import { fingerprintOf, whatIsOne, ITEM_RULE, ITEM_FILES } from './items.js'
import { noop, prepare, recoverProvenance, type Prepared } from './provenance-journal.js'
import { bindings, currentVersion, recordsOf, sameRef, versionById, type Binding, type Digest, type Fact, type Report, type Version } from './provenance-store.js'
import { storageOf } from './storage.js'

export { recoverProvenance } from './provenance-journal.js'
const unknown: Provenance = { kind: 'unknown' }

function recorded(ctx: Context, id: string, origin: Origin, note: string | null, supplied: readonly OriginRef[], ownerUpload: boolean): Provenance {
  if (origin.kind === 'imported') return origin.by === 'owner' || (ownerUpload && !origin.source) ? { kind: 'user-uploaded' } : unknown
  if (ctx.actor.kind !== 'agent' && !supplied.length && !ctx.session.references?.length) return unknown
  const claims: OriginEvidence[] = []
  for (const [refs, evidence] of [
    [ctx.session.references ?? [], 'detected'],
    [supplied, 'reported'],
  ] as const) {
    for (const ref of refs) if (!claims.some((c) => c.evidence === evidence && sameRef(c.ref, ref))) claims.push({ ref, evidence })
  }
  const references = claims.map((c) => c.ref).filter((ref, i, all) => all.findIndex((r) => sameRef(r, ref)) === i)
  return {
    kind: 'agent-generated',
    creationId: id,
    at: ctx.now,
    actor: ctx.actor,
    scene: ctx.session.id,
    machine: ctx.session.machine,
    cwd: ctx.session.cwd,
    references,
    claims,
    note,
    from: origin.from,
    outside: origin.outside,
  }
}

/** Sync compares content before transfer. Only a registration still bound to that observed state gains a portable digest. */
export async function recordSyncContent(ctx: Context, items: readonly SyncObservation[]): Promise<void> {
  const records = recordsOf(ctx)
  for (let i = 0; i < items.length; i += 500) {
    const page = items.slice(i, i + 500)
    const heads = await bindings(records, page.map(item => item.path))
    const candidates = new Map<string, SyncObservation>()
    for (const item of page) {
      const head = heads.get(item.path)
      if (head?.version && head.token === item.token) candidates.set(head.version, item)
    }
    const versions = await records.get<Version>('versions', [...candidates.keys()])
    const pending: Digest[] = []
    for (const { value: version } of versions.rows) {
      const observed = candidates.get(version.id)
      if (observed && !version.fingerprint && version.token === observed.token) {
        pending.push({ kind: 'version-digest', version: version.id, token: observed.token, fingerprint: observed.fingerprint })
      }
    }
    if (!pending.length) continue
    const known = await records.get<Digest>('digests', pending.map(d => d.version))
    const witnessed = new Set(known.rows.map(r => r.key))
    const added = pending.filter(d => !witnessed.has(d.version))
    if (added.length) await records.append(added)
  }
}

type WrittenPut = Exclude<AcceptedPut, { kind: 'move' }>
async function versionsForPut(ctx: Context, put: WrittenPut, supplied: readonly OriginRef[]): Promise<Fact[]> {
  const entries = put.kind === 'register-files' ? put.files : [{ path: put.path, now: put.now }]
  const records = recordsOf(ctx)
  const heads = await bindings(
    records,
    entries.map((e) => e.path),
  )
  const ids = [...heads.values()].flatMap((b) => b.version ?? [])
  const previous = new Map((await records.get<Version>('versions', ids)).rows.map((r) => [r.key, r.value]))
  const facts: Fact[] = []
  for (const { path, now } of entries) {
    const binding = heads.get(path)
    const old = binding?.version ? previous.get(binding.version) : undefined
    const copied = put.kind === 'place' && put.copied
    const fingerprint = put.kind === 'register-files' ? null : put.fingerprint
    const id = 'pv-' + randomUUID()
    const provenance = recorded(ctx, id, put.origin, put.note, supplied, put.kind === 'place' && ctx.actor.kind === 'owner')
    const same = old && (binding?.token === now.token || (fingerprint && old.fingerprint === fingerprint))
    if (same && !copied && (old.provenance.kind !== 'unknown' || provenance.kind === 'unknown')) continue
    const previousId = put.kind === 'place' && copied && !put.previous ? null : (old?.id ?? null)
    const version: Version = { id, at: ctx.now, token: now.token, ...(now.kind === 'bundle' ? { bundle: true } : {}), fingerprint, provenance, previous: previousId }
    facts.push({ format: 1, path, version, binding: { version: id, token: now.token, id, stamp: (binding?.stamp ?? 0) + 1 } })
  }
  return facts
}

export async function recordRegistration(ctx: Context, put: WrittenPut, supplied: readonly OriginRef[]): Promise<void> {
  const facts = await versionsForPut(ctx, put, supplied)
  const reports: Report[] = []
  if (supplied.length && put.origin.kind === 'generated') {
    const paths = put.kind === 'register-files' ? put.files.map((f) => f.path) : [put.path]
    const records = recordsOf(ctx)
    const heads = await bindings(records, paths)
    for (const path of paths) {
      if (facts.some((f) => f.path === path)) continue
      const prior = await currentVersion(records, heads.get(path))
      if (prior?.provenance.kind !== 'agent-generated') continue
      const seen = prior.provenance.claims
      for (const ref of supplied)
        if (!seen.some((c) => c.evidence === 'reported' && sameRef(c.ref, ref))) {
          reports.push({ kind: 'version-reference', version: prior.id, ref, at: ctx.now, by: ctx.actor })
        }
    }
  }
  if (facts.length || reports.length) await recordsOf(ctx).append([...facts, ...reports])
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
export async function recordedProvenanceForPath(ctx: Context, path: LibraryPath, token?: string, fingerprint?: Fingerprint | null): Promise<Provenance | null> {
  await recoverProvenance(ctx, path)
  const records = recordsOf(ctx)
  const head = (await bindings(records, [path])).get(path)
  const version = await currentVersion(records, head)
  if (!head || !version) return null
  const store = storageOf(ctx.library.root)
  const actual = token ?? (await whatIsOne(store, path)).entry?.token
  if (actual === undefined) return null
  if (fingerprint && version.fingerprint) return fingerprint === version.fingerprint ? version.provenance : unknown
  if (!version.bundle && actual === head.token) return version.provenance
  if (!version.fingerprint || !mayRead(ctx, path)) return actual === head.token ? version.provenance : unknown

  // A file on another machine has a local token. A bundle needs a deep token because a
  // nested edit can leave its root directory's timestamp unchanged.
  type Checked = { version: string; token: string; matches: boolean }
  const cached = (await records.get<Checked>('checked', [path])).rows[0]?.value
  const prior = cached?.version === version.id ? cached : undefined
  let state = actual
  if (version.bundle) {
    const checked = await store.look([{ place: path, token: prior?.token ?? 'empty' }], { deep: { rule: ITEM_RULE, limit: ITEM_FILES } })
    if (prior && checked.same === 1) return prior.matches ? version.provenance : unknown
    const deep = checked.changed[0]?.deep
    if (!deep) return unknown
    state = deep
  } else if (prior?.token === actual) {
    return prior.matches ? version.provenance : unknown
  }
  const observed = await fingerprintOf(store, path, version.bundle ? 'bundle' : 'file')
  if (!observed) return unknown
  const matches = observed.fingerprint === version.fingerprint
  await records.put({ checked: [{ key: path, value: { version: version.id, token: state, matches } satisfies Checked }] })
  return matches ? version.provenance : unknown
}

export async function provenanceForPath(ctx: Context, path: LibraryPath, token?: string, fingerprint?: Fingerprint | null): Promise<Provenance> {
  const current = await recordedProvenanceForPath(ctx, path, token, fingerprint)
  if (current !== null) return current
  const legacy = await eachPlugin(ctx, (plugin, pctx) => plugin.onWorkContext?.({ kind: 'item', path }, pctx))
  const known = legacy.values.find(row => row.value.provenance && row.value.provenance.kind !== 'unknown')?.value
  if (!known?.provenance) return unknown
  if (token && known.token && token !== known.token) {
    if (!mayRead(ctx, path) || !known.fingerprint) return unknown
    const actual = fingerprint ?? (await fingerprintOf(storageOf(ctx.library.root), path))?.fingerprint
    if (actual !== known.fingerprint) return unknown
  }
  return known.provenance
}

function publicVersion({ id, at, token, fingerprint, provenance }: Version): ProvenanceVersion {
  return { id, at, token, fingerprint, provenance }
}

/** A creation id continues to name that version after another version is written or the file is moved. */
export async function provenanceVersion(ctx: Context, id: string): Promise<ProvenanceVersion | null> {
  if (!/^pv-[a-f0-9-]{36}$/.test(id)) return null
  const records = recordsOf(ctx)
  await bindings(records, [])
  const saved = await versionById(records, id)
  if (!saved) return null
  return publicVersion(saved)
}

export async function provenanceHistoryForPath(ctx: Context, path: LibraryPath): Promise<ProvenanceVersion[]> {
  await recoverProvenance(ctx, path)
  const records = recordsOf(ctx)
  const head = (await bindings(records, [path])).get(path)
  const history: ProvenanceVersion[] = []
  const seen = new Set<string>()
  for (let id = head?.version; id && !seen.has(id); ) {
    seen.add(id)
    const v = await versionById(records, id)
    if (!v) break
    history.push(publicVersion(v))
    id = v.previous
  }
  return history
}

export async function prepareBundleRegistration(ctx: Context, put: Extract<AcceptedPut, { kind: 'register' }>, supplied: readonly OriginRef[]) {
  const facts = await versionsForPut(ctx, put, supplied)
  const marker = facts[0]?.version?.id
  return { marker, receipt: marker ? await prepare(ctx, { target: put.path, marker, facts }) : noop }
}

export async function preparePlacedProvenance(ctx: Context, put: Extract<AcceptedPut, { kind: 'place' }>, supplied: readonly OriginRef[]): Promise<Prepared> {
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
  const fp = (kind === 'file' && at.entry?.token === bound?.value.token && source?.fingerprint) || (await fingerprintOf(store, from, kind))?.fingerprint
  if (source && source.fingerprint !== null && fp !== source.fingerprint) {
    // This path was changed outside a put. A later move cannot attribute the new bytes to its previous author.
    for (const f of facts) if (f.path === to) f.binding.version = null
  }
  if (!fp) throw new Error('Could not identify the version being moved')
  return prepare(ctx, { target: to, from, fingerprint: fp, facts })
}
