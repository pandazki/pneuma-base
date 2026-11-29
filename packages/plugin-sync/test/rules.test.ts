// The sync rule table (ARCHITECTURE.md「同步」) as a pure decision per path, the plan that keeps every
// content that would vanish but what the owner deleted on purpose, and the executor over two
// in-memory sides. No content is lost; the owner may drop it (CONTEXT 2.14).
import { createHash, randomUUID } from 'node:crypto'
import type { Fingerprint, LibraryPath } from '@pneuma-base/kernel'
import { describe, expect, it } from 'vitest'
import { baselineAfter, execute, settledBy, type SideIO, type Sides } from '../src/execute.js'
import { conflictName, conflictOrigin, decide, plan, type Deletion, type Files, type Plan } from '../src/rules.js'

const fp = (content: string) => createHash('sha256').update(content).digest('hex') as Fingerprint
const A = fp('a')
const B = fp('b')
const C = fp('c')
const p = (path: string) => path as LibraryPath
const files = (entries: Record<string, string>): Files => new Map(Object.entries(entries).map(([path, content]) => [p(path), fp(content)]))
const namer = (path: LibraryPath, n: number) => conflictName(path, 'm1', '20261125T080000Z', n)
const planOf = (local: Record<string, string>, target: Record<string, string>, base: Record<string, string>, deleted: Deletion[] = []) =>
  plan({ local: files(local), target: files(target), base: files(base), deleted }, namer)
const gone = (path: string, content: string): Deletion => ({ path: p(path), fingerprint: fp(content) })

describe('decide', () => {
  it('answers each cell of the table, with the base and without it (first sync, or the baseline was lost)', () => {
    const cases: [string, Fingerprint | null, Fingerprint | null, Fingerprint | null, ReturnType<typeof decide>][] = [
      ['unchanged / unchanged: nothing', A, A, A, 'keep'],
      ['changed / unchanged: push', B, A, A, 'push'],
      ['unchanged / changed: pull', A, B, A, 'pull'],
      ['changed / changed, the same: nothing (base moves on)', B, B, A, 'keep'],
      ['changed / changed, different: conflict', B, C, A, 'conflict'],
      ['deleted / unchanged: drop the target copy', null, A, A, 'drop'],
      ['unchanged / deleted: drop the local copy', A, null, A, 'drop'],
      ['deleted / changed: pull', null, B, A, 'pull'],
      ['changed / deleted: push', B, null, A, 'push'],
      ['deleted / deleted: nothing', null, null, A, 'keep'],
      ['no base, here only: copy it there', A, null, null, 'push'],
      ['no base, there only: copy it here', null, A, null, 'pull'],
      ['no base, on both, equal: nothing', A, A, null, 'keep'],
      ['no base, on both, different: conflict, keep both', A, B, null, 'conflict'],
    ]
    for (const [name, local, target, base, expected] of cases) expect(decide(local, target, base), name).toBe(expected)
  })
})

const kinds = (r: Plan) => r.steps.map((s) => (s.kind === 'keep' ? `keep ${s.from}:${s.path} -> ${s.to} (${s.as})` : s.kind === 'copy' ? `copy ${s.from}:${s.path}` : `remove ${s.side}:${s.path}`))

type PlanRow = { name: string; local: Record<string, string>; target: Record<string, string>; base: Record<string, string>; deleted?: Deletion[]; kinds: string[]; as?: unknown[]; end?: [string, Fingerprint][]; conflicts?: { path: string; copy: string }[] }

/** Each row's plan: its steps, and where given, how each removal counts, what both sides end with and the conflicts it reports. */
function planRows(rows: PlanRow[]) {
  for (const row of rows) {
    const r = planOf(row.local, row.target, row.base, row.deleted)
    expect(kinds(r), row.name).toEqual(row.kinds)
    if (row.as) expect(r.steps.map((s) => s.kind === 'remove' && s.as), row.name).toEqual(row.as)
    if (row.end) expect([...r.end], row.name).toEqual(row.end)
    if (row.conflicts) expect(r.conflicts, row.name).toEqual(row.conflicts)
  }
}

