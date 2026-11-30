import { agentActor } from '@pneuma-base/sdk'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Fingerprint, LibraryPath } from '@pneuma-base/sdk'
import { agentFace } from '../src/agent.js'
import { ownerFace } from '../src/owner.js'
import { launchOnce, withHandoff } from '../src/session-handoff.js'
import { storageOf } from '../src/storage.js'
import { workOf } from '../src/work-source.js'
import { fixture, plugin } from './support.js'

const path = (v: string) => v as LibraryPath
const hash = (v: string) => createHash('sha256').update(v).digest('hex') as Fingerprint

it('stages two selected items, a bundle, and provenance in one private workspace', async () => {
  const f = await fixture([plugin('evidence', { onWorkContext: async () => ({ paths: [], provenance: { kind: 'user-uploaded' }, evidence: ['Keep the blue header'] }) })])
  f.write('a/list.md', 'hello')
  f.write('b/slides/.pneuma-item', '{}')
  f.write('b/slides/slide.txt', 'first')
  let opens = 0
  const selected = await storageOf(f.root).glance(['a/list.md', 'b/slides'])
  const receipt = await withHandoff(f.ctx, selected.map(entry => ({ path: path(entry.place), ...('token' in entry ? { token: entry.token } : {}) })), null, 'Summarize', async (dir, prompt) => {
    opens++
    expect(prompt).toContain(join(dir, 'manifest.json'))
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
    expect(manifest.items).toMatchObject([{ path: 'a/list.md', provenance: { kind: 'user-uploaded' }, evidence: ['Keep the blue header'] }, { path: 'b/slides' }])
    expect(manifest.task).toBe('Summarize')
    expect(await readFile(join(dir, manifest.items[0].content), 'utf8')).toBe('hello')
    expect(await readFile(join(dir, manifest.items[1].content, 'slide.txt'), 'utf8')).toBe('first')
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    return { status: 'draft', target: 'test' }
  })
  expect(receipt).toMatchObject({ status: 'draft' })
  expect(opens).toBe(1)
  expect(await withHandoff(f.ctx, [{ path: path('a/list.md'), token: 'stale' }], null, null, async () => { throw new Error('should not dispatch') })).toMatchObject({ status: 'unavailable' })
})

it('reconstructs an old revision with only verified bytes, including missing copies', async () => {
  const context = plugin('history', { onWorkContext: async () => ({ paths: [path('note.md')], retained: 'held/old', fingerprint: hash('old'), evidence: ['Use blue.'] }) })
  const f = await fixture([context])
  f.write('note.md', 'new')
  const subject = { kind: 'item', path: path('note.md'), at: 'previous' } as const
  const work = await workOf(f.ctx, subject)
  const inspect = (expected: string | null) => async (dir: string) => {
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
    const item = manifest.items[0]
    expect(item.revision).toBe('previous')
    expect(item.evidence).toEqual(['Use blue.'])
    if (expected === null) expect(item.content).toBeNull()
    else expect(await readFile(join(dir, item.content), 'utf8')).toBe(expected)
    return { status: 'dispatched' as const, target: 'test' }
  }
  expect((await withHandoff(f.ctx, [], work, null, inspect(null))).status).toBe('dispatched')
  await storageOf(f.root).own('history').write('held/old', { data: 'old' }, 'empty')
  expect((await withHandoff(f.ctx, [], work, null, inspect('old'))).status).toBe('dispatched')
})

it('guards session actions at the owner boundary and replays a request without opening twice', async () => {
  const f = await fixture()
  const call = { ctx: f.ctx, env: {}, table: new Map(), viaGrant: true, confirm: async () => true }
  expect(await ownerFace.dispatch(call, 'session new', { positional: [], flags: { paths: ['a.md'] } })).toMatchObject({ outcome: 'refused', reason: 'agent-session' })
  const resume = () => ownerFace.dispatch({ ...call, viaGrant: false }, 'session resume', { positional: [], flags: { source: ['scene:gone'] } })
  expect(await resume()).toMatchObject({ outcome: 'done', data: { status: 'unavailable' } })
  const id = randomUUID()
  let starts = 0
  const run = () => launchOnce(f.ctx, id, 'same', async () => { starts++; return { target: 'test', status: 'dispatched' } })
  await Promise.all([run(), run()])
  expect(await run()).toMatchObject({ status: 'dispatched' })
  expect(starts).toBe(1)
  expect(await launchOnce(f.ctx, id, 'other', async () => { throw new Error('duplicate') })).toMatchObject({ status: 'unavailable' })
})

it('reconstructs from portable provenance alone after both the item and client history disappear', async () => {
  const f = await fixture()
  const author = { ...f.ctx, actor: agentActor('artist') }
  const put = await agentFace.put({
    kind: 'place', to: 'art.md', from: { kind: 'stdin', content: Buffer.from('draft') },
    origin: { kind: 'generated', from: [], outside: [] }, references: [{ namespace: 'drawing/job', id: 'job-1' }], note: 'Use the original blue.',
  }, author)
  expect(put.outcome).toBe('accepted')
  await unlink(join(f.root, 'art.md'))
  const work = await workOf(f.ctx, { kind: 'item', path: path('art.md') })
  expect(work.provenance).toMatchObject({ kind: 'agent-generated', note: 'Use the original blue.' })
  const result = await withHandoff(f.ctx, [], work, null, async dir => {
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
    expect(manifest.items[0]).toMatchObject({ content: null, provenance: { references: [{ namespace: 'drawing/job', id: 'job-1' }] } })
    return { status: 'draft', target: 'receiver' }
  })
  expect(result.status).toBe('draft')
})
