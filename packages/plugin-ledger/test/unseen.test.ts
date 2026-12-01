// 未读: an item an agent added is 未读 to a person until they open it (their inspect of it) or look past it
// (全部标为已读, their check). The ledger's pages mark its place for the person viewing; an agent sees none.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentActor, agentFace, initLibrary, makeContext, openLibrary, OWNER_ACTOR, viewerFace, type Actor, type Block, type FeedGroup, type Instant, type Session } from '@pneuma-base/kernel'
import { expect, it } from 'vitest'
import { ledger } from '../src/index.js'

const table = new Map([[ledger.name as string, ledger]])
const session = (id: string): Session => ({ id, source: 'flag', cwd: '/work', machine: 'test', transcript: null })
const text = (content: string) => ({ kind: 'stdin' as const, content: new TextEncoder().encode(content) })
// The test's moments come after the library's init, which is stamped with the real clock.
const start = Date.now() + 60_000
let second = 0
const next = () => new Date(start + second++ * 1_000).toISOString() as Instant

const unseenIn = (blocks: Block[]): string[] => {
  const ofGroup = (g: FeedGroup): string[] => [...g.rows.flatMap((r) => (r.place?.unseen ? [r.place.path] : [])), ...(g.groups ?? []).flatMap(ofGroup)]
  return blocks.flatMap((b) => (b.kind === 'feed' ? b.groups.flatMap(ofGroup) : b.kind === 'table' ? b.rows.flatMap((r) => (r.place?.unseen ? [r.place.path] : [])) : b.kind === 'section' ? unseenIn(b.blocks) : []))
}

it('marks what an agent added until the person opens it or looks past it, on every ledger page, and never for an agent', async () => {
  const base = realpathSync(mkdtempSync(join(process.env.PNEUMA_BASE_TEST_TMP ?? tmpdir(), 'pb-unseen-')))
  const [root, home] = [join(base, 'lib'), join(base, 'home')]
  await initLibrary(root, { plugins: ['ledger'], table, actor: OWNER_ACTOR, session: session('init'), home })
  const lib = await openLibrary(root, table)
  if (!lib) throw new Error('no library')
  const as = (actor: Actor) => makeContext(lib, actor, session(actor.kind === 'owner' ? 'me' : 'agent'), home, next())
  const codex = agentActor('codex')
  const pages = async (actor: Actor) => {
    const marked = async (view: string) => {
      const r = await viewerFace.show({ view, params: {} }, { ctx: as(actor), table, env: {}, viaGrant: false })
      if (r.outcome !== 'shown') throw new Error(view)
      return [...new Set(unseenIn(r.blocks))].sort()
    }
    return { home: await marked('home'), activity: await marked('ledger.activity'), desk: await marked('ledger.desk'), items: await marked('ledger.items') }
  }

  await agentFace.put({ kind: 'place', from: text('a'), to: 'a.md', origin: { kind: 'generated', from: [], outside: [] } }, as(codex))
  await agentFace.put({ kind: 'place', from: text('b'), to: 'b.md', origin: { kind: 'imported', source: null, by: null } }, as(codex))
  await agentFace.put({ kind: 'place', from: text('mine'), to: 'mine.md', origin: { kind: 'imported', source: null, by: 'owner' } }, as(OWNER_ACTOR))
  // What an agent added, generated or brought, is 未读 to the owner wherever the ledger shows it; what the owner added is not.
  expect(await pages(OWNER_ACTOR)).toEqual({ home: ['a.md', 'b.md'], activity: ['a.md', 'b.md'], desk: ['a.md', 'b.md'], items: ['a.md', 'b.md'] })
  expect(await pages(codex)).toEqual({ home: [], activity: [], desk: [], items: [] })

  // Opening one is the owner's inspect of it; an agent's inspect opens nothing for the owner.
  await agentFace.inspect({ target: 'b.md' }, as(codex))
  await agentFace.inspect({ target: 'a.md' }, as(OWNER_ACTOR))
  expect((await pages(OWNER_ACTOR)).activity).toEqual(['b.md'])

  // 全部标为已读 is the owner's check: what came before it is read; what an agent adds after it is 未读 again.
  await agentFace.check({ since: 'last', includeArchived: false }, as(OWNER_ACTOR))
  expect((await pages(OWNER_ACTOR)).activity).toEqual([])
  await agentFace.put({ kind: 'place', from: text('c'), to: 'c.md', origin: { kind: 'generated', from: [], outside: [] } }, as(codex))
  expect((await pages(OWNER_ACTOR)).activity).toEqual(['c.md'])
})