describe('plan', () => {
  it('keeps what would vanish', () => {
    planRows([
      { name: 'a move here removes the old path there and copies the new one there', local: { 'b.md': 'x' }, target: { 'a.md': 'x' }, base: { 'a.md': 'x' }, kinds: ['copy local:b.md', 'remove target:a.md'] },
      { name: 'a move there removes the old path here and copies the new one here', local: { 'a.md': 'x' }, target: { 'b.md': 'x' }, base: { 'a.md': 'x' }, kinds: ['copy target:b.md', 'remove local:a.md'] },
      { name: 'deleted here with no other copy: the remaining copy goes to _archive/ on both sides', local: {}, target: { 'n/a.md': 'x' }, base: { 'n/a.md': 'x' }, kinds: ['keep target:n/a.md -> _archive/n/a.md (archive)', 'remove target:n/a.md'], end: [[p('_archive/n/a.md'), fp('x')]] },
      { name: 'deleted there with no other copy', local: { 'a.md': 'x' }, target: {}, base: { 'a.md': 'x' }, kinds: ['keep local:a.md -> _archive/a.md (archive)', 'remove local:a.md'] },
      { name: 'two deleted paths with the same content keep it once, not zero times', local: {}, target: { 'a.md': 'x', 'b.md': 'x' }, base: { 'a.md': 'x', 'b.md': 'x' }, kinds: ['keep target:a.md -> _archive/a.md (archive)', 'remove target:a.md', 'remove target:b.md'] },
      { name: 'a push archives the overwritten content first when it survives nowhere else', local: { 'a.md': 'new' }, target: { 'a.md': 'old' }, base: { 'a.md': 'old' }, kinds: ['keep target:a.md -> _archive/a.md (archive)', 'copy local:a.md'] },
      { name: 'and not when it is kept elsewhere (a held copy that goes along)', local: { 'a.md': 'new', '.pneuma-base/ledger/held/i/a.md': 'old' }, target: { 'a.md': 'old' }, base: { 'a.md': 'old' }, kinds: ['copy local:.pneuma-base/ledger/held/i/a.md', 'copy local:a.md'] },
      {
        name: 'a conflict keeps the local version in place and the target version as a conflict copy on both sides',
        local: { 'n/plan.md': 'mine' },
        target: { 'n/plan.md': 'theirs' },
        base: { 'n/plan.md': 'base' },
        kinds: ['keep target:n/plan.md -> n/plan.conflict-m1-20261125T080000Z.md (conflict)', 'copy local:n/plan.md'],
        conflicts: [{ path: 'n/plan.md', copy: 'n/plan.conflict-m1-20261125T080000Z.md' }],
      },
      {
        name: 'a conflict whose target version is already kept (a rerun after a crash) makes no second copy',
        local: { 'plan.md': 'mine', 'plan.conflict-m1-20261125T070000Z.md': 'theirs' },
        target: { 'plan.md': 'theirs' },
        base: { 'plan.md': 'base' },
        kinds: ['copy local:plan.conflict-m1-20261125T070000Z.md', 'copy local:plan.md'],
        conflicts: [{ path: 'plan.md', copy: 'plan.conflict-m1-20261125T070000Z.md' }],
      },
      {
        name: 'an archive name already taken gets the first eight characters of the fingerprint',
        local: { '_archive/a.md': 'older' },
        target: { '_archive/a.md': 'older', 'a.md': 'x' },
        base: { '_archive/a.md': 'older', 'a.md': 'x' },
        kinds: [`keep target:a.md -> _archive/a.${fp('x').slice(0, 8)}.md (archive)`, 'remove target:a.md'],
      },
      {
        name: 'archived or kernel files the other side deleted are restored in place, not archived again',
        local: {},
        target: { '_archive/old.md': 'o', '.pneuma-base/ledger/held/i/f/a.md': 'h' },
        base: { '_archive/old.md': 'o', '.pneuma-base/ledger/held/i/f/a.md': 'h' },
        kinds: ['keep target:.pneuma-base/ledger/held/i/f/a.md -> .pneuma-base/ledger/held/i/f/a.md (restore)', 'keep target:_archive/old.md -> _archive/old.md (restore)'],
      },
    ])
  })

  it('lets go of what the owner deleted on purpose', () => {
    const held = '.pneuma-base/ledger/held/i/f/a.md'
    const base = { 'n/a.md': 'x', '_archive/old.md': 'o', [held]: 'h' }
    const all = [gone('n/a.md', 'x'), gone('_archive/old.md', 'o'), gone(held, 'h')]
    planRows([
      {
        name: 'deleted here: the copies there are removed, in the content, the archive and the records alike, and nothing is kept',
        local: {},
        target: base,
        base,
        deleted: all,
        kinds: [`remove target:${held}`, 'remove target:_archive/old.md', 'remove target:n/a.md'],
        as: ['deleted', 'deleted', 'deleted'],
        end: [],
      },
      { name: 'deleted there: the copies here are removed', local: base, target: {}, base, deleted: all, kinds: [`remove local:${held}`, 'remove local:_archive/old.md', 'remove local:n/a.md'] },
      { name: 'other content put here afterwards replaces the deleted content, which is not kept', local: { '_archive/old.md': 'new' }, target: { '_archive/old.md': 'o' }, base, deleted: all, kinds: ['copy local:_archive/old.md'] },
      { name: 'other content put there afterwards', local: { '_archive/old.md': 'o' }, target: { '_archive/old.md': 'new' }, base, deleted: all, kinds: ['copy target:_archive/old.md'] },
      { name: 'reaching a side that changed the file: the change is not the deleted content and goes over', local: { 'a.md': 'changed' }, target: {}, base: { 'a.md': 'x' }, deleted: [gone('a.md', 'x')], kinds: ['copy local:a.md'] },
      { name: 'once the base no longer holds the deleted content, content put back follows the ordinary rules', local: {}, target: { 'a.md': 'x' }, base: {}, deleted: [gone('a.md', 'x')], kinds: ['copy target:a.md'] },
      { name: 'a path removed by hand whose content is not the deleted one is kept', local: {}, target: { 'a.md': 'y' }, base: { 'a.md': 'y' }, deleted: [gone('a.md', 'x')], kinds: ['keep target:a.md -> _archive/a.md (archive)', 'remove target:a.md'] },
      { name: 'without a base the deleted content cannot be told from content put back, so it is copied as new', local: { 'a.md': 'x' }, target: {}, base: {}, deleted: [gone('a.md', 'x')], kinds: ['copy local:a.md'] },
      {
        name: 'the same content at a path removed by hand, not on purpose, is still kept once',
        local: {},
        target: { 'a.md': 'x', 'b.md': 'x' },
        base: { 'a.md': 'x', 'b.md': 'x' },
        deleted: [gone('a.md', 'x')],
        kinds: ['keep target:b.md -> _archive/b.md (archive)', 'remove target:a.md', 'remove target:b.md'],
      },
    ])
  })
})

