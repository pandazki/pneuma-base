// What the ledger records of a put, a statement and an owner's operation: a hook's writes, gathered
// as facts (`Writing`) that the hook appends in one write (index.ts). The item a put or a statement
// names is found by the rows; one nobody registered is adopted on the way.
import { commandLine, isFailure, type AcceptedPut, type Event, type LibraryPath, type PluginContext, type PluginNote, type SayAnswer, type SayRequest, type ThingNow } from '@pneuma-base/kernel'
import { exportRecord, LEDGER_EXPORT } from './audit.js'
import { copyPath, keyOf } from './copies.js'
import { fact, newItemId, type Basis, type Entered, type Fact, type FactActor, type FactBody, type ItemId, type LedgerOrigin } from './facts.js'
import { archived, type HistoryRow, type ItemRow } from './model.js'
import { getAll } from './queries.js'
import { pagesOf } from './rows.js'
import { originLabel } from './views.js'
import { flavorOf } from './words.js'
import { tr } from './tr.js'

/** A hook's writes: the facts it will append as one write, and the items it adopted on the way. */
type Writing = { ctx: PluginContext; facts: Fact[]; adopted: Map<LibraryPath, ItemId> }

export const writing = (ctx: PluginContext): Writing => ({ ctx, facts: [], adopted: new Map() })
export const records = (ctx: PluginContext) => ctx.tools.storage.records

/** What storage says of an item now, as a fact keeps it. */
type Seen = { token: string | null; size: number; modified: string | null; bundle: boolean }
const seenOf = (now: ThingNow): Seen => ({ token: now.token, size: now.size ?? 0, modified: now.modifiedAt, bundle: now.kind === 'bundle' })
const seenFields = (s: Seen) => ({ ...(s.token === null ? {} : { token: s.token }), ...(s.modified === null ? {} : { modified: s.modified }), ...(s.bundle ? { bundle: true as const } : {}) })

/** The item registered at a path, by the rows. */
export async function rowAt(ctx: PluginContext, path: LibraryPath): Promise<ItemRow | undefined> {
  const id = (await getAll<{ id: ItemId }>(records(ctx), 'paths', [path])).get(path)?.id
  return id === undefined ? undefined : (await getAll<ItemRow>(records(ctx), 'items', [id])).get(id)
}

/** Enters an item nobody registered, origin unknown, with what storage says of it. */
export function adopt(w: Writing, path: LibraryPath, seen: Seen, fingerprint: ItemRow['fingerprint'] = null): ItemId {
  const item = newItemId()
  w.facts.push(fact(w.ctx, 'tool', { kind: 'item.enter', item, path, fingerprint, size: seen.size, ...seenFields(seen), origin: { kind: 'adopted' } }))
  w.adopted.set(path, item)
  return item
}

/** An item as a basis names it: its item, its state token now, and its fingerprint when the token is the one on record. */
type Target = { id: ItemId; token: string | null; fingerprint: ItemRow['fingerprint'] }

/**
 * The item a library path names, with the version it has now: the item at the path, else its archived
 * copy. An item nobody registered is adopted first. Null when there is no such item. No
 * content is read: the version is the token storage gives.
 */
async function itemAt(w: Writing, path: LibraryPath): Promise<Target | null> {
  const { ctx } = w
  for (const candidate of ctx.tools.regionOf(path) === 'content' ? [path, ctx.tools.archivedPath(path)] : [path]) {
    const [found] = await ctx.tools.what([candidate])
    if (!found || (found.kind !== 'file' && found.kind !== 'bundle') || found.entry === null) continue
    const token = found.entry.token ?? null
    const item = await rowAt(ctx, candidate)
    if (item) return { id: item.id, token, fingerprint: item.token === token ? item.fingerprint : null }
    const seen = { token, size: found.entry.size ?? 0, modified: found.entry.modified ?? null, bundle: found.kind === 'bundle' }
    return { id: w.adopted.get(candidate) ?? adopt(w, candidate, seen), token, fingerprint: null }
  }
  const known = await rowAt(ctx, path)
  return known ? { id: known.id, token: known.token, fingerprint: known.fingerprint } : null
}

