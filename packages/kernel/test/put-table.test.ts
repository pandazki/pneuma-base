// K1: the put totalization table (ARCHITECTURE.md 第 6 节「放」), one row per cell.
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentFace, ownerFace, type AcceptedPut, type GrantId, type Origin, type PlaceOverExisting, type Plugin, type PutResult, type ReviseOutcome } from '../src/index.js'
import { fixture, outsideFile, plugin, type Fixture } from './support.js'

const imported = { kind: 'imported', source: null, by: null } as const
const sha = { a: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb' }

function refused(r: PutResult) {
  return r.outcome === 'refused' ? r.reason : `accepted:${r.path}`
}

/** Creates a grant on `area` and reopens the fixture as the agent holding it. */
async function asGrantee(f: Fixture, area: string | null, readOnly = false) {
  const r = await ownerFace.dispatch(
    { ctx: f.ctx, table: new Map(), env: {}, viaGrant: false, confirm: async () => false },
    'grant create',
    { positional: [readOnly ? 'reader' : 'claude'], flags: { agent: ['claude-code'], ...(area === null ? {} : { area: [area] }), ...(readOnly ? { 'read-only': true as const } : {}) } },
  )
  if (r.outcome !== 'done') throw new Error(r.text)
  const grant = (r.data as { grant: { id: GrantId } }).grant
  await f.reopen({ kind: 'agent', name: 'claude-code', grant: grant.id })
}

describe('an origin and a note from a form', () => {
  it('reach onPut with empty fields as not given and the rest trimmed: no source, no by, no empty basis lines; a blank or absent note as null', async () => {
    const seen: AcceptedPut[] = []
    const f = await fixture([plugin('watcher', { onPut: async (req) => (seen.push(req), null) })])
    f.write('src.md', 's')
    f.write('a.md', 'a')
    f.write('b.md', 'b')
    const stdin = (content: string) => ({ kind: 'stdin' as const, content: new TextEncoder().encode(content) })
    await agentFace.put({ kind: 'register', path: 'a.md', origin: { kind: 'imported', source: '  ', by: '' } }, f.ctx)
    await agentFace.put({ kind: 'register', path: 'b.md', origin: { kind: 'generated', from: ['src.md', ''], outside: ['', ' 主人说的 '] } }, f.ctx)
    await agentFace.put({ kind: 'register', path: 'a.md', origin: imported, note: ' 第一稿 ' }, f.ctx)
    await agentFace.put({ kind: 'place', from: stdin('b'), to: 'b.md', origin: imported, note: '按新成本重算' }, f.ctx)
    await agentFace.put({ kind: 'register', path: 'a.md', origin: imported, note: '  ' }, f.ctx)
    await agentFace.put({ kind: 'place', from: stdin('b'), to: 'b.md', origin: imported }, f.ctx)
    expect(seen.slice(0, 2).map((r) => r.kind === 'register' && r.origin)).toEqual([
      { kind: 'imported', source: null, by: null },
      { kind: 'generated', from: ['src.md'], outside: ['主人说的'] },
    ])
    expect(seen.slice(2).map((r) => r.kind !== 'move' && r.note)).toEqual(['第一稿', '按新成本重算', null, null])
  })
})

describe('register', () => {
  it('refuses outside the library, outside the grant and a missing target; accepts a present target as it is, its content not read, by its library path or its absolute path', async () => {
    const f = await fixture()
    f.write('a.md', 'a')
    f.write('d/a.md', 'a')
    f.write('other/a.md', 'a')
    const register = (path: string) => agentFace.put({ kind: 'register', path, origin: imported }, f.ctx)
    for (const [cell, path, reason] of [
      ['a file outside the library', outsideFile('a'), 'outside-library'],
      ['above the root', '../x', 'outside-library'],
      ['the record area', '.pneuma-base/config.json', 'outside-library'],
      ['target missing', 'gone.md', 'no-such-file'],
    ]) {
      expect(refused(await register(path as string)), cell).toBe(reason)
    }
    expect(await register('a.md'), 'target present').toEqual({ outcome: 'accepted', path: 'a.md', fingerprint: null, copied: false, notes: [], problems: [] })
    expect(await register(join(f.root, 'd/a.md')), 'an absolute path inside').toMatchObject({ outcome: 'accepted', path: 'd/a.md' })
    await asGrantee(f, 'work')
    expect(refused(await register('other/a.md')), 'outside the grant').toBe('outside-grant')
  })
})

describe('place', () => {
  it('refuses outside the library, outside the grant or a read-only one, a missing source, and a made origin naming a file that is not there, writing nothing', async () => {
    const f = await fixture()
    f.write('src.md', 's')
    f.write('_archive/old.md', 'o')
    const src = { kind: 'file', path: outsideFile('a') } as const
    const place = (to: string, from: { kind: 'file'; path: string } = src, origin: Origin<string> = imported) => agentFace.put({ kind: 'place', from, to, origin }, f.ctx)
    expect(refused(await place('../a.md')), 'above the root').toBe('outside-library')
    expect(refused(await place('_archive/a.md')), 'into the archive').toBe('outside-library')
    expect(refused(await place('a.md', { kind: 'file', path: '/nonexistent/zzz' })), 'source missing').toBe('no-such-file')

    const generated = (from: string[]) => ({ kind: 'generated' as const, from, outside: [] })
    expect(await place('a.md', src, generated(['src.md', 'gone.md'])), 'made from a file not there').toMatchObject({ outcome: 'refused', reason: 'no-such-file', subject: 'gone.md' })
    expect(() => f.read('a.md')).toThrow(/ENOENT/)
    expect(refused(await place('a.md', src, generated(['src.md', 'old.md']))), 'made from an archived file').toBe('accepted:a.md')

    await asGrantee(f, 'work')
    expect(refused(await place('elsewhere/a.md')), 'outside the grant').toBe('outside-grant')
    expect(refused(await place('work/a.md')), 'inside the grant').toBe('accepted:work/a.md')
    await f.reopen()
    await asGrantee(f, null, true)
    expect(refused(await place('b.md')), 'a read-only grant').toBe('outside-grant')
  })

  it('copies onto a missing target, takes the same content without copying, and refuses different content, the target unchanged, when no plugin revises or the reviser declines or throws', async () => {
    const f = await fixture()
    expect(await agentFace.put({ kind: 'place', from: { kind: 'file', path: outsideFile('a') }, to: 'deep/dir/a.md', origin: imported }, f.ctx)).toEqual({ outcome: 'accepted', path: 'deep/dir/a.md', fingerprint: sha.a, copied: true, notes: [], problems: [] })
    expect(f.read('deep/dir/a.md')).toBe('a')
    f.write('a.md', 'a')
    expect(await agentFace.put({ kind: 'place', from: { kind: 'stdin', content: new TextEncoder().encode('a') }, to: 'a.md', origin: imported }, f.ctx)).toMatchObject({ outcome: 'accepted', copied: false, fingerprint: sha.a })

    const revisers: [string, Plugin[]][] = [
      ['no plugin revises', []],
      ['the reviser declines', [plugin('keeper', { revise: async (): Promise<ReviseOutcome> => ({ outcome: 'declined', reason: 'no' }) })]],
      ['the reviser throws', [plugin('keeper', { revise: async (): Promise<ReviseOutcome> => { throw new Error('disk full') } })]],
    ]
    for (const [cell, plugins] of revisers) {
      const g = await fixture(plugins)
      g.write('a.md', 'old')
      expect(refused(await agentFace.put({ kind: 'place', from: { kind: 'file', path: outsideFile('new') }, to: 'a.md', origin: imported }, g.ctx)), cell).toBe('would-overwrite')
      expect(g.read('a.md'), cell).toBe('old')
    }
  })

  it('target holds different content and a plugin holds the old one: replaced, accepted', async () => {
    const seen: { revise?: PlaceOverExisting; held?: string; put?: AcceptedPut } = {}
    const keeper = plugin('keeper', {
      revise: async (req) => {
        seen.revise = req
        seen.held = f.read(req.path)
        return { outcome: 'held', note: null }
      },
      onPut: async (req) => {
        seen.put = req
        return null
      },
    })
    const f = await fixture([keeper])
    f.write('a.md', 'old')
    const r = await agentFace.put({ kind: 'place', from: { kind: 'file', path: outsideFile('a') }, to: 'a.md', origin: imported }, f.ctx)
    expect(r).toMatchObject({ outcome: 'accepted', copied: true, fingerprint: sha.a, problems: [] })
    expect(f.read('a.md')).toBe('a')
    expect(seen.held).toBe('old')
    expect(seen.revise).toMatchObject({ path: 'a.md', incoming: sha.a })
    expect(seen.put).toMatchObject({ kind: 'place', path: 'a.md', previous: { token: seen.revise?.token, fingerprint: seen.revise?.current ?? null }, copied: true })
  })
})

describe('revise asks every plugin that has the hook', () => {
  type Answer = ReviseOutcome | 'throw'
  /** Three plugins: two revisers answering as given, and one without the hook. Records who was asked. */
  async function overwrite(first: Answer, second: Answer) {
    const asked: string[] = []
    const reviser = (name: string, answer: Answer) =>
      plugin(name, {
        revise: async () => {
          asked.push(name)
          if (answer === 'throw') throw new Error(`${name} broke`)
          return answer
        },
      })
    const f = await fixture([reviser('one', first), plugin('quiet'), reviser('two', second)])
    f.write('a.md', 'old')
    const r = await agentFace.put({ kind: 'place', from: { kind: 'file', path: outsideFile('new') }, to: 'a.md', origin: imported }, f.ctx)
    return { r, asked, content: f.read('a.md') }
  }
  const held = (note: string | null): ReviseOutcome => ({ outcome: 'held', note })
  const declined: ReviseOutcome = { outcome: 'declined', reason: 'not mine' }

  it('asks both revisers whatever the first answers; one keeping a copy is enough, each one’s note kept, a thrower counted as keeping none and listed; none keeping a copy refuses, the target unchanged', async () => {
    const rows: { name: string; first: Answer; second: Answer; r: object; content: string }[] = [
      { name: 'one declines, two holds', first: declined, second: held('kept by two'), r: { outcome: 'accepted', copied: true, notes: [{ plugin: 'two', text: 'kept by two' }], problems: [] }, content: 'new' },
      { name: 'both hold', first: held('kept by one'), second: held('kept by two'), r: { outcome: 'accepted', notes: [{ plugin: 'one', text: 'kept by one' }, { plugin: 'two', text: 'kept by two' }] }, content: 'new' },
      { name: 'one throws, two holds', first: 'throw', second: held(null), r: { outcome: 'accepted', notes: [], problems: [{ plugin: 'one', message: 'one broke' }] }, content: 'new' },
      { name: 'one throws, two declines', first: 'throw', second: declined, r: { outcome: 'refused', reason: 'would-overwrite', problems: [{ plugin: 'one', message: 'one broke' }] }, content: 'old' },
    ]
    for (const row of rows) {
      const { r, asked, content } = await overwrite(row.first, row.second)
      expect(asked, row.name).toEqual(['one', 'two'])
      expect(r, row.name).toMatchObject(row.r)
      expect(content, row.name).toBe(row.content)
    }
  })
})

describe('move', () => {
  it('refuses outside the library or the grant, a missing source, and a target already there with the same or other content, both untouched; moves onto a missing target', async () => {
    const f = await fixture()
    f.write('a.md', 'a')
    const move = (from: string, to: string) => agentFace.put({ kind: 'move', from, to }, f.ctx)
    expect(refused(await move('a.md', '../b.md')), 'to above the root').toBe('outside-library')
    expect(refused(await move(outsideFile('a'), 'b.md')), 'from outside').toBe('outside-library')
    expect(refused(await move('gone.md', 'b.md')), 'source missing').toBe('no-such-file')
    for (const target of ['a', 'other']) {
      f.write('b.md', target)
      expect(refused(await move('a.md', 'b.md')), `target holding ${target}`).toBe('would-overwrite')
      expect(f.read('a.md'), target).toBe('a')
      expect(f.read('b.md'), target).toBe(target)
    }
    expect(await move('a.md', 'x/b.md'), 'target missing').toEqual({ outcome: 'accepted', path: 'x/b.md', fingerprint: null, copied: false, notes: [], problems: [] })
    expect(f.read('x/b.md')).toBe('a')
    expect(() => f.read('a.md')).toThrow()
    await asGrantee(f, 'work')
    expect(refused(await move('x/b.md', 'work/a.md')), 'outside the grant').toBe('outside-grant')
  })
})

it('a collector publishes only its verified directory and only where the destination still matches', async () => {
  const f = await fixture()
  const source = { kind: 'directory' as const, path: dirname(outsideFile('captured')) }
  const request = { kind: 'place' as const, to: 'work', origin: imported, expect: 'empty' }
  expect(refused(await agentFace.put({ ...request, from: { ...source, expectedFingerprint: sha.a } }, f.ctx))).toBe('content-mismatch')
  expect(() => f.read('work/file.txt')).toThrow()
  expect((await agentFace.put({ ...request, from: source }, f.ctx)).outcome).toBe('accepted')
  expect(refused(await agentFace.put({ ...request, from: source }, f.ctx))).toBe('busy')
  expect(f.read('work/file.txt')).toBe('captured')
})