describe('conflict copy names', () => {
  it('put the marker before the extension, and read back the original', () => {
    for (const [path, copy] of [
      ['n/plan.md', 'n/plan.conflict-m1-20261125T080000Z.md'],
      ['Makefile', 'Makefile.conflict-m1-20261125T080000Z'],
      ['.env', '.env.conflict-m1-20261125T080000Z'],
      ['a/b.tar.gz', 'a/b.tar.conflict-m1-20261125T080000Z.gz'],
    ]) {
      expect(namer(p(path as string), 1)).toBe(copy)
      expect(conflictOrigin(p(copy as string))).toBe(path)
    }
    expect(namer(p('n/plan.md'), 2)).toBe('n/plan.conflict-m1-20261125T080000Z-2.md')
    expect(conflictOrigin(p('n/plan.conflict-m1-20261125T080000Z-2.md'))).toBe('n/plan.md')
    expect(conflictOrigin(p('n/plan.md'))).toBeNull()
  })
})

// ---- the executor, against two in-memory sides ----

const staging = new Map<string, Uint8Array>()
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex') as Fingerprint

/** A side in memory. What the plan saw is what `list` answered last. */
class Memory implements SideIO {
  readonly files = new Map<string, Uint8Array>()
  private seen = new Map<string, Fingerprint>()
  constructor(entries: Record<string, string>) {
    for (const [path, content] of Object.entries(entries)) this.files.set(path, Buffer.from(content))
  }
  private now(key: LibraryPath): Fingerprint | null {
    const bytes = this.files.get(key)
    return bytes ? sha(bytes) : null
  }
  async list() {
    this.seen = new Map([...this.files].map(([path, bytes]) => [p(path), sha(bytes)]))
    return new Map(this.seen) as Map<LibraryPath, Fingerprint>
  }
  async stage(key: LibraryPath, fingerprint: Fingerprint) {
    const bytes = this.files.get(key)
    if (!bytes || sha(bytes) !== fingerprint) return null
    const path = randomUUID()
    staging.set(path, bytes)
    return { path, dir: false }
  }
  async place(key: LibraryPath, staged: { path: string }, fingerprint: Fingerprint) {
    const now = this.now(key)
    if (now === fingerprint) return true
    if (now !== (this.seen.get(key) ?? null)) return false
    this.files.set(key, staging.get(staged.path) as Uint8Array)
    return true
  }
  async remove(key: LibraryPath, fingerprint: Fingerprint) {
    if (this.now(key) !== fingerprint) return false
    this.files.delete(key)
    return true
  }
}

const sides = (local: Memory, target: Memory): Sides => ({ local, target, discard: (s) => staging.delete(s.path) })

const contents = (side: Memory) => new Set([...side.files.values()].map((b) => Buffer.from(b).toString()))
const sorted = (m: ReadonlyMap<string, string>) => [...m].sort(([a], [b]) => (a < b ? -1 : 1))

