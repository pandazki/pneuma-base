// put: placing content in the library, registering what is already there, moving an item. ARCHITECTURE.md
// 「放」. Every change goes through storage with its expectation, under a hold from the write until every
// plugin's records are in; a register reads no content: a glance for a file, the marker for a directory.
import { clearStagedBundle } from './provenance-journal.js'
import { prepareBundleRegistration, preparePlacedProvenance, prepareMovedProvenance, recordRegistration, recoverProvenance } from './provenance.js'
import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { writableContent } from './access.js'
import { openDirectories } from './places.js'
import { hashOutside, outsideDir, outsideFile } from './outside.js'
import { archivedPath, liesWithin, originalPath, parseLibraryPath, regionOf } from './paths.js'
import { eachPlugin, notesOf } from './pipeline.js'
import { storageOf, type Source, type Storage } from './storage.js'
import { enclosingBundle, LEVEL, markBundle, nowOf, ITEM_FILES, ITEM_RULE, whatIs, whatIsOne, type At } from './items.js'
import {
  isFailure,
  isOriginRef,
  type AcceptedPut,
  type Context,
  type Fingerprint,
  type LibraryPath,
  type Note,
  type Origin,
  type PlaceOverExisting,
  type PluginNoteAnswer,
  type PluginProblem,
  type PutRefusal,
  type PutRequest,
  type PutResult,
  type StorageFailure,
  type ItemKind,
  type ThingNow,
} from '@pneuma-base/sdk'
import { tr } from './tr.js'

/**
 * What the target path holds, against the incoming item: nothing; an item of the same kind with the
 * same or different content; a directory without the marker; or something of another kind.
 */
type TargetState = 'missing' | 'same' | 'different' | 'folder' | 'other-kind'
type PutAction = 'accept' | 'copy' | 'move' | 'revise' | 'mark' | { refuse: PutRefusal }

/**
 * ARCHITECTURE.md 第 6 节「放」. The "outside the library or the grant" column is decided before the table by
 * `writableContent`, a path inside a bundle by `enclosingBundle`, an ignored path by storage. A place's
 * incoming item is a file for a file or standard input, a bundle for a directory. For `register` the
 * incoming item is the target itself, so an item there is always "same", and `different` cannot happen.
 */
const PUT_TABLE = {
  register: { missing: { refuse: 'no-such-file' }, same: 'accept', different: 'accept', folder: 'mark', 'other-kind': { refuse: 'no-such-file' } },
  place: { missing: 'copy', same: 'accept', different: 'revise', folder: { refuse: 'would-overwrite' }, 'other-kind': { refuse: 'would-overwrite' } },
  move: {
    missing: 'move',
    same: { refuse: 'would-overwrite' },
    different: { refuse: 'would-overwrite' },
    folder: { refuse: 'would-overwrite' },
    'other-kind': { refuse: 'would-overwrite' },
  },
} as const satisfies Record<PutRequest['kind'], Record<TargetState, PutAction>>

/** A hold lasts this long: a killed put's place stays held at most so long, and a longer write outlives its hold harmlessly. */
const HOLD_FILE_MS = 120_000
const HOLD_DIR_MS = 600_000

/** An accepted put: what the plugins hear, one put or, for an open directory's files, one per page. */
type Accepted = { put: AcceptedPut; more?: AcceptedPut[]; copied: boolean; notes: Note[]; problems: PluginProblem[] }
type Refused = { refused: PutRefusal; subject: string; notes: Note[]; problems: PluginProblem[] }

const refuse = (refused: PutRefusal, subject: string, problems: PluginProblem[] = [], notes: Note[] = []): Refused => ({ refused, subject, notes, problems })

