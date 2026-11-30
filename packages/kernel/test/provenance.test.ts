import { expect, it } from 'vitest'
import { agentFace, identifySession, makeContext, parseLibraryPath, provenanceHistoryForPath, type Origin, type PutRequest } from '../src/index.js'
import { fixture, plugin, session } from './support.js'

const imported: Origin<string> = { kind: 'imported', source: null, by: 'owner' }
const generated: Origin<string> = { kind: 'generated', from: [], outside: ['sketch'] }
const job = { namespace: 'drawing/job', id: 'J42', scope: 'studio' }
const source = (text: string): Extract<PutRequest, {kind: 'place'}>['from'] => ({ kind: 'stdin', content: new TextEncoder().encode(text) })

it('preserves native identity independently of a caller-named scene, including conflicting reports and a custom tool', async () => {
  const f = await fixture()
  const detected = identifySession({ flag: 'scene', env: { CODEX_THREAD_ID: 'native-id', HOME: f.home }, machine: 'synthetic', cwd: f.root })
  const ctx = makeContext(f.library, { kind: 'agent', name: 'illustrator', grant: null }, detected, f.home)
  const put: PutRequest = { kind: 'place', to: 'image', from: source('generated'), origin: generated, references: [job, {namespace: 'codex/thread', id: 'other'}] }
  expect((await agentFace.put(put, ctx)).outcome).toBe('accepted')
  const first = (await agentFace.inspect({target: 'image'},ctx)).provenance
  expect(first).toMatchObject({kind: 'agent-generated', scene:'scene', references:[{namespace:'codex/thread',id:'native-id'},job,{namespace:'codex/thread',id:'other'}], claims:[{evidence:'detected'}, {evidence:'reported'}, {evidence:'reported'}], outside:['sketch']})
  expect((await agentFace.put(put, ctx)).outcome).toBe('accepted')
  expect((await agentFace.inspect({target:'image'},ctx)).provenance).toEqual(first)
  await agentFace.put({kind:'move',from:'image',to:'other'},ctx)
  await agentFace.archive({kind:'archive',path:'other'},ctx)
  expect((await agentFace.inspect({target:'other'},ctx)).provenance).toEqual(first)
  await agentFace.archive({kind:'unarchive',path:'other'},ctx)
  expect((await agentFace.inspect({target:'other'},ctx)).provenance).toEqual(first)
  f.write('other', 'new outside content')
  expect((await agentFace.inspect({target:'other'},ctx)).provenance).toEqual({kind:'unknown'})
})

it('keeps the user upload and the agent revision as separate immutable versions', async () => {
  const f = await fixture([plugin('keeper',{ revise:async () => ({outcome:'held',note:null}) })])
  await agentFace.put({kind:'place', to:'drawing', from:source('upload'), origin:imported}, f.ctx)
  expect((await agentFace.inspect({target:'drawing'},f.ctx)).provenance).toEqual({kind:'user-uploaded'})
  const author = makeContext(f.library,{kind:'agent',name:'artist',grant:null},session,f.home)
  await agentFace.put({kind:'place',to:'drawing',from:source('revision'),origin:generated,references:[job]},author)
  const path = parseLibraryPath(f.root, 'drawing')!
  const history = await provenanceHistoryForPath(author, path)
  expect(history.map(v => v.provenance.kind)).toEqual(['agent-generated','user-uploaded'])
  expect(history[0]?.provenance).toMatchObject({references:[job]})
  expect(history[0]?.id).not.toBe(history[1]?.id)
  f.write('old','unregistered')
  expect((await agentFace.inspect({target:'old'},f.ctx)).provenance).toEqual({kind:'unknown'})
})
