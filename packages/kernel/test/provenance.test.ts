import { expect, it } from 'vitest'
import { agentFace, identifySession, isFailure, makeContext, parseLibraryPath, provenanceHistoryForPath, type Origin, type PutRequest } from '../src/index.js'
import { fixture, plugin, session } from './support.js'

const imported: Origin<string> = { kind: 'imported', source: null, by: 'owner' }
const generated: Origin<string> = { kind: 'generated', from: [], outside: ['sketch'] }
const job = { namespace: 'drawing/job', id: 'J42', scope: 'studio' }
const source = (text: string): Extract<PutRequest, { kind: 'place' }>['from'] => ({ kind: 'stdin', content: new TextEncoder().encode(text) })

it('preserves native identity independently of a caller-named scene, including conflicting reports and a custom tool', async () => {
  const f = await fixture()
  const detected = identifySession({ flag: 'scene', env: { CODEX_THREAD_ID: 'native-id', HOME: f.home }, machine: 'synthetic', cwd: f.root })
  const ctx = makeContext(f.library, { kind: 'agent', name: 'illustrator', grant: null }, detected, f.home)
  const put: PutRequest = { kind: 'place', to: 'image', from: source('generated'), origin: generated, references: [job, { namespace: 'codex/thread', id: 'other' }] }
  expect((await agentFace.put(put, ctx)).outcome).toBe('accepted')
  const first = (await agentFace.inspect({ target: 'image' }, ctx)).provenance
  expect(first).toMatchObject({
    kind: 'agent-generated',
    scene: 'scene',
    references: [{ namespace: 'codex/thread', id: 'native-id' }, job, { namespace: 'codex/thread', id: 'other' }],
    claims: [{ evidence: 'detected' }, { evidence: 'reported' }, { evidence: 'reported' }],
    outside: ['sketch'],
  })
  expect((await agentFace.put(put, ctx)).outcome).toBe('accepted')
  expect((await agentFace.inspect({ target: 'image' }, ctx)).provenance).toEqual(first)
  await agentFace.put({ kind: 'move', from: 'image', to: 'other' }, ctx)
  await agentFace.archive({ kind: 'archive', path: 'other' }, ctx)
  expect((await agentFace.inspect({ target: 'other' }, ctx)).provenance).toEqual(first)
  await agentFace.archive({ kind: 'unarchive', path: 'other' }, ctx)
  expect((await agentFace.inspect({ target: 'other' }, ctx)).provenance).toEqual(first)
  f.write('other', 'new outside content')
  expect((await agentFace.inspect({ target: 'other' }, ctx)).provenance).toEqual({ kind: 'unknown' })
})

it('keeps the user upload and the agent revision as separate immutable versions', async () => {
  const f = await fixture([plugin('keeper', { revise: async () => ({ outcome: 'held', note: null }) })])
  await agentFace.put({ kind: 'place', to: 'drawing', from: source('upload'), origin: imported }, f.ctx)
  expect((await agentFace.inspect({ target: 'drawing' }, f.ctx)).provenance).toEqual({ kind: 'user-uploaded' })
  const author = makeContext(f.library, { kind: 'agent', name: 'artist', grant: null }, session, f.home)
  await agentFace.put({ kind: 'place', to: 'drawing', from: source('revision'), origin: generated, references: [job] }, author)
  const path = parseLibraryPath(f.root, 'drawing')!
  const history = await provenanceHistoryForPath(author, path)
  expect(history.map((v) => v.provenance.kind)).toEqual(['agent-generated', 'user-uploaded'])
  expect(history[0]?.provenance).toMatchObject({ references: [job] })
  expect(history[0]?.id).not.toBe(history[1]?.id)
  const first = await agentFace.inspect({ target: history[1]!.id }, f.ctx)
  expect(first.provenance).toEqual({ kind: 'user-uploaded' })
  expect(first.version?.id).toBe(history[1]!.id)
  f.write('old', 'unregistered')
  expect((await agentFace.inspect({ target: 'old' }, f.ctx)).provenance).toEqual({ kind: 'unknown' })
})

it('finishes the original creation receipt after interruption between publishing the file and appending its provenance', async () => {
  const { createHash } = await import('node:crypto')
  const { storageOf } = await import('../src/storage.js')
  const { preparePlacedProvenance, prepareMovedProvenance } = await import('../src/provenance.js')
  const f = await fixture()
  const author = makeContext(f.library, { kind: 'agent', name: 'painter', grant: null }, session, f.home)
  const path = parseLibraryPath(f.root, 'picture')!
  const target = parseLibraryPath(f.root, 'renamed')!
  const bytes = 'picture content'
  const store = storageOf(f.root)
  const digest = createHash('sha256').update(bytes).digest('hex') as import('../src/index.js').Fingerprint
  await preparePlacedProvenance(
    author,
    {
      kind: 'place',
      path,
      now: { kind: 'file', token: '', files: null, size: bytes.length, modifiedAt: author.now },
      fingerprint: digest,
      origin: { kind: 'generated', from: [], outside: [] },
      note: 'original claim',
      source: { kind: 'stdin' },
      copied: true,
      previous: null,
    },
    [job],
  )
  expect(await agentFace.inspect({ target: path }, f.ctx)).toMatchObject({ file: null, provenancePending: true })
  const written = await store.write(path, { data: bytes }, 'empty')
  if (isFailure(written)) throw Error(written.reason)
  // The writer exits here without calling finish.
  const first = (await agentFace.inspect({ target: path }, f.ctx)).provenance
  expect(first).toMatchObject({ kind: 'agent-generated', references: [job], actor: { name: 'painter' }, note: 'original claim' })
  await prepareMovedProvenance(f.ctx, path, target, 'file')
  await store.move(path, target, { from: written.entry.token!, to: 'empty' })
  expect((await agentFace.inspect({ target }, f.ctx)).provenance).toEqual(first)
  expect(await provenanceHistoryForPath(f.ctx, target)).toHaveLength(1)
})