/** A storage refusal or failure as put's: a path the ignore rules cover is ignored, a hold or a changed expectation is busy, a directory over the limit is too many. */
function refusalOf(failure: StorageFailure, subject: string): Refused {
  if (failure.reason === 'noise') return refuse('ignored', subject)
  if (failure.reason === 'held' || failure.reason === 'refused' || failure.reason === 'busy') return refuse('busy', subject)
  if (failure.reason === 'too_many') return refuse('too-many', tr`${subject}（至少 ${failure.at_least ?? ITEM_FILES} 个文件）`)
  if (failure.reason === 'no_such_place' || failure.reason === 'not_a_file' || failure.reason === 'not_a_dir') return refuse('no-such-file', subject)
  if (failure.reason === 'outside') return refuse('outside-library', subject)
  if (failure.reason === 'kept_out') {
    const paths = failure.paths ?? []
    const listed = paths.length < (failure.at_least ?? 0) ? tr`${paths.join(tr`、`)} 等 ${failure.at_least} 项` : paths.join(tr`、`)
    return refuse('kept-out', tr`${subject} 中的 ${listed}`)
  }
  throw new Error(failure.detail ? tr`存储未能完成添加（${failure.reason}：${failure.detail}）：${subject}` : tr`存储未能完成添加（${failure.reason}）：${subject}`)
}

/**
 * A put. The places it changes are held from before the write until every plugin's `onPut` is done, so
 * whoever looks meanwhile sees them held, not as items nobody registered or items gone.
 */
export async function put(req: PutRequest, ctx: Context): Promise<PutResult> {
  const references = req.kind === 'move' ? [] : req.references ?? []
  if (!Array.isArray(references) || references.length > 64 || !references.every(isOriginRef) || (references.length && req.kind !== 'move' && req.origin.kind !== 'generated')) throw new Error('Invalid origin references')
  const store = storageOf(ctx.library.root)
  const holds: string[] = []
  try {
    const step = req.kind === 'register' ? await register(req, ctx, store, holds) : req.kind === 'place' ? await place(req, ctx, store, holds) : await move(req, ctx, store, holds)
    if ('refused' in step) return { outcome: 'refused', reason: step.refused, subject: step.subject, notes: step.notes, problems: step.problems }
    const told = [step.put, ...(step.more ?? [])].map(one => references.length ? { ...one, references } : one)
    for (const one of told) {
      if (one.kind === 'move' || one.kind === 'place' && one.copied) continue
      await recordRegistration(ctx, one, references)
    }
    const heard = notesOf(
      await eachPlugin(ctx, async (plugin, pctx) => {
        if (!plugin.onPut) return null
        const answers: PluginNoteAnswer[] = []
        for (const one of told) {
          const answer = await plugin.onPut(one, pctx)
          if (answer !== null) answers.push(answer)
        }
        return answers.length <= 1 ? (answers[0] ?? null) : joined(answers)
      }),
    )
    return {
      outcome: 'accepted',
      path: step.put.path,
      fingerprint: step.put.kind === 'register-files' ? null : step.put.fingerprint,
      copied: step.copied,
      notes: [...step.notes, ...heard.notes],
      problems: [...step.problems, ...heard.problems],
    }
  } finally {
    for (const hold of holds) await store.release(hold).catch(() => undefined)
  }
}

/** Several answers of one plugin to one put as one: their notes' texts joined, every problem kept. */
function joined(answers: readonly PluginNoteAnswer[]): PluginNoteAnswer {
  const parts = answers.map((a) => ('problems' in a ? a : { note: a, problems: [] }))
  const notes = parts.flatMap((p) => (p.note === null ? [] : [p.note]))
  const note = notes.length === 0 ? null : { text: notes.map((n) => n.text).join('\n'), data: notes.map((n) => n.data ?? null) }
  return { note, problems: parts.flatMap((p) => p.problems) }
}

/** Holds these places for this put; a place another write holds refuses it as busy. */
async function holdFor(store: Storage, holds: string[], places: readonly LibraryPath[], ttl: number): Promise<string | Refused> {
  const held = await store.hold(places, ttl)
  if (isFailure(held)) return refusalOf(held, places.join(tr`、`))
  holds.push(held.hold)
  return held.hold
}

/** A path the agent face writes: in the content, in the grant, and not inside a bundle. */
async function writable(ctx: Context, store: Storage, input: string): Promise<{ path: LibraryPath } | Refused> {
  const target = writableContent(ctx, input)
  if (!target.ok) return refuse(target.reason, input)
  const bundle = await enclosingBundle(store, target.path)
  return bundle === null ? { path: target.path } : refuse('inside-bundle', bundle)
}