/** What a caller wrote: an item id, or a path in the library. A path inside a bundle names the bundle. */
async function target(w: Writing, input: string): Promise<Target | null> {
  if (input.startsWith('i_')) {
    const known = (await getAll<ItemRow>(records(w.ctx), 'items', [input])).get(input)
    if (known) return { id: known.id, token: known.token, fingerprint: known.fingerprint }
  }
  const resolved = await w.ctx.tools.resolve(input)
  if (resolved === null || resolved.region === 'kernel') return null
  return itemAt(w, resolved.bundle ?? resolved.path)
}

/** Basis rows with each source's version as it is now. */
async function basisOf(w: Writing, from: readonly string[], outside: readonly string[]): Promise<Basis | { missing: string }> {
  const items: Basis['items'] = []
  for (const input of from) {
    const source = await target(w, input)
    if (!source) return { missing: input }
    if (!items.some((row) => row.item === source.id)) items.push({ item: source.id, fingerprint: source.fingerprint, ...(source.token === null ? {} : { token: source.token }) })
  }
  return { items, outside: [...outside] }
}

const basisNote = (basis: Basis) => tr`，依据 ${basis.items.length} 个条目${basis.outside.length ? tr`、${basis.outside.length} 条外部依据` : ''}`

/** The rows of `named` that `recorded` lacks, by source item and by text; null when there are none. */
function unrecorded(recorded: Basis, named: Basis): Basis | null {
  const items = named.items.filter((row) => !recorded.items.some((r) => r.item === row.item))
  const outside = named.outside.filter((o) => !recorded.outside.includes(o))
  return items.length === 0 && outside.length === 0 ? null : { items, outside }
}

/** The origin a put said, in the records' words; a generated item's sources as basis rows, its own old content no basis of itself. */
async function originOf(w: Writing, origin: Extract<AcceptedPut, { origin: unknown }>['origin'], self: ItemId | undefined): Promise<LedgerOrigin> {
  if (origin.kind === 'imported') return { kind: 'brought', source: origin.source, by: origin.by, ...(origin.via === undefined ? {} : { via: origin.via }) }
  const basis = await basisOf(w, origin.from, origin.outside)
  // The kernel accepted the put only when every --from file was there; one gone since is a failure to record.
  if ('missing' in basis) throw new Error(tr`依据的文件已缺失，无法记录来源：${basis.missing}`)
  return { kind: 'made', basis: { ...basis, items: basis.items.filter((row) => row.item !== self) } }
}

/** Whether the item at a path holds the version on record: by token, else by content where the record has a fingerprint (one read). */
async function sameAsRecorded(ctx: PluginContext, item: ItemRow, token: string, fingerprint: ItemRow['fingerprint']): Promise<{ same: boolean; fingerprint: ItemRow['fingerprint'] }> {
  if (item.token === token) return { same: true, fingerprint: fingerprint ?? item.fingerprint }
  if (item.fingerprint === null) return { same: false, fingerprint }
  const now = fingerprint ?? (await (async () => {
    const read = await ctx.tools.storage.content(item.path)
    return isFailure(read) ? null : read.fingerprint
  })())
  return { same: now === item.fingerprint, fingerprint: now }
}

