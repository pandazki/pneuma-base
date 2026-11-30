import type { GrantId, LibraryPath, OriginEvidence as Claim, PluginContext, Provenance as Origin, WorkContext, WorkSubject } from '@pneuma-base/kernel'
import { actorKey, type Fact } from './facts.js'
import type { HistoryRow, ItemRow, SceneRow } from './model.js'
import { copiesOf, getAll, itemAtPath } from './queries.js'
import { pagesOf, wherePages } from './rows.js'
import { stateOf } from './state.js'
import { records } from './writing.js'

function claimsOf(f: Fact): Claim[] {
  const claims: Claim[] = [...(f.where.references ?? []).map((ref): Claim => ({ ref, evidence: 'detected' })), ...(f.where.reportedReferences ?? []).map((ref): Claim => ({ ref, evidence: 'reported' }))]
  if (claims.length) return claims
  const path = f.where.transcript?.path ?? ''
  const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
  const claude = new RegExp(`(?:^|/)projects/[^/]+/(${uuid})\\.jsonl$`, 'i').exec(path)
  const codex = new RegExp(`(?:^|/)sessions/\\d{4}/\\d{2}/\\d{2}/rollout-.+-(${uuid})\\.jsonl$`, 'i').exec(path)
  const found = claude?.[1] ? { namespace: 'claude-code/session', id: claude[1] } : codex?.[1] ? { namespace: 'codex/thread', id: codex[1] } : null
  return found ? [{ ref: found, evidence: 'legacy' }] : []
}

function generated(f: Fact, from: LibraryPath[], outside: string[], claims = claimsOf(f)): Origin {
  if (f.actor.kind !== 'agent') return { kind: 'unknown' }
  return { kind: 'agent-generated', creationId: f.id, actor: { kind: 'agent', id: actorKey(f.actor), name: f.actor.name, grant: f.actor.grant as GrantId | null }, at: f.at, scene: f.scene, machine: f.where.machine, cwd: f.where.cwd, references: claims.map((c) => c.ref).filter((ref, i, all) => all.findIndex(r => r.namespace === ref.namespace && r.id === ref.id && r.scope === ref.scope) === i), claims, note: 'note' in f && typeof f.note === 'string' ? f.note : null, from, outside }
}

async function factsInScene(ctx: PluginContext, id: string): Promise<Fact[]> {
  const found: Fact[] = []
  for await (const page of wherePages<Fact>(records(ctx), 'acts', 'scene', id)) found.push(...page.map((r) => r.value))
  return found
}

/** Facts and retained copies belong to the ledger; no transcript contents are read. */
export async function workContext(subject: WorkSubject, ctx: PluginContext): Promise<WorkContext | null> {
  await stateOf(ctx)
  const recs = records(ctx)
  if (subject.kind === 'scene') {
    const scene = (await getAll<SceneRow>(recs, 'scenes', [subject.id])).get(subject.id)
    if (!scene) return null
    const items = await getAll<ItemRow>(recs, 'items', scene.items)
    const paths = scene.items.flatMap((id) => { const item = items.get(id); return item && !item.removed ? [item.path] : [] })
    const facts = await factsInScene(ctx, scene.id)
    const candidates = facts.filter((f) => f.actor.kind === 'agent' && claimsOf(f).length > 0)
    const first = candidates[0]
    const key = (claim: Claim, f: Fact) => JSON.stringify([claim.ref.namespace, claim.ref.id, claim.ref.scope ?? f.where.machine])
    const common = new Set(first ? claimsOf(first).map(c => key(c, first)) : [])
    for (const fact of candidates.slice(1)) {
      const keys = new Set(claimsOf(fact).map(c => key(c, fact)))
      for (const id of common) if (!keys.has(id)) common.delete(id)
    }
    const claims = first ? claimsOf(first).filter(c => common.has(key(c, first))) : []
    return { paths, ...(first && claims.length ? { provenance: generated(first, [], [], claims) } : {}), evidence: scene.said.map((s) => `${s.flavor} · ${s.actor.name} · ${s.at}: ${s.text}`) }
  }
  const item = await itemAtPath(recs, ctx, subject.path)
  if (!item) return null
  const at = subject.at ?? item.last.at
  const versions: Extract<HistoryRow, { kind: 'version' }>[] = []
  const latest = item.last.key && at === item.last.at ? (await recs.get<HistoryRow>('history', [item.last.key])).rows[0] : undefined
  if (latest?.value.kind === 'version') versions.push(latest.value)
  for await (const page of pagesOf<HistoryRow>(recs, 'history', `${item.id}|${at}|`)) versions.push(...page.flatMap((r) => r.key !== latest?.key && r.value.kind === 'version' ? [r.value] : []))
  const matches = versions.filter((v) => v.at === at)
  if (matches.length !== 1) return null
  const version = matches[0]
  if (!version) return null
  const facts = await factsInScene(ctx, version.scene)
  const candidates = facts.filter((f) => f.at === version.at && ((f.kind === 'item.enter' || f.kind === 'item.revise') && f.item === item.id || f.kind === 'items.enter' && f.items.some((e) => e.item === item.id)))
  const f = candidates.length === 1 ? candidates[0] : undefined
  const scene = (await getAll<SceneRow>(recs, 'scenes', [version.scene])).get(version.scene)
  const basis = f?.kind === 'item.enter' && f.origin.kind === 'made' ? f.origin.basis : f?.kind === 'item.revise' ? f.basis : undefined
  const sources = await getAll<ItemRow>(recs, 'items', basis?.items.map((b) => b.item) ?? [])
  const from = (basis?.items ?? []).flatMap((b) => sources.get(b.item)?.path ?? [])
  const ownerUpload = at === item.entered.at && item.origin.kind === 'brought' && (item.origin.by === 'owner' || item.entered.actor.kind === 'owner' && !item.origin.source)
  const origin: Origin = !f ? (ownerUpload ? { kind: 'user-uploaded' } : { kind: 'unknown' }) : f.kind === 'item.enter' && f.origin.kind === 'brought' ? (f.origin.by === 'owner' || f.actor.kind === 'owner' && !f.origin.source ? { kind: 'user-uploaded' } : { kind: 'unknown' }) : f.kind === 'item.enter' && f.origin.kind !== 'made' || f.kind === 'item.revise' && (f.by === 'owner' || f.how === 'observed') ? { kind: 'unknown' } : generated(f, from, basis?.outside ?? [])
  const copy = subject.at && version.fingerprint ? (await copiesOf(recs, item.id)).find((c) => c.fingerprint === version.fingerprint) : undefined
  const evidence = (scene?.said ?? []).filter((s) => s.at <= version.at && (s.about === null || s.about === item.id)).map((s) => `${s.flavor} · ${s.actor.name} · ${s.at}: ${s.text}`)
  return { paths: [item.path], provenance: origin, evidence, ...(version.token ? { token: version.token } : {}), ...(version.fingerprint ? { fingerprint: version.fingerprint } : {}), ...(copy ? { retained: copy.place } : {}) }
}
