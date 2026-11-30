import { createHash } from 'node:crypto'
import { isFailure, type Context, type Fingerprint, type LibraryPath } from '@pneuma-base/sdk'
import { isObject } from './call.js'
import { mayRead, mayWrite } from './access.js'
import { fingerprintOf, whatIsOne, markBundle, BUNDLE_MARKER, ITEM_RULE, ITEM_FILES } from './items.js'
import { bindings, isFact, recordsOf, type Fact } from './provenance-store.js'
import { storageOf } from './storage.js'

/** The kernel's private write-ahead receipt. Only completed facts enter the portable stream. */
type Intent = { target: LibraryPath; facts: Fact[] } & (
  | { fingerprint: Fingerprint; from?: LibraryPath; bundle?: true; marker?: never }
  | { marker: string; from?: never; bundle?: never; fingerprint?: never }
)
export type Prepared = { finish(token: string): Promise<void>; cancel(): Promise<void> }
const pendingPath = (path: LibraryPath) => 'pending-provenance/' + createHash('sha256').update(path).digest('hex')
const journal = (ctx: Context) => storageOf(ctx.library.root).own('kernel')

/** Only while holding the target. A retry can discard an interrupted writer's private staging copy. */
export async function clearStagedBundle(ctx: Context, path: LibraryPath): Promise<string> {
  const group = 'provenance-stage/' + createHash('sha256').update(path).digest('hex')
  const own = journal(ctx)
  const [at] = await own.glance([group])
  if (at && 'token' in at && at.token) {
    const cleared = await own.remove(group, at.token)
    if (isFailure(cleared)) throw new Error('Could not clear abandoned staging for ' + path)
  }
  return group
}
export const noop: Prepared = { finish: async () => {}, cancel: async () => {} }

async function finish(ctx: Context, intent: Intent, token: string): Promise<void> {
  const facts = intent.facts.map((f) =>
    f.path === intent.target ? { ...f, binding: { ...f.binding, token }, ...(f.version ? { version: { ...f.version, token } } : {}) } : f,
  )
  await recordsOf(ctx).append(facts)
}

export async function prepare(ctx: Context, intent: Intent): Promise<Prepared> {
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
  return {
    cancel,
    finish: async (token) => {
      await finish(ctx, intent, token)
      await cancel()
    },
  }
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
  if (
    !isObject(value) ||
    typeof value.target !== 'string' ||
    (value.target !== path && value.from !== path) ||
    (typeof value.fingerprint !== 'string' && typeof value.marker !== 'string') ||
    !Array.isArray(value.facts) ||
    !value.facts.length ||
    !value.facts.every(isFact) ||
    (value.from !== undefined && typeof value.from !== 'string') ||
    !value.facts.every((f) => f.path === value.target || f.path === value.from)
  ) {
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
      if (!mayWrite(ctx, target)) return true
      const content = await store.content(target, { rule: ITEM_RULE, limit: ITEM_FILES })
      if (isFailure(content) || content.fingerprint !== intent.fingerprint) return true
      if (isFailure(await markBundle(store, target, held.hold))) return true
      at = await whatIsOne(store, target)
    }
    if (!at.entry?.token || (at.kind !== 'file' && at.kind !== 'bundle')) return true
    const records = recordsOf(ctx)
    const head = (await bindings(records, [target])).get(target)
    const dest = intent.facts.find((f) => f.path === target)
    if (!dest) return true
    if (head?.id !== dest.binding.id) {
      if (intent.marker) {
        const marker = await store.read(target + '/' + BUNDLE_MARKER, { length: 512 })
        if (isFailure(marker) || !marker.data || marker.size !== marker.length) return true
        if (new TextDecoder().decode(marker.data).trim() !== JSON.stringify({ format: 1, registration: intent.marker })) return true
      } else if ((await fingerprintOf(store, target, at.kind))?.fingerprint !== intent.fingerprint) return true
      await finish(ctx, intent, at.entry.token)
    }
    for (const pending of paths.map(pendingPath)) {
      const [g] = await own.glance([pending])
      if (g && 'token' in g && g.token) await own.remove(pending, g.token)
    }
    if (intent.bundle) await clearStagedBundle(ctx, target)
    return false
  } finally {
    await store.release(held.hold)
  }
}