/** The loose files of a page of an open directory the kernel registered: the ones nobody knows are entered as one fact, the known ones left as they are. */
async function recordFiles(w: Writing, req: Extract<AcceptedPut, { kind: 'register-files' }>): Promise<PluginNote> {
  const { ctx } = w
  const known = await getAll<{ id: ItemId }>(records(ctx), 'paths', req.files.map((f) => f.path))
  const items: Entered[] = req.files
    .filter((f) => !known.has(f.path))
    .map((f) => {
      const seen = seenOf(f.now)
      return { item: newItemId(), path: f.path, fingerprint: null, size: seen.size, ...seenFields(seen) }
    })
  const dir = req.path === '' ? tr`资料库根目录中` : tr`${req.path}/ 中`
  if (items.length === 0) return { text: tr`${dir}的 ${req.files.length} 个文件均已登记，无新增记录`, data: { entered: 0 } }
  const origin = await originOf(w, req.origin, undefined)
  const how = req.observed ? 'observed' : 'tool'
  w.facts.push(fact(ctx, how, { kind: 'items.enter', items, origin }))
  return { text: tr`${dir}的 ${items.length} 个文件已登记：${originLabel(origin.kind === 'made' ? { kind: 'made' } : origin, how)}`, data: { entered: items.length, items: items.map((i) => i.item) } }
}

export async function recordPut(w: Writing, req: AcceptedPut): Promise<{ note: PluginNote; rebase: LibraryPath[] }> {
  const { ctx } = w
  if (req.kind === 'register-files') return { note: await recordFiles(w, req), rebase: [] }
  const seen = seenOf(req.now)
  if (req.kind === 'move') {
    const moved = await rowAt(ctx, req.from)
    if (!moved) return { note: { text: tr`移动的文件未登记，已登记为来源未知 · 条目 ${adopt(w, req.path, seen, req.fingerprint)}` }, rebase: [] }
    w.facts.push(fact(ctx, 'tool', { kind: 'item.move', item: moved.id, from: req.from, to: req.path, archive: null, ...(seen.token === null ? {} : { token: seen.token }), ...(seen.modified === null ? {} : { modified: seen.modified }) }))
    return { note: { text: tr`已记录移动 · 条目 ${moved.id}`, data: { item: moved.id } }, rebase: [] }
  }
  const item = await rowAt(ctx, req.path)
  const origin = await originOf(w, req.origin, item?.id)
  const noted = req.note === null ? {} : { note: req.note }
  const generated = origin.kind === 'made' ? basisNote(origin.basis) : ''
  // An origin the owner's side saw, not one somebody said: a later one said replaces it.
  const how = req.kind === 'register' && req.observed ? 'observed' : 'tool'
  const size = req.kind === 'place' && seen.bundle ? (req.now.size ?? 0) : seen.size
  if (!item) {
    const id = newItemId()
    w.facts.push(fact(ctx, how, { kind: 'item.enter', item: id, path: req.path, fingerprint: req.fingerprint, size, ...seenFields(seen), origin, ...noted }))
    // A directory item's record is its token and its first level, taken now.
    return { note: { text: tr`已记录：${originLabel(origin.kind === 'made' ? { kind: 'made' } : origin, how)}${generated} · 条目 ${id}`, data: { item: id } }, rebase: seen.bundle ? [req.path] : [] }
  }
  const { same, fingerprint } = await sameAsRecorded(ctx, item, req.now.token, req.fingerprint)
  if (same) {
    // The same content under a new token is the version on record: the look takes the token as recorded.
    const rebased = item.token === req.now.token ? [] : [req.path]
    const seenOnly = item.entered.how === 'observed'
    if (!item.unknownOrigin && !(seenOnly && how !== 'observed')) {
      // A basis the put names that the record lacks is added to the record's, as say basis would write it.
      const added = origin.kind === 'made' ? unrecorded(item.basis, origin.basis) : null
      if (added !== null) w.facts.push(fact(ctx, how, { kind: 'item.basis', item: item.id, fingerprint: fingerprint ?? item.fingerprint, basis: { items: [...item.basis.items, ...added.items], outside: [...item.basis.outside, ...added.outside] } }))
      // No fact records this put's sentence, so it is a note about the item.
      if (req.note !== null) w.facts.push(fact(ctx, 'reported', { kind: 'said', flavor: 'note', text: req.note, about: item.id }))
      const text =
        added === null
          ? req.note === null ? tr`已登记：条目 ${item.id}，内容与记录一致，无新增记录` : tr`已登记：条目 ${item.id}，内容与记录一致，已添加备注：${req.note}`
          : req.note === null ? tr`已登记：条目 ${item.id}，内容与记录一致，已补充依据${basisNote(added)}` : tr`已登记：条目 ${item.id}，内容与记录一致，已补充依据${basisNote(added)}；已添加备注：${req.note}`
      return { note: { text, data: { item: item.id, already: true, ...(added === null ? {} : { added: { items: added.items.length, outside: added.outside.length } }) } }, rebase: rebased }
    }
    // An enter at a path an item holds is an alias of it; it gives the item the origin it lacked, or replaces one only seen.
    w.facts.push(fact(ctx, how, { kind: 'item.enter', item: newItemId(), path: req.path, fingerprint: fingerprint ?? item.fingerprint, size, ...seenFields(seen), origin, ...noted }))
    const label = `${originLabel(origin.kind === 'made' ? { kind: 'made' } : origin, how)}${generated}`
    const text = item.unknownOrigin ? tr`已补充来源：${label}` : tr`已更正来源：${label}；之前为自动登记：${originLabel(item.origin, 'observed')}`
    return { note: { text: tr`${text} · 条目 ${item.id}`, data: { item: item.id } }, rebase: rebased }
  }
  const copy = req.kind === 'place' && req.previous !== null ? copyPath(ctx, item.id, keyOf(item, req.previous.token, req.previous.fingerprint), req.path) : null
  const claimed = req.kind === 'register'
  const basis = origin.kind === 'made' ? { basis: origin.basis } : {}
  const seenNow = { ...(seen.token === null ? {} : { token: seen.token }), ...(seen.modified === null ? {} : { modified: seen.modified }) }
  w.facts.push(fact(ctx, how === 'observed' ? how : claimed ? 'reported' : 'tool', { kind: 'item.revise', item: item.id, base: item.fingerprint, fingerprint, size, ...seenNow, ...basis, held: copy, claimed, ...noted }))
  const text = copy ? tr`已记录内容更新，旧内容已存入历史副本，所有者可恢复` : how === 'observed' ? tr`已记录外部修改（自动登记）` : claimed ? tr`已确认外部修改` : tr`已记录内容更新`
  return { note: { text: tr`${text} · 条目 ${item.id}`, data: { item: item.id } }, rebase: [] }
}