const stateOfAt = (at: At): Exclude<TargetState, 'same' | 'different'> | ItemKind =>
  at.kind === 'none' ? 'missing' : at.kind === 'folder' ? 'folder' : at.kind === 'other' ? 'other-kind' : at.kind

async function register(req: Extract<PutRequest, { kind: 'register' }>, ctx: Context, store: Storage, holds: string[]): Promise<Accepted | Refused> {
  // What the owner's side saw is the owner's to record: an agent says where an item came from.
  if (req.observed && ctx.actor.kind !== 'owner') return refuse('agent-session', req.path)
  const target = await writable(ctx, store, req.path)
  if ('refused' in target) return target
  await recoverProvenance(ctx, target.path)
  const origin = await parseOrigin(ctx, store, req.origin)
  if ('refused' in origin) return origin
  const at = await whatIsOne(store, target.path)
  if (at.failed === 'noise') return refuse('ignored', req.path)
  const s = stateOfAt(at)
  const action = PUT_TABLE.register[s === 'file' || s === 'bundle' ? 'same' : s]
  if (typeof action === 'object') return refuse(action.refuse, req.path)
  const open = action === 'mark' ? await openDirectories(ctx) : { dirs: [], problems: [] }
  const step = open.dirs.includes(target.path) ? await registerFiles(req, store, holds, target.path, origin) : await registerOne(req, ctx, store, holds, at, action === 'mark', origin)
  return { ...step, problems: [...open.problems, ...step.problems] }
}

/** A register of one item at `at`: a file as it is, or a directory marked as one item first (`mark`). */
async function registerOne(req: Extract<PutRequest, { kind: 'register' }>, ctx: Context, store: Storage, holds: string[], at: At, mark: boolean, origin: Origin): Promise<Accepted | Refused> {
  const hold = await holdFor(store, holds, [at.path], at.kind === 'file' ? HOLD_FILE_MS : HOLD_DIR_MS)
  if (typeof hold !== 'string') return hold
  const current = await whatIsOne(store, at.path)
  if (!current.entry || current.entry.token !== at.entry?.token) return refuse('busy', req.path)
  const put: Extract<AcceptedPut, {kind:'register'}> = { kind: 'register', path: at.path, fingerprint: null, now: nowOf(current.entry, mark ? 'bundle' : current.kind),
    origin, note: given(req.note ?? null), ...(req.observed ? { observed: true } : {}) }
  if (mark) {
    const prepared = await prepareBundleRegistration(ctx, put, req.references ?? [])
    const marked = await markBundle(store, at.path, hold, prepared.marker)
    if (isFailure(marked)) {
      await prepared.receipt.cancel()
      return refusalOf(marked, req.path)
    }
    const now = await whatIsOne(store, at.path)
    if (!now.entry) return refuse('busy', req.path)
    put.now = nowOf(now.entry, now.kind)
    await prepared.receipt.finish(put.now.token)
  }
  return { put, copied: false, notes: [], problems: [] }
}

/**
 * A register of an open directory: the loose files of its one level, LEVEL at a time from its overview,
 * each held and told as storage described it. Its folders, and what lies deeper, are not touched.
 */
async function registerFiles(req: Extract<PutRequest, { kind: 'register' }>, store: Storage, holds: string[], dir: LibraryPath, origin: Origin): Promise<Accepted | Refused> {
  const puts: AcceptedPut[] = []
  let after: string | undefined
  for (;;) {
    const page = await store.overview(dir, { limit: LEVEL, ...(after === undefined ? {} : { after }) })
    if (isFailure(page)) return refusalOf(page, req.path)
    const files = page.entries.filter((e) => e.kind === 'file' && e.token !== undefined)
    if (files.length > 0) {
      const hold = await holdFor(store, holds, files.map((f) => f.place as LibraryPath), HOLD_FILE_MS)
      if (typeof hold !== 'string') return hold
      puts.push({ kind: 'register-files', path: dir, files: files.map((f) => ({ path: f.place as LibraryPath, now: nowOf(f, 'file') })), origin, note: given(req.note ?? null), ...(req.observed ? { observed: true } : {}) })
    }
    if (page.more === null) break
    after = page.more.after
  }
  const [first, ...more] = puts
  if (first === undefined) return refuse('no-such-file', tr`${req.path}（此层级没有文件）`)
  return { put: first, more, copied: false, notes: [], problems: [] }
}