it('carries public facts independently of the local index and matches copied bytes on a second machine', async () => {
  const { storageOf } = await import('../src/storage.js')
  const f = await fixture()
  const other = await fixture()
  const author = makeContext(f.library, { kind: 'agent', name: 'painter', grant: null }, session, f.home)
  const dest = makeContext(other.library, f.ctx.actor, { ...session, machine: 'second' }, other.home)
  await agentFace.put({ kind: 'place', to: 'image', from: source('picture content'), origin: generated, references: [job] }, author)
  const original = (await agentFace.inspect({ target: 'image' }, f.ctx)).provenance
  const facts = await storageOf(f.root).records('provenance').since(null)
  await storageOf(other.root)
    .records('provenance')
    .append(facts!.facts.map((fact) => fact.fact))
  other.write('image', 'picture content')
  expect((await agentFace.inspect({ target: 'image' }, dest)).provenance).toEqual(original)
  await storageOf(other.root).records('provenance').reset()
  expect((await agentFace.inspect({ target: 'image' }, dest)).provenance).toEqual(original)
  other.write('image', 'unrelated')
  expect((await agentFace.inspect({ target: 'image' }, dest)).provenance).toEqual({ kind: 'unknown' })
})

it('invalidates the origin of a bundle when an existing nested file changes', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tempDir } = await import('./support.js')
  const root = tempDir()
  mkdirSync(join(root, 'inner'))
  writeFileSync(join(root, 'inner', 'doc'), 'original')
  const f = await fixture()
  const author = makeContext(f.library, { kind: 'agent', name: 'generator', grant: null }, session, f.home)
  await agentFace.put({ kind: 'place', from: { kind: 'directory', path: root }, to: 'design', origin: generated }, author)
  expect((await agentFace.inspect({ target: 'design' }, f.ctx)).provenance?.kind).toBe('agent-generated')
  f.write('design/inner/doc', 'changed')
  expect((await agentFace.inspect({ target: 'design' }, f.ctx)).provenance?.kind).toBe('unknown')
})

it('can report a new reference for an already registered version without changing its author or creation id', async () => {
  const f = await fixture()
  const first = makeContext(f.library, { kind: 'agent', name: 'author', grant: null }, session, f.home)
  const editor = makeContext(f.library, { kind: 'agent', name: 'reviewer', grant: null }, session, f.home)
  await agentFace.put({ kind: 'place', from: source('design'), to: 'drawing', origin: generated }, first)
  const original = (await agentFace.inspect({ target: 'drawing' }, first)).provenance
  if (original?.kind !== 'agent-generated') throw Error('Missing original creation')
  await agentFace.put({ kind: 'register', path: 'drawing', origin: generated, references: [job] }, editor)
  const now = (await agentFace.inspect({ target: original.creationId }, editor)).provenance
  expect(now).toMatchObject({
    creationId: original.creationId,
    actor: { name: 'author' },
    references: [job],
    claims: [{ evidence: 'reported', reportedBy: { name: 'reviewer' } }],
  })
  expect(await provenanceHistoryForPath(f.ctx, parseLibraryPath(f.root, 'drawing')!)).toHaveLength(1)
})

it('recovers the provenance of an existing directory from its registration marker after the writer exits', async () => {
  const { storageOf } = await import('../src/storage.js')
  const { markBundle, nowOf, whatIsOne } = await import('../src/items.js')
  const { prepareBundleRegistration } = await import('../src/provenance.js')
  const f = await fixture()
  const author = makeContext(f.library, { kind: 'agent', name: 'maker', grant: null }, session, f.home)
  f.write('design/page', 'content')
  const target = parseLibraryPath(f.root, 'design')!
  const store = storageOf(f.root)
  const at = await whatIsOne(store, target)
  const ready = await prepareBundleRegistration(
    author,
    {
      kind: 'register',
      path: target,
      now: nowOf(at.entry!, 'bundle'),
      origin: { kind: 'generated', from: [], outside: [] },
      note: null,
      fingerprint: null,
    },
    [job],
  )
  await markBundle(store, target, undefined, ready.marker)
  // The first writer never runs receipt.finish.
  const result = await agentFace.inspect({ target }, f.ctx)
  expect(result.provenance).toMatchObject({ kind: 'agent-generated', creationId: ready.marker, references: [job] })
  expect(result.provenancePending).toBeUndefined()
})
