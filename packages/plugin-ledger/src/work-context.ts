import type { Fingerprint, GrantId, LibraryPath, PluginContext } from '@pneuma-base/kernel'
import type { Fact } from './facts.js'
import type { HistoryRow, ItemRow, SceneRow } from './model.js'
import { copiesOf, getAll, itemAtPath } from './queries.js'
import { pagesOf, wherePages } from './rows.js'
import { stateOf } from './state.js'
import { records } from './writing.js'

type Ref = { namespace: string; id: string; scope?: string }
type Claim = { ref: Ref; evidence: 'detected' | 'reported' | 'legacy' }
type Subject = { kind: 'scene'; id: string } | { kind: 'item'; path: LibraryPath; at?: string }
type Origin = { kind: 'user-uploaded' } | { kind: 'unknown' } | { kind: 'agent-generated'; creationId: string; actor: { kind: 'agent'; name: string; grant: GrantId | null }; at: Fact['at']; scene: string; machine: string; cwd: string; references: Ref[]; claims: Claim[]; note: string | null; from: LibraryPath[]; outside: string[] }
type Context = { paths: LibraryPath[]; provenance?: Origin; evidence?: string[]; retained?: string; fingerprint?: Fingerprint }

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

function generated(f: Fact, from: LibraryPath[], outside: string[]): Origin {
  if (f.actor.kind !== 'agent') return { kind: 'unknown' }
  const claims = claimsOf(f)
  return { kind: 'agent-generated', creationId: f.id, actor: { kind: 'agent', name: f.actor.name, grant: f.actor.grant as GrantId | null }, at: f.at, scene: f.scene, machine: f.where.machine, cwd: f.where.cwd, references: claims.map((c) => c.ref).filter((ref, i, all) => all.findIndex(r => r.namespace === ref.namespace && r.id === ref.id && r.scope === ref.scope) === i), claims, note: 'note' in f && typeof f.note === 'string' ? f.note : null, from, outside }
}

async function factsInScene(ctx: PluginContext, id: string): Promise<Fact[]> {
  const found: Fact[] = []
  for await (const page of wherePages<Fact>(records(ctx), 'acts', 'scene', id)) found.push(...page.map((r) => r.value))
  return found
}

/** Facts and retained copies belong to the ledger; no transcript contents are read. */
export async function workContext(subject: Subject, ctx: PluginContext): Promise<Context | null> {
  await stateOf(ctx)
  const recs = records(ctx)
  if (subject.kind === 'scene') {
    const scene = (await getAll<SceneRow>(recs, 'scenes', [subject.id])).get(subject.id)
    if (!scene) return null
    const items = await getAll<ItemRow>(recs, 'items', scene.items)
    const paths = scene.items.flatMap((id) => { const item = items.get(id); return item && !item.removed ? [item.path] : [] })
    const facts = await factsInScene(ctx, scene.id)
    const candidates = facts.filter((f) => f.actor.kind === 'agent' && claimsOf(f).length > 0)
    const identities = new Set(candidates.flatMap((f) => claimsOf(f).map((c) => JSON.stringify([c.ref.namespace, c.ref.id, c.ref.scope ?? f.where.machine]))))
    const representative = identities.size === 1 ? candidates[0] : undefined
    return { paths, ...(representative ? { provenance: generated(representative, [], []) } : {}), evidence: scene.said.map((s) => `${s.flavor} · ${s.actor.name} · ${s.at}: ${s.text}`) }
  }
  const item = await itemAtPath(recs, ctx, subject.path)
  if (!item) return null
  const versions: Extract<HistoryRow, { kind: 'version' }>[] = []
  for await (const page of pagesOf<HistoryRow>(recs, 'history', `${item.id}|`)) versions.push(...page.flatMap((r) => r.value.kind === 'version' ? [r.value] : []))
  const at = subject.at ?? versions.at(-1)?.at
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
  const copy = version.fingerprint ? (await copiesOf(recs, item.id)).find((c) => c.fingerprint === version.fingerprint) : undefined
  const evidence = (scene?.said ?? []).filter((s) => s.at <= version.at && (s.about === null || s.about === item.id)).map((s) => `${s.flavor} · ${s.actor.name} · ${s.at}: ${s.text}`)
  return { paths: [item.path], provenance: origin, evidence, ...(version.fingerprint ? { fingerprint: version.fingerprint } : {}), ...(copy ? { retained: copy.place } : {}) }
}