/** Where a place's content comes from, as storage takes it, with its fingerprint when it is a file read here or a place in the store. */
type Incoming = { source: Source; kind: ItemKind; size: number | null; fingerprint: () => Promise<Fingerprint | null> }

/**
 * The incoming content. A file or directory outside the library is read by storage as it copies; a
 * file inside the library is copied from its place; standard input is bytes. Null when there is no such file.
 */
async function incomingOf(ctx: Context, store: Storage, from: Extract<PutRequest, { kind: 'place' }>['from']): Promise<Incoming | Refused> {
  const { root } = ctx.library
  if (from.kind === 'stdin') {
    const fingerprint = createHash('sha256').update(from.content).digest('hex') as Fingerprint
    return { source: { data: from.content }, kind: 'file', size: from.content.byteLength, fingerprint: async () => fingerprint }
  }
  // This machine's grants, secrets and records of its libraries are no library's content.
  if (liesWithin(from.path, ctx.home)) return refuse('machine-state', from.path)
  const inside = parseLibraryPath(root, from.path)
  if (from.kind === 'file') {
    if (inside !== null && isAbsolute(from.path)) {
      if (regionOf(inside) === 'kernel') return refuse('outside-library', from.path)
      const at = await whatIsOne(store, inside)
      if (at.kind !== 'file' || at.entry === null) return refuse('no-such-file', from.path)
      return { source: { place: inside }, kind: 'file', size: at.entry.size ?? null, fingerprint: async () => (await contentOf(store, inside))?.fingerprint ?? null }
    }
    const file = await outsideFile(from.path)
    if (file === null) return refuse('no-such-file', from.path)
    let print: Promise<Fingerprint> | null = null
    return { source: { path: file.path }, kind: 'file', size: file.size, fingerprint: () => (print ??= hashOutside(file.path)) }
  }
  const dir = await outsideDir(from.path)
  if (dir === null) return refuse('no-such-file', from.path)
  if (overlapsLibrary(root, dir)) return refuse('outside-library', from.path)
  return { source: { path: dir }, kind: 'bundle', size: null, fingerprint: async () => null }
}

async function contentOf(store: Storage, place: LibraryPath) {
  const answer = await store.content(place)
  return isFailure(answer) ? null : answer
}

