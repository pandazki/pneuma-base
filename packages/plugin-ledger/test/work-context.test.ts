import { expect, it } from 'vitest'
import { foldAll } from '../src/state.js'
import { workContext } from '../src/work-context.js'
import { at, basis, enter, f, fp, id, memoryRecords, p, recordsContext } from './support.js'

it('projects the exact revision, scene evidence, and only a matching retained copy', async () => {
  const records = memoryRecords()
  const ctx = recordsContext(records)
  ctx.tools.regionOf = () => 'content'
  ctx.tools.archivedPath = (path) => p(`_archive/${path}`)
  const first = f(2, enter('i_a', 'a.md', 'a', { kind: 'made', basis: basis([]) }))
  first.where.references = [{ namespace: 'codex/thread', id: 'thread-1', scope: 'm' }]
  await records.append([
    f(1, { kind: 'said', flavor: 'doing', text: 'make a report', about: null }), first,
    f(3, { kind: 'said', flavor: 'decided', text: 'use blue', about: id('i_a') }),
    f(4, { kind: 'item.revise', item: id('i_a'), base: fp('a'), fingerprint: fp('b'), size: 1, held: null, claimed: false }, { scene: 's2' }),
  ])
  await foldAll(ctx)
  await records.put({ held: [{ key: 'i_a|copy', value: { item: id('i_a'), key: fp('a'), place: 'held/i_a/a/a.md', path: '.pneuma-base/ledger/held/i_a/a/a.md', fingerprint: fp('a'), at: at(4) } }] })
  const old = await workContext({ kind: 'item', path: p('a.md'), at: at(2) }, ctx)
  expect(old).toMatchObject({ paths: ['a.md'], fingerprint: fp('a'), retained: 'held/i_a/a/a.md', provenance: { kind: 'agent-generated', scene: 's1', references: [{ id: 'thread-1' }], claims: [{ evidence: 'detected' }] } })
  expect(old?.evidence).toContain('doing · claude-code · 2026-11-25T00:00:01.000Z: make a report')
  const newer = await workContext({ kind: 'item', path: p('a.md'), at: at(4) }, ctx)
  expect(newer).toMatchObject({ fingerprint: fp('b'), provenance: { scene: 's2' } })
  expect(newer?.retained).toBeUndefined()
  expect(await workContext({ kind: 'item', path: p('a.md'), at: at(9) }, ctx)).toBeNull()
  expect(await workContext({ kind: 'scene', id: 's1' }, ctx)).toMatchObject({ paths: ['a.md'], provenance: { scene: 's1' } })
})

it('does not attribute an adopted item or imported external file to the agent', async () => {
  const records = memoryRecords()
  const ctx = recordsContext(records)
  ctx.tools.regionOf = () => 'content'
  ctx.tools.archivedPath = (path) => p(`_archive/${path}`)
  await records.append([f(1, enter('i_a', 'a', 'a', { kind: 'adopted' })), f(2, enter('i_b', 'b', 'b', { kind: 'brought', source: 'https://example.com', by: null }))])
  await foldAll(ctx)
  expect((await workContext({ kind: 'item', path: p('a') }, ctx))?.provenance).toEqual({ kind: 'unknown' })
  expect((await workContext({ kind: 'item', path: p('b') }, ctx))?.provenance).toEqual({ kind: 'unknown' })
})

it('refuses to pick between distinct native references in one scene', async () => {
  const records = memoryRecords()
  const ctx = recordsContext(records)
  ctx.tools.regionOf = () => 'content'
  ctx.tools.archivedPath = (path) => p(`_archive/${path}`)
  const first = f(1, enter('i_a', 'a', 'a', { kind: 'made', basis: basis([]) }))
  const second = f(2, enter('i_b', 'b', 'b', { kind: 'made', basis: basis([]) }))
  first.where.references = [{ namespace: 'codex/thread', id: 'one' }]
  second.where.reportedReferences = [{ namespace: 'codex/thread', id: 'two' }]
  await records.append([first, second])
  await foldAll(ctx)
  const scene = await workContext({ kind: 'scene', id: 's1' }, ctx)
  expect(scene?.paths).toEqual(['a', 'b'])
  expect(scene?.provenance).toBeUndefined()
  expect((await workContext({ kind: 'item', path: p('b'), at: at(2) }, ctx))?.provenance).toMatchObject({ claims: [{ evidence: 'reported', ref: { id: 'two' } }] })
})