/** Every combination of absent, x and y for each of three paths on each of the local side, the target and the base. */
function* states(): Generator<[Record<string, string>, Record<string, string>, Record<string, string>]> {
  const paths = ['a.md', '_archive/a.md', '.pneuma-base/k/f.json']
  const values = [null, 'x', 'y']
  const total = values.length ** (paths.length * 3)
  for (let n = 0; n < total; n++) {
    const pick: (string | null)[] = []
    for (let i = 0, rest = n; i < paths.length * 3; i++, rest = Math.floor(rest / values.length)) pick.push(values[rest % values.length] ?? null)
    const side = (k: number) => Object.fromEntries(paths.flatMap((path, i) => (pick[k * paths.length + i] ? [[path, pick[k * paths.length + i] as string]] : [])))
    yield [side(0), side(1), side(2)]
  }
}

describe('the executor', () => {
  it('in every combination, with nothing or x deleted on purpose at every path, ends with both sides equal to the plan, loses only x where it was the base, and a second plan does nothing', async () => {
    const paths = ['a.md', '_archive/a.md', '.pneuma-base/k/f.json']
    for (const deleted of [[], paths.map((path) => gone(path, 'x'))]) {
      let count = 0
      for (const [l, t, b] of states()) {
        const local = new Memory(l)
        const target = new Memory(t)
        const r = plan({ local: await local.list(), target: await target.list(), base: files(b), deleted }, namer)
        const done = await execute(r, sides(local, target))
        const label = JSON.stringify({ l, t, b, deleted: deleted.length })
        expect(done.failure, label).toBeNull()
        expect(done.skipped, label).toEqual([])
        expect(sorted(await local.list()), label).toEqual(sorted(r.end))
        expect(sorted(await target.list()), label).toEqual(sorted(r.end))
        // A content may go only when it was deleted on purpose and every copy of it sat at a path whose base it was.
        for (const content of new Set([...Object.values(l), ...Object.values(t)])) {
          if (contents(local).has(content)) continue
          const at = paths.filter((path) => l[path] === content || t[path] === content)
          expect(deleted.length > 0 && content === 'x' && at.every((path) => b[path] === 'x'), `${label} lost ${content}`).toBe(true)
        }
        const again = plan({ local: await local.list(), target: await target.list(), base: baselineAfter(r, files(b), done.done), deleted }, namer)
        expect(again.steps, label).toEqual([])
        count++
      }
      expect(count).toBe(3 ** 9)
    }
  })

  it('skips a step whose file changed after the plan, leaving that path out of the new baseline and its deletion record open; settles the records whose steps all ran', async () => {
    const local = new Memory({ 'a.md': 'new' })
    const target = new Memory({ 'a.md': 'old' })
    const r = plan({ local: await local.list(), target: await target.list(), base: files({ 'a.md': 'old' }), deleted: [] }, namer)
    target.files.set('a.md', Buffer.from('edited meanwhile'))
    const done = await execute(r, sides(local, target))
    expect(Buffer.from(target.files.get('a.md') as Uint8Array).toString()).toBe('edited meanwhile')
    expect(done.skipped.map((s) => s.kind)).toEqual(['keep', 'copy'])
    expect(baselineAfter(r, files({ 'a.md': 'old' }), done.done).get(p('a.md'))).toBe(fp('old'))

    const emptied = new Memory({})
    const holding = new Memory({ 'a.md': 'x', 'b.md': 'y' })
    const records = [
      { id: 'ran', deleted: [gone('a.md', 'x')] },
      { id: 'skipped', deleted: [gone('b.md', 'y')] },
      { id: 'nothing to do', deleted: [gone('c.md', 'z')] },
    ]
    const purge = plan({ local: await emptied.list(), target: await holding.list(), base: files({ 'a.md': 'x', 'b.md': 'y' }), deleted: records.flatMap((d) => d.deleted) }, namer)
    holding.files.set('b.md', Buffer.from('changed meanwhile'))
    const purged = await execute(purge, sides(emptied, holding))
    expect(settledBy(purge, purged.done, records)).toEqual(['ran', 'nothing to do'])
    expect(Buffer.from(holding.files.get('b.md') as Uint8Array).toString()).toBe('changed meanwhile')
  })

  it('stops at the first failure and keeps what was done', async () => {
    const local = new Memory({ 'a.md': 'a', 'b.md': 'b' })
    const target = new Memory({})
    let writes = 0
    const place = target.place.bind(target)
    target.place = async (key, staged, fingerprint) => {
      if (++writes > 1) throw new Error('target unreachable')
      return place(key, staged, fingerprint)
    }
    const r = plan({ local: await local.list(), target: new Map(), base: new Map(), deleted: [] }, namer)
    const done = await execute(r, sides(local, target))
    expect(done.failure).toContain('target unreachable')
    expect(done.done).toHaveLength(1)
    expect([...baselineAfter(r, new Map(), done.done).keys()]).toEqual(['a.md'])
  })
})
