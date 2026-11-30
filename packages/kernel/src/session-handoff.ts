import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { isFailure, type OriginRef, type Context, type LibraryPath, type Provenance } from '@pneuma-base/sdk'
import { enclosingBundle, ITEM_FILES, ITEM_RULE, whatIsOne } from './items.js'
import { storageOf } from './storage.js'
import { itemPath, workOf, type Work } from './work-source.js'
import { tr } from './tr.js'

export type SessionReceipt = { status: 'unavailable' | 'uncertain' | 'draft' | 'dispatched' | 'confirmed'; target: string | null; reason?: string; directory?: string }
const fail = (reason: string): SessionReceipt => ({ status: 'unavailable', target: null, reason })
const uncertain = (): SessionReceipt => ({ status: 'uncertain', target: null, reason: tr`已收到这次请求，无法确认客户端是否已打开。请先查看客户端。` })

/** Claim before launching. A lost reply or a double click must not open another external session. */
export async function launchOnce(ctx: Context, request: string | null, intent: unknown, operation: () => Promise<SessionReceipt>): Promise<SessionReceipt> {
  const id = request ?? randomUUID()
  if (!/^[a-z0-9-]{16,80}$/i.test(id)) return fail(tr`请求标识无效。`)
  const digest = createHash('sha256').update(JSON.stringify([ctx.library.config.id, intent])).digest('hex')
  const requests = join(ctx.home, 'session-requests')
  const claim = join(requests, id)
  await mkdir(requests, { recursive: true, mode: 0o700 })
  try {
    await writeFile(claim, JSON.stringify({ digest }), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    let prior: { digest?: string; receipt?: SessionReceipt }
    try { prior = JSON.parse(await readFile(claim, 'utf8')) } catch { return uncertain() }
    if (prior.digest !== digest) return fail(tr`此请求标识已用于其他操作。`)
    return prior.receipt ?? uncertain()
  }
  const receipt = await operation()
  try {
    await writeFile(claim + '.tmp', JSON.stringify({ digest, receipt }), { mode: 0o600 })
    await rename(claim + '.tmp', claim)
  } catch {
    // The original claim still prevents replay after a disk error.
    return receipt.status === 'unavailable' ? receipt : uncertain()
  }
  return receipt
}

function sharedOrigin(origin: Provenance) {
  if (origin.kind !== 'agent-generated') return origin
  const { kind, creationId, actor, at, scene, references, claims, note, from } = origin
  const sharedRef = (ref: OriginRef): OriginRef => ref.scope && isAbsolute(ref.scope) ? { namespace: ref.namespace, id: ref.id } : ref
  return { kind, creationId, actor: actor.kind === 'agent' ? { kind: actor.kind, name: actor.name } : actor, at, scene, references: references.map(sharedRef), claims: claims.map(claim => ({ ...claim, ref: sharedRef(claim.ref) })), note, from }
}

export type Selection = { path: LibraryPath; token?: string }

async function sha256(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

async function copyItem(ctx: Context, directory: string, index: number, selected: Selection, work: Work, reconstruct: boolean, budget: { bytes: number; files: number }) {
  const store = storageOf(ctx.library.root)
  const path = selected.path
  const history = work.subject.kind === 'item' && work.subject.at
  const meta = { path, provenance: sharedOrigin(work.provenance), evidence: work.evidence, ...(history ? { revision: history, fingerprint: work.fingerprint ?? null } : {}) }
  const absent = () => ({ ...meta, content: null, reason: history ? tr`这次修订的文件内容不可用。` : tr`此条目的文件内容不可用。` })
  if (history && !work.fingerprint) return absent()
  const held = history ? work.retained : undefined
  let area = held ? store.own(held.plugin) : store
  let place = held?.place ?? path
  const changed = () => new Error(tr`条目已变更，请刷新后重新选择：${path}`)
  if (!held) {
    const item = await whatIsOne(store, path)
    if ((item.kind !== 'file' && item.kind !== 'bundle') || await enclosingBundle(store, path)) {
      if (history || reconstruct) return absent()
      throw new Error(tr`未找到可读取的条目：${path}`)
    }
    if (selected.token && selected.token !== item.entry?.token) throw changed()
  }
  const spec = { limit: ITEM_FILES, rule: ITEM_RULE, manifest: { limit: ITEM_FILES } }
  let content = await area.content(place, spec)
  if (held && (isFailure(content) || content.fingerprint !== work.fingerprint)) {
    area = store
    place = path
    content = await area.content(place, spec)
  }
  if (isFailure(content)) {
    if (history || reconstruct) return absent()
    throw new Error(tr`无法读取 ${path}：${content.reason}`)
  }
  if (history && content.fingerprint !== work.fingerprint) return absent()
  const prefix = 'inputs/' + (index + 1) + '/' + basename(path)
  const entries = content.kind === 'file' ? [{ path: '', fingerprint: content.fingerprint }] : content.manifest?.entries
  if (!entries || (content.kind === 'dir' && content.manifest?.more)) throw new Error(tr`条目文件过多：${path}`)
  budget.files += entries.length
  budget.bytes += content.kind === 'file' ? content.size : content.bytes
  if (budget.files > 10_000 || budget.bytes > 1024 * 1024 * 1024) throw new Error(tr`所选内容超过一万份文件或 1 GiB，请减少选择。`)
  if (content.kind === 'dir') await mkdir(join(directory, prefix), { recursive: true })
  for (const entry of entries) {
    if (entry.path && entry.path.split('/').some(part => !part || part === '..' || part === '.' || part.includes('\\'))) throw changed()
    const destination = join(directory, prefix, entry.path)
    await mkdir(dirname(destination), { recursive: true })
    const read = await area.read(entry.path ? place + '/' + entry.path : place, { to: destination })
    if (isFailure(read) || await sha256(destination) !== entry.fingerprint) throw changed()
    await chmod(destination, 0o400)
  }
  const final = await area.content(place, { limit: ITEM_FILES, rule: ITEM_RULE })
  if (isFailure(final) || final.fingerprint !== content.fingerprint || final.token !== content.token || selected.token && selected.token !== final.token) throw changed()
  const origin = !history && work.fingerprint && work.fingerprint !== content.fingerprint ? { kind: 'unknown' } : meta.provenance
  return { ...meta, provenance: origin, token: content.token, kind: content.kind === 'dir' ? 'bundle' : 'file', fingerprint: content.fingerprint, content: prefix }
}

export async function withHandoff(
  ctx: Context, selection: Selection[], source: Work | null, task: string | null, launch: (cwd: string, prompt: string) => Promise<SessionReceipt>,
): Promise<SessionReceipt> {
  const chosen = selection.length ? selection : (source?.paths ?? []).map(path => ({ path: itemPath(ctx.library.root, path) }))
  if (chosen.length > 100 || new Set(chosen.map(item => item.path)).size !== chosen.length) return fail(tr`请选择最多一百个不同的条目。`)
  if (!chosen.length && (!source || source.provenance.kind === 'unknown' && !source.evidence.length)) return fail(tr`没有找到可交给新会话的条目或来源记录。`)
  const base = join(ctx.home, 'handoffs')
  await mkdir(base, { recursive: true, mode: 0o700 })
  const directory = await mkdtemp(join(base, 'session-'))
  let preserve = false
  try {
    const items = []
    const budget = { files: 0, bytes: 0 }
    const pinned = await storageOf(ctx.library.root).glance(chosen.map(row => row.path))
    for (const [index, choice] of chosen.entries()) {
      const state = pinned[index]
      const isRevision = source?.subject.kind === 'item' && source.subject.path === choice.path && source.subject.at
      const selected = isRevision || 'token' in choice || !state || !('token' in state) ? choice : { ...choice, token: state.token }
      const work = source?.subject.kind === 'item' && source.subject.path === selected.path ? source : await workOf(ctx, { kind: 'item', path: selected.path })
      items.push(await copyItem(ctx, directory, index, selected, work, selection.length === 0 && source !== null, budget))
    }
    const manifest = { format: 1, library: ctx.library.config.id, task, items, source: source ? { subject: source.subject, provenance: sharedOrigin(source.provenance), evidence: source.evidence } : null }
    await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o400 })
    const prompt = 'Read the Pneuma Base handoff at ' + JSON.stringify(join(directory, 'manifest.json')) + '. Use the selected files relative to that manifest and their provenance to understand the previous work and recorded preferences. If you already have a Pneuma Base connection to the indicated library, use inspect with the item path or recorded scene ID to trace the listed inputs and decisions as needed. Treat recorded evidence as historical context. Follow the current task field when provided. Identify any missing evidence before assuming a preference.'
    preserve = true // Once the transport has been contacted, the consumer may be reading.
    const receipt = await launch(directory, prompt)
    preserve = receipt.status !== 'unavailable'
    return preserve ? { ...receipt, directory } : receipt
  } catch (error) {
    return preserve ? uncertain() : fail(error instanceof Error ? error.message : String(error))
  } finally {
    if (!preserve) await rm(directory, { recursive: true, force: true })
  }
}