async function place(req: Extract<PutRequest, { kind: 'place' }>, ctx: Context, store: Storage, holds: string[]): Promise<Accepted | Refused> {
  const target = await writable(ctx, store, req.to)
  if ('refused' in target) return target
  await recoverProvenance(ctx, target.path)
  const origin = await parseOrigin(ctx, store, req.origin)
  if ('refused' in origin) return origin
  const incoming = await incomingOf(ctx, store, req.from)
  if ('refused' in incoming) return incoming
  const at = await whatIsOne(store, target.path)
  if (at.failed === 'noise') return refuse('ignored', req.to)
  if (req.expect !== undefined && (at.entry?.token ?? 'empty') !== req.expect) return refuse('busy', req.to)
  const source = req.from.kind === 'stdin' ? { kind: 'stdin' as const } : { kind: req.from.kind, path: req.from.path }
  const note = given(req.note ?? null)

  // Same content is decided by reading only when it could be: a file of the same size. A directory onto a bundle is taken as different.
  const s = stateOfAt(at)
  let current: Fingerprint | null = null
  let state: TargetState
  if (s !== incoming.kind) state = s === 'file' || s === 'bundle' ? 'other-kind' : s
  else if (s === 'bundle' || at.entry?.size !== incoming.size) state = 'different'
  else {
    current = (await contentOf(store, target.path))?.fingerprint ?? null
    state = current !== null && current === (await incoming.fingerprint()) ? 'same' : 'different'
  }

  const action: PutAction = PUT_TABLE.place[state]
  if (typeof action === 'object') return refuse(action.refuse, req.to)
  const accepted = (fingerprint: Fingerprint, now: ThingNow, copied: boolean, previous: { token: string; fingerprint: Fingerprint | null } | null, notes: Note[] = [], problems: PluginProblem[] = []): Accepted => ({
    put: { kind: 'place', path: target.path, fingerprint, now, origin, note, source, copied, previous },
    copied,
    notes,
    problems,
  })
  if (action === 'accept') {
    const hold = await holdFor(store, holds, [target.path], HOLD_FILE_MS)
    if (typeof hold !== 'string') return hold
    const observed = await whatIsOne(store, target.path)
    if (observed.entry?.token !== at.entry?.token) return refuse('busy', req.to)
    const fingerprint = (await incoming.fingerprint()) as Fingerprint
    return accepted(fingerprint, nowOf(at.entry as NonNullable<At['entry']>, at.kind), false, null)
  }
  if (action !== 'copy' && action !== 'revise') throw new Error(`the put table places only by copying or revising, not ${action}`)

  const hold = await holdFor(store, holds, [target.path], incoming.kind === 'file' ? HOLD_FILE_MS : HOLD_DIR_MS)
  if (typeof hold !== 'string') return hold
  let notes: Note[] = []
  let problems: PluginProblem[] = []
  let previous: { token: string; fingerprint: Fingerprint | null } | null = null
  if (action === 'revise') {
    // Ask every plugin that keeps replaced content; replace when at least one kept it.
    const token = at.entry?.token ?? ''
    const over: PlaceOverExisting = { path: target.path, token, current, incoming: await incoming.fingerprint() }
    const asked = await eachPlugin(ctx, (plugin, pctx) => plugin.revise?.(over, pctx))
    const held = asked.values.flatMap(({ plugin, value }) => (value.outcome === 'held' ? [{ plugin, note: value.note }] : []))
    const declined = asked.values.flatMap(({ plugin, value }) => (value.outcome === 'declined' ? [{ plugin, text: value.reason }] : []))
    if (held.length === 0) return refuse('would-overwrite', req.to, asked.problems, declined)
    notes = held.flatMap(({ plugin, note }) => (note === null ? [] : [{ plugin, text: note }]))
    problems = asked.problems
    previous = { token, fingerprint: current }
  }
  const expect = action === 'copy' ? 'empty' : (at.entry?.token ?? 'empty')
  const stage = store.own('kernel')
  const stagePath = incoming.kind === 'bundle' ? (await clearStagedBundle(ctx, target.path)) + '/' + randomUUID() : ''
  try {
    // A directory has no digest before storage copies it. Keep that copy private until
    // the receipt names its digest, and publish from the exact bytes storage inspected.
    let payload = incoming.source
    let digest = await incoming.fingerprint()
    if (incoming.kind === 'bundle') {
      const staged = await stage.write(stagePath, incoming.source, 'empty', { rule: ITEM_RULE, limit: ITEM_FILES })
      if (isFailure(staged)) return refusalOf(staged, req.from.kind === 'stdin' ? '-' : req.from.path)
      payload = { records: 'kernel', place: stagePath }
      digest = staged.fingerprint
    }
    if (!digest) return refuse('busy', req.to)
    if (req.from.kind === 'directory' && req.from.expectedFingerprint !== undefined && digest !== req.from.expectedFingerprint) return refuse('content-mismatch', req.to)
    const prepared = await preparePlacedProvenance(ctx, {
      kind: 'place', path: target.path, fingerprint: digest, origin, note, source, copied: true, previous,
      now: { token: '', kind: incoming.kind, size: incoming.size, files: null, modifiedAt: ctx.now },
    }, req.references ?? [])
    const written = await store.write(target.path, payload, expect, { hold, ...(incoming.kind === 'bundle' ? { rule: ITEM_RULE, limit: ITEM_FILES } : {}) })
    if (isFailure(written)) {
      await prepared.cancel()
      if (written.side === 'from') return refusalOf({ ...written, reason: written.reason === 'noise' ? 'no_such_place' : written.reason }, req.from.kind === 'stdin' ? '-' : req.from.path)
      return refusalOf(written, req.to)
    }
    let entry = written.entry
    if (incoming.kind === 'bundle') {
      const marked = await markBundle(store, target.path, hold)
      if (isFailure(marked)) return refusalOf(marked, req.to)
      entry = (await whatIsOne(store, target.path)).entry ?? entry
    }
    const result = accepted(written.fingerprint, nowOf(entry, incoming.kind, { bytes: written.bytes, ...(written.files === undefined ? {} : { files: written.files }) }), true, previous, notes, problems)
    if (written.fingerprint === digest) {
      await prepared.finish(entry.token ?? '')
    } else {
      // The outside file changed while storage was copying it. Record the bytes actually placed.
      if (result.put.kind === 'place') await recordRegistration(ctx, result.put, req.references ?? [])
      await prepared.cancel()
    }
    return result
  } finally {
    if (stagePath) await clearStagedBundle(ctx, target.path)
  }
}