const heard = (note: string): SayAnswer => ({ outcome: 'heard', note })
const refused = (note: string): SayAnswer => ({ outcome: 'not-heard', reason: 'refused', note })
const SAID = { doing: tr`任务`, decided: tr`决策`, note: tr`备注` } as const

/** The versions of an item, oldest first, from its history rows. */
async function versionsOf(ctx: PluginContext, item: ItemId): Promise<Extract<HistoryRow, { kind: 'version' }>[]> {
  const out: Extract<HistoryRow, { kind: 'version' }>[] = []
  for await (const page of pagesOf<HistoryRow>(records(ctx), 'history', `${item}|`)) for (const r of page) if (r.value.kind === 'version') out.push(r.value)
  return out
}

export async function recordSay(w: Writing, req: SayRequest): Promise<{ answer: SayAnswer; rebase: LibraryPath[] }> {
  const { ctx } = w
  const just = (answer: SayAnswer) => ({ answer, rebase: [] })
  const flavor = flavorOf(req.kind)
  if (flavor !== null) {
    if (!req.text) return just(refused(tr`缺少说明：say ${req.kind} "<说明>"`))
    const about = req.about === null ? null : await target(w, req.about)
    if (req.about !== null && !about) return just(refused(tr`文件不存在：${req.about}`))
    w.facts.push(fact(ctx, 'reported', { kind: 'said', flavor, text: req.text, about: about?.id ?? null }))
    return just(heard(tr`${SAID[flavor]}：${req.text}${req.about !== null ? tr`（关于 ${req.about}）` : ''}`))
  }
  if (req.kind === 'basis') {
    const input = req.about ?? req.text
    const subject = input === null ? null : await target(w, input)
    if (!subject) return just(refused(input === null ? tr`缺少条目：say basis <库内路径> --from <库内路径…>` : tr`文件不存在：${input}`))
    const basis = await basisOf(w, req.args.from ?? [], req.args['from-external'] ?? [])
    if ('missing' in basis) return just(refused(tr`文件不存在：${basis.missing}`))
    if (basis.items.length === 0 && basis.outside.length === 0) return just(refused(tr`缺少依据：--from <库内路径…> 或 --from-external "<说明>"`))
    w.facts.push(fact(ctx, 'reported', { kind: 'item.basis', item: subject.id, fingerprint: subject.fingerprint, basis }))
    return just(heard(tr`已补充 ${input} 的依据${basisNote(basis)}`))
  }
  if (req.kind === 'revised') {
    const input = req.about ?? req.text
    const by = req.args.by?.[0]?.trim() || null
    const observed = req.args.observed !== undefined
    if (by !== null && by !== 'owner') return just(refused(tr`say revised 的 --by 只接受 owner：say revised <库内路径> [--by owner]`))
    // What the owner's side saw is the owner's to record, and it cannot know who made the change.
    if (observed && ctx.actor.kind !== 'owner') return just(refused(tr`say revised 的 --observed 仅所有者可用，记录所有者一侧自动检测到的修改。Agent 自己的修改不加 --observed。`))
    if (observed && by !== null) return just(refused(tr`say revised 的 --observed 记录检测到的修改，执行者未知，不能与 --by 同用。`))
    const resolved = input === null ? null : await ctx.tools.resolve(input)
    const path = resolved === null || resolved.region === 'kernel' ? null : (resolved.bundle ?? resolved.path)
    const item = path === null ? undefined : await rowAt(ctx, path)
    if (!item || path === null) return just(refused(tr`文件未登记：${input ?? tr`（未指定）`}。补充来源请用 put <库内路径> --imported 或 --generated。`))
    const [found] = await ctx.tools.what([path])
    if (!found || found.entry === null || (found.kind !== 'file' && found.kind !== 'bundle')) return just(refused(tr`文件不存在：${input}`))
    const token = found.entry.token ?? ''
    const { same, fingerprint } = await sameAsRecorded(ctx, item, token, null)
    // A change only seen is replaced by the claim somebody makes for the same content.
    const seen = item.last.how === 'observed' && item.last.claimed
    const rebased = same && item.token !== token ? [path] : []
    if (same && (observed || !seen)) return { answer: heard(tr`${input} 的内容与记录一致，无需确认修改`), rebase: rebased }
    // The envelope's actor is who the library recognised; what the caller says goes in the body.
    const forOwner = by === 'owner' && ctx.actor.kind !== 'owner'
    const base = same ? ((await versionsOf(ctx, item.id)).at(-2)?.fingerprint ?? null) : item.fingerprint
    const size = found.kind === 'file' ? (found.entry.size ?? item.size) : item.size
    const modified = found.entry.modified === undefined ? {} : { modified: found.entry.modified }
    w.facts.push(fact(ctx, observed ? 'observed' : 'reported', { kind: 'item.revise', item: item.id, base, fingerprint: same ? (fingerprint ?? item.fingerprint) : fingerprint, size, token, ...modified, held: null, claimed: true, ...(forOwner ? { by: 'owner' as const } : {}) }))
    const replaced = same ? tr`，已替换自动登记的记录` : ''
    if (observed) return { answer: heard(tr`已记录 ${input} 的外部修改（自动登记，执行者未知）`), rebase: rebased }
    return { answer: heard(forOwner ? tr`已记录 ${input} 的外部修改为所有者直接修改${replaced}` : tr`已确认 ${input} 的外部修改${replaced}`), rebase: rebased }
  }
  return just(refused(tr`溯源插件不支持此类型：${req.kind}`))
}

