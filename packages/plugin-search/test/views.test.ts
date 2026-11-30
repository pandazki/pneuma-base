// The plugin's page and its section of the item panel, called directly: blocks of the kernel's
// kinds that say what the index holds, which embedding is set, and owner commands as actions.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentFace, BUNDLE_MARKER, initLibrary, makeContext, openLibrary, pluginContext, ownerFace, type Action, type Block, type LibraryPath, type PluginContext, type Session, OWNER_ACTOR } from '@pneuma-base/kernel'
import { search } from '../src/index.js'

const tempDir = (prefix: string) => realpathSync(mkdtempSync(join(process.env.PNEUMA_BASE_TEST_TMP ?? tmpdir(), prefix)))
const session: Session = { id: 'views-test', source: 'flag', cwd: '/', machine: 'test', transcript: null }

async function library() {
  const root = join(tempDir('pb-sv-'), 'lib')
  const home = tempDir('pb-sv-home-')
  const table = new Map([[search.name as string, search]])
  await initLibrary(root, { plugins: ['search'], table, actor: OWNER_ACTOR, session, home })
  const open = async () => {
    const lib = await openLibrary(root, table)
    if (!lib) throw new Error('no library')
    const ctx = makeContext(lib, OWNER_ACTOR, session, home)
    const pctx: PluginContext = pluginContext(ctx, search.name)
    return { ctx, pctx, table }
  }
  return {
    write: (path: string, content: string | Buffer) => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), content)
    },
    register: async (path: string) => {
      const r = await agentFace.put({ kind: 'register', path, origin: { kind: 'generated', from: [], outside: [] } }, (await open()).ctx)
      if (r.outcome !== 'accepted') throw new Error(`not registered: ${r.reason}`)
    },
    dropCache: async () => rmSync((await open()).pctx.cacheDir, { recursive: true, force: true }),
    find: async (text: string) => agentFace.find({ text, match: 'terms', filters: {}, includeArchived: false, skipOwnSession: false }, (await open()).ctx),
    owner: async (name: string, flags: Record<string, string[]> = {}) => {
      const { ctx } = await open()
      return ownerFace.dispatch({ ctx, table, env: {}, viaGrant: false, confirm: async () => false }, name, { positional: [], flags })
    },
    status: async () => (await search.onView?.({ view: 'search.status', params: {} }, (await open()).pctx)) ?? null,
    item: async (path: string) => (await search.onItemView?.(path as LibraryPath, (await open()).pctx)) ?? null,
  }
}

/** Each fields block's label and text, sections opened. */
function fields(blocks: Block[]): Record<string, string> {
  return Object.fromEntries(
    blocks.flatMap((b): [string, string][] => (b.kind === 'fields' ? b.fields.map((f) => [f.label, f.value.text]) : b.kind === 'section' ? Object.entries(fields(b.blocks)) : [])),
  )
}

function actions(blocks: Block[]): Action[] {
  return blocks.flatMap((b) => (b.kind === 'actions' ? b.actions : b.kind === 'section' ? [...b.actions, ...actions(b.blocks)] : []))
}

describe('the search.status view', () => {
  it('says there is no index yet, and offers the owner commands as actions; then counts what is indexed, what is left to read, and the vectors of the embedding that is set', async () => {
    const lib = await library()
    const view = await lib.status()
    expect(fields(view?.blocks ?? [])).toMatchObject({ 文件: '暂无索引', 'embedding 服务': '未配置 embedding，find 仅进行全文检索' })
    const calls = actions(view?.blocks ?? []).map((a) => a.call)
    expect(calls).toEqual([
      { face: 'owner', command: 'search rebuild', args: { positional: [], flags: {} } },
      { face: 'owner', command: 'search embedding set', args: { positional: [], flags: { kind: ['{kind}'], url: ['{url}'], model: ['{model}'] } } },
    ])
    const set = actions(view?.blocks ?? [])[1]
    expect(set?.inputs.find((i) => i.name === 'kind')?.options?.map((o) => o.value)).toEqual(['hash', 'http'])

    expect((await lib.owner('search embedding set', { kind: ['hash'] })).outcome).toBe('done')
    expect(actions((await lib.status())?.blocks ?? []).map((a) => a.call)).toContainEqual({ face: 'owner', command: 'search embedding clear', args: { positional: [], flags: {} } })
    expect((await lib.owner('search embedding clear')).outcome).toBe('done')

    lib.write('a.md', '退款在七天内处理。\n')
    lib.write('logo.png', Buffer.from([0x89, 0x00, 0xff]))
    await lib.register('a.md')
    await lib.register('logo.png')
    // Nothing left to read is the usual state and goes unsaid.
    const indexed = fields((await lib.status())?.blocks ?? [])
    expect(indexed).toMatchObject({ 文件: '2 个，其中文本 1 个', 分块: '1' })
    expect(indexed).not.toHaveProperty('待索引')

    expect((await lib.owner('search embedding set', { kind: ['hash'] })).outcome).toBe('done')
    await lib.find('退款')
    expect(fields((await lib.status())?.blocks ?? [])).toMatchObject({ 'embedding 服务': 'hash：特征哈希，无需模型', 向量: '1 / 1 个分块' })
  })
})

describe('the item section', () => {
  it('says whether an item is indexed, in how many pieces, and how many have vectors; nothing where there is no item', async () => {
    const lib = await library()
    lib.write('a.md', '退款在七天内处理。\n')
    lib.write('logo.png', Buffer.from([0x89, 0x00, 0xff]))
    lib.write('sites/a/index.html', '<p>冷制皂</p>')
    lib.write('sites/a/about.html', '<p>工作室</p>')
    lib.write(`sites/a/${BUNDLE_MARKER}`, '{"format":1}\n')
    for (const path of ['a.md', 'logo.png', 'sites/a']) await lib.register(path)
    lib.write('new.md', '新来的\n')

    expect(await lib.item('a.md')).toEqual({ title: '搜索', blocks: [{ kind: 'fields', fields: [{ label: '全文', value: { text: '已索引，1 个分块' } }, { label: '语义', value: { text: '未配置 embedding' } }] }] })
    expect(fields((await lib.item('logo.png'))?.blocks ?? [])).toMatchObject({ 全文: '非文本文件，不索引全文' })
    expect(fields((await lib.item('new.md'))?.blocks ?? [])).toMatchObject({ 全文: '未索引：搜索插件中无此条目的记录' })
    expect(fields((await lib.item('sites/a'))?.blocks ?? [])).toMatchObject({ 全文: '已索引 2 个文件，2 个分块' })

    await lib.owner('search embedding set', { kind: ['hash'] })
    await lib.find('退款')
    expect(fields((await lib.item('a.md'))?.blocks ?? [])).toMatchObject({ 语义: '1 / 1 个分块已有向量' })

    await lib.dropCache()
    expect(fields((await lib.item('a.md'))?.blocks ?? [])).toMatchObject({ 全文: '未读取，下次 find 时读取' })
    await lib.find('退款')
    expect(fields((await lib.item('a.md'))?.blocks ?? [])).toMatchObject({ 全文: '已索引，1 个分块' })
    expect(await lib.item('nothing.md')).toBeNull()
  })
})