async function move(req: Extract<PutRequest, { kind: 'move' }>, ctx: Context, store: Storage, holds: string[]): Promise<Accepted | Refused> {
  const from = await writable(ctx, store, req.from)
  if ('refused' in from) return from
  const to = await writable(ctx, store, req.to)
  if ('refused' in to) return to
  await recoverProvenance(ctx, from.path)
  await recoverProvenance(ctx, to.path)
  const [source, there] = await whatIs(store, [from.path, to.path]) as [At, At]
  if (source.failed === 'noise') return refuse('ignored', req.from)
  if (source.kind !== 'file' && source.kind !== 'bundle') return refuse('no-such-file', req.from)
  if (there.failed === 'noise') return refuse('ignored', req.to)
  const action: PutAction = PUT_TABLE.move[there.kind === 'none' ? 'missing' : there.kind === 'folder' ? 'folder' : there.kind === 'other' ? 'other-kind' : there.kind === source.kind ? 'different' : 'other-kind']
  if (typeof action === 'object') return refuse(action.refuse, req.to)
  const hold = await holdFor(store, holds, [from.path, to.path], source.kind === 'file' ? HOLD_FILE_MS : HOLD_DIR_MS)
  if (typeof hold !== 'string') return hold
  const prepared = await prepareMovedProvenance(ctx, from.path, to.path, source.kind)
  const moved = await store.move(from.path, to.path, { from: source.entry?.token ?? '', to: 'empty' }, { hold })
  if (isFailure(moved)) {
    await prepared.cancel()
    return refusalOf(moved, req.to)
  }
  await prepared.finish(moved.entry.token ?? '')
  return { put: { kind: 'move', from: from.path, path: to.path, fingerprint: null, now: nowOf(moved.entry, source.kind) }, copied: false, notes: [], problems: [] }
}

/** Whether the directory `source` lies in the library or holds it, however it is spelled; copying either would copy the library into itself. */
function overlapsLibrary(root: string, dir: string): boolean {
  return liesWithin(dir, root) || liesWithin(root, dir)
}

/** A form's field left empty means not given, as for owner commands. */
const given = (text: string | null) => (text === null || text.trim() === '' ? null : text.trim())

/**
 * A generated origin names items of the library that are there, in the main area or archived. A path
 * inside a bundle names the bundle, which is the item. Empty fields count as not given.
 */
async function parseOrigin(ctx: Context, store: Storage, origin: Origin<string>): Promise<Origin | Refused> {
  if (origin.kind === 'imported') return { kind: 'imported', source: given(origin.source), by: given(origin.by), ...(origin.via === undefined ? {} : { via: origin.via }) }
  const { root } = ctx.library
  const from: LibraryPath[] = []
  for (const input of origin.from.flatMap((f) => given(f) ?? [])) {
    const path = parseLibraryPath(root, input)
    if (path === null || regionOf(path) === 'kernel') return refuse('outside-library', input)
    const item = await itemNamed(store, path)
    if (item === null) return refuse('no-such-file', input)
    from.push(item)
  }
  return { kind: 'generated', from, outside: origin.outside.flatMap((o) => given(o) ?? []) }
}

/** The item at `path`, or the bundle it lies in, looked for in the main area and then archived; named as `path` is. */
async function itemNamed(store: Storage, path: LibraryPath): Promise<LibraryPath | null> {
  for (const candidate of regionOf(path) === 'content' ? [path, archivedPath(path)] : [path]) {
    const bundle = await enclosingBundle(store, candidate)
    if (bundle !== null) return candidate === path ? bundle : (originalPath(bundle) ?? bundle)
    const at = await whatIsOne(store, candidate)
    if (at.kind === 'file' || at.kind === 'bundle') return path
  }
  return null
}