export const archiveSide = (from: LibraryPath, to: LibraryPath) => {
  const [a, b] = [archived({ path: from }), archived({ path: to })]
  return a === b ? null : b ? ('in' as const) : ('out' as const)
}

/** The owner commands that delete items, each naming them in its answer's `paths`. */
export const DELETING: ReadonlySet<string> = new Set(['archive purge', 'delete'])

/** The library paths the owner deleted, `archive purge` or `delete`, from its answer. */
export function purged(event: Extract<Event, { face: 'owner' }>): LibraryPath[] {
  if (!DELETING.has(event.command) || event.result.outcome !== 'done') return []
  const paths = (event.result.data as { paths?: unknown } | undefined)?.paths
  return Array.isArray(paths) ? paths.filter((p): p is LibraryPath => typeof p === 'string') : []
}

/**
 * The fact an event makes, if any. Approving a request is no row of its own: the run it approved is
 * the row, carrying who asked, whether the command did it or refused, since the owner decided either way.
 * A read-only command leaves none: it only looks, as `ledger stats` reads the page 统计 as text. The
 * record keeps the command as given and what it did to what, as the command declares; not what it printed.
 * The ledger's own export is kept by what it took out, without where the file went (`exportRecord`).
 */
export function recordOf(event: Event): FactBody | null {
  if (event.face === 'agent') {
    if (event.verb !== 'ask') return null
    const r = event.result
    if (r.outcome === 'asked' && !r.again) {
      const does = r.act ? { does: r.act.kind, ...(r.act.object === null ? {} : { object: r.act.object }) } : {}
      return { kind: 'request', act: 'asked', request: r.request.id, line: r.request.line, why: r.request.why, ...does }
    }
    if (r.outcome === 'withdrawn') return { kind: 'request', act: 'withdrawn', request: r.request.id, line: r.request.line }
    return null
  }
  const r = event.result
  if (event.readOnly || event.command === 'request approve' || r.outcome === 'failed' || (r.outcome === 'refused' && !event.request)) return null
  const exported = event.command === LEDGER_EXPORT.name ? exportRecord(event.args) : null
  const object = exported?.object ?? event.act?.object ?? null
  return {
    kind: 'owner.op',
    command: event.command,
    summary: ownerSummary(r.text),
    destructive: event.destructive,
    line: commandLine(event.command, exported?.args ?? event.args),
    ...(event.act ? { act: event.act.kind, ...(object === null ? {} : { object }) } : {}),
    ...(event.setup ? { setup: true as const } : {}),
    ...(event.request ? { request: { id: event.request.id, by: { kind: 'agent' as const, name: event.request.by.name, grant: event.request.by.grant } } } : {}),
    ...(r.outcome === 'refused' ? { refused: r.reason } : {}),
  }
}

/** A decline's record names the request it turned down, and the agent that had asked, as the request's row says. */
export async function withDeclined(ctx: PluginContext, body: FactBody, event: Event): Promise<FactBody> {
  if (body.kind !== 'owner.op' || event.face !== 'owner' || event.command !== 'request decline' || event.result.outcome !== 'done') return body
  const id = (event.result.data as { request?: unknown } | undefined)?.request
  if (typeof id !== 'string') return body
  const asked = (await getAll<{ by: FactActor }>(records(ctx), 'requests', [id])).get(id)
  return { ...body, declined: { id, by: asked?.by ?? null } }
}

/**
 * An owner command's answer as one line of the record, its lines joined, each absolute path or
 * file URL shortened to its last name: it is read in check, on the scene card and in the activity
 * list, where a name will do and the whole path only crowds the line.
 */
const ownerSummary = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(tr`；`)
    .replace(/(^|[\s：:（(「，,]|file:\/\/)\/(?:[^\s/：:，,。；、）)」]+\/)*([^\s/：:，,。；、）)」]+\/?)/gu, (_, before: string, name: string) => `${before === 'file://' ? '' : before}${name}`)
