// The viewer face on a library with no plugin (K2): the kernel's three pages and the item panel,
// given as blocks; showing a view changes nothing and sends no event. How a page prints, and a view the
// library does not have, are packages/cli/test/show.test.ts's.
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentActor, agentFace, loadPlugins, viewerFace, type Action, type Block, type Event, type ViewResult } from '../src/index.js'
import { saveConnection } from '../src/connections.js'
import { fixture, plugin, type Fixture } from './support.js'

/** Shown as the owner, with the fixture's home as HOME and nothing on PATH, so no agent product of this machine is found. */
const show = (f: Fixture, view: string, params: Record<string, string> = {}, env: Record<string, string> = {}) => viewerFace.show({ view, params }, { ctx: f.ctx, table: new Map(), env: { HOME: f.home, PATH: '', ...env }, viaGrant: false })

function shown(r: ViewResult) {
  if (r.outcome !== 'shown') throw new Error(`not shown: ${r.outcome}`)
  return r
}

/** Every block, nested sections opened. */
const flat = (blocks: Block[]): Block[] => blocks.flatMap((b) => (b.kind === 'section' ? [b, ...flat(b.blocks)] : [b]))
const kinds = (blocks: Block[]) => blocks.map((b) => b.kind)
const tableOf = (r: ViewResult) => {
  const table = flat(shown(r).blocks).find((b) => b.kind === 'table')
  if (table?.kind !== 'table') throw new Error('no table')
  return table
}

const pager = plugin('pager', {
  views: [{ id: 'pager.page', title: '测试页', icon: 'flask-conical', nav: true, filters: [] }],
  onView: async (req) => ({ title: '测试页', subtitle: req.params.q ?? null, blocks: [{ kind: 'text', text: 'from pager', tone: 'info' }] }),
  onItemView: async (path) => ({ title: '测试插件知道的', blocks: [{ kind: 'text', text: `pager knows ${path}`, tone: 'neutral' }] }),
})
const thrower = plugin('thrower', {
  views: [{ id: 'thrower.page', title: '出错的页', icon: 'triangle-alert', nav: true, filters: [] }],
  onView: async () => {
    throw new Error('thrower failed in onView')
  },
  onItemView: async () => {
    throw new Error('thrower failed in onItemView')
  },
})

/** A bundle at `at`: three entries at its first level. */
const site = (f: Fixture, at = 'site') => {
  f.write(`${at}/.pneuma-item`, '{"format":1}\n')
  f.write(`${at}/index.html`, '<h1>hi</h1>')
  f.write(`${at}/css/main.css`, 'h1{}')
  f.write(`${at}/logo.svg`, '<svg/>')
}

describe('the views', () => {
  it('of a library with no plugin are home, files, archive, agents and config in the navigation, and the item panel and the desktop panel outside it, each the kernel’s, agents and config the owner’s; a plugin’s come first, in configuration order, and one outside the plugin’s name is a problem', async () => {
    const f = await fixture()
    expect(viewerFace.views(f.library)).toEqual({
      views: [
        expect.objectContaining({ id: 'home', nav: true, by: 'kernel' }),
        expect.objectContaining({ id: 'files', nav: true, by: 'kernel' }),
        expect.objectContaining({ id: 'archive', nav: true, by: 'kernel' }),
        expect.objectContaining({ id: 'agents', nav: true, by: 'kernel', ownerOnly: true }),
        expect.objectContaining({ id: 'settings', nav: true, by: 'kernel', ownerOnly: true }),
        expect.objectContaining({ id: 'item', nav: false, by: 'kernel' }),
        expect.objectContaining({ id: 'desk', nav: false, by: 'kernel' }),
      ],
      problems: [],
    })
    const stray = plugin('stray', { views: [{ id: 'files', title: '冒名的页', icon: 'triangle-alert', nav: true, filters: [] }] })
    const g = await fixture([pager, thrower, stray])
    const { views, problems } = viewerFace.views(g.library)
    expect(views.map((v) => v.id)).toEqual(['pager.page', 'thrower.page', 'home', 'files', 'archive', 'agents', 'settings', 'item', 'desk'])
    expect(problems).toEqual([{ plugin: 'stray', message: 'view files does not start with stray.' }])
  })

  it('config, a page of management, and a plugin’s owner-only view are refused in an agent’s session, naming what showed it; the rest are open', async () => {
    const owned = plugin('owned', { views: [{ id: 'owned.setup', title: '设置', icon: 'settings', nav: true, filters: [], ownerOnly: true }], onView: async () => ({ title: '设置', subtitle: null, blocks: [] }) })
    const f = await fixture([owned])
    f.write('a.md', 'a')
    expect((await show(f, 'settings')).outcome).toBe('shown')
    expect((await show(f, 'owned.setup')).outcome).toBe('shown')
    expect(await show(f, 'settings', {}, { CLAUDECODE: '1' })).toMatchObject({ outcome: 'refused', reason: 'agent-session', text: expect.stringContaining('CLAUDECODE') })
    expect(await show(f, 'owned.setup', {}, { CODEX_THREAD_ID: 't' })).toMatchObject({ outcome: 'refused', reason: 'agent-session', text: expect.stringContaining('owned.setup') })
    await f.reopen(agentActor('claude-code'))
    expect(await show(f, 'settings')).toMatchObject({ outcome: 'refused', reason: 'agent-session', text: expect.stringContaining('claude-code') })
    for (const [view, params] of [['files', {}], ['archive', {}], ['item', { path: 'a.md' }]] as const) expect((await show(f, view, params)).outcome).toBe('shown')
  })
})

describe('the kernel’s pages', () => {
  it('files lists one folder by name, the kernel’s files and the archive left out, each row standing for its place with its state token: a folder opens in the page, a file or a bundle (one row, its icon, how many entries its first level has) the item panel; the table offers archive, move and rename for each item; its trail runs from the root, each folder a link', async () => {
    const f = await fixture()
    f.write('notes/a.md', 'a')
    f.write('notes/deep/b.md', 'b')
    f.write('top.txt', 't')
    f.write('_archive/old.md', 'o')
    site(f)
    const root = tableOf(await show(f, 'files'))
    expect(root.rows.map((r) => [r.key, r.place?.kind])).toEqual([
      ['notes', 'open'],
      ['site', 'bundle'],
      ['top.txt', 'file'],
    ])
    // With no plugin keeping records of what is registered, a folder is only a folder.
    expect(root.rows[0]).toMatchObject({ cells: { name: { icon: 'folder' } }, link: { view: 'files', params: { dir: 'notes' }, target: 'main' }, actions: [] })
    expect(root.rows[1]).toMatchObject({ cells: { name: { text: 'site', icon: 'package', tag: { text: '3 项' } } }, link: { view: 'item', params: { path: 'site' }, target: 'panel' } })
    expect(root.rows[2]).toMatchObject({ cells: { name: { icon: 'file' } }, link: { view: 'item', params: { path: 'top.txt' }, target: 'panel' } })
    expect(root.rows[2]?.place).toEqual({ path: 'top.txt', kind: 'file', token: expect.any(String) })
    expect(root.each?.actions.map((a) => a.call.face === 'agent' ? a.call.request : null)).toEqual([
      { kind: 'archive', path: '{path}' },
      { kind: 'move', from: '{path}', to: '{to}' },
    ])
    expect(root.each?.rename?.call).toMatchObject({ verb: 'put', request: { kind: 'move', from: '{path}', to: '{in}{name}' } })

    const notes = shown(await show(f, 'files', { dir: 'notes' }))
    expect(notes.blocks[0]).toMatchObject({
      kind: 'actions',
      head: true,
      actions: [{ inputs: [{ name: 'from' }, { name: 'to', value: 'notes/' }, { name: 'source' }], call: { verb: 'put', request: { kind: 'place', from: { kind: 'file', path: '{from}' }, to: '{to}' } } }],
    })
    expect(tableOf(notes).rows.map((r) => r.key)).toEqual(['notes/a.md', 'notes/deep'])
    expect(shown(await show(f, 'files', { dir: '../outside' })).blocks).toMatchObject([{ kind: 'empty' }])
    expect(shown(await show(f, 'files', { dir: '.pneuma-base' })).blocks).toMatchObject([{ kind: 'empty' }])

    const files = { view: 'files', target: 'main' }
    expect(shown(await show(f, 'files')).trail).toEqual([{ label: expect.any(String), link: { ...files, params: {} } }])
    expect(shown(await show(f, 'files', { dir: 'notes/deep' })).trail).toEqual([
      { label: expect.any(String), link: { ...files, params: {} } },
      { label: 'notes', link: { ...files, params: { dir: 'notes' } } },
      { label: 'deep', link: { ...files, params: { dir: 'notes/deep' } } },
    ])
  })

  it('archive lists one level of the archive at a time, a bundle as one row, each archived file a place with a take-back action, offers a purge that asks first, and says where it stands as a trail from its root', async () => {
    const f = await fixture()
    f.write('_archive/d/old.md', 'o')
    f.write('_archive/old.md', 'o')
    f.write('_archive/t/u/x.md', 'x')
    site(f, '_archive/old')
    const r = shown(await show(f, 'archive'))
    const rows = tableOf(r).rows
    expect(rows.map((row) => row.key)).toEqual(['_archive/d', '_archive/old', '_archive/old.md', '_archive/t'])
    expect(rows[0]).toMatchObject({ cells: { name: { text: 'd/', icon: 'folder' } }, link: { view: 'archive', params: { dir: '_archive/d' } } })
    expect(rows[1]).toMatchObject({ cells: { name: { text: 'old', icon: 'package', tag: { text: '3 项' } } } })
    expect(rows[2]?.place).toMatchObject({ path: '_archive/old.md', kind: 'file' })
    expect(tableOf(await show(f, 'archive', { dir: '_archive/d' })).rows).toMatchObject([
      { key: '_archive/d/old.md', cells: { name: { text: 'd/old.md' } }, actions: [{ call: { face: 'agent', verb: 'archive', request: { kind: 'unarchive', path: '_archive/d/old.md' } } }, { tone: 'danger', confirm: expect.stringContaining('old.md'), call: { face: 'owner', command: 'delete', args: { positional: ['_archive/d/old.md'] } } }] },
    ])
    expect(r.blocks[0]).toMatchObject({ kind: 'actions', head: true, actions: [{ tone: 'danger', confirm: expect.any(String), call: { face: 'owner', command: 'archive purge' } }] })
    expect(shown(await show(f, 'archive', { dir: '_archive/t/u' })).trail?.map((c) => [c.label, c.link.params.dir ?? null])).toEqual([
      [expect.any(String), null],
      ['t', '_archive/t'],
      ['u', '_archive/t/u'],
    ])
  })

  it('files sorts a folder by name, by when it changed, by kind or by size, either way, and says how it is sorted, a sort it does not know by name; a sorted folder longer than a page comes 50 at a time, each page following the sort', async () => {
    const f = await fixture()
    f.write('b.md', 'bb')
    f.write('c.txt', 'c')
    f.write('a.png', 'aaaa')
    f.write('z/inner.md', 'z')
    const day = 86_400
    const now = Date.now() / 1000
    for (const [path, ago] of [['a.png', 3], ['b.md', 1], ['c.txt', 2]] as const) utimesSync(join(f.root, path), now - ago * day, now - ago * day)
    const order = async (sort?: string) => tableOf(await show(f, 'files', sort === undefined ? {} : { sort })).rows.map((r) => r.key)
    // By name, as storage lists a level: folders and items mixed.
    expect(await order()).toEqual(['a.png', 'b.md', 'c.txt', 'z'])
    expect(await order('-name')).toEqual(['z', 'c.txt', 'b.md', 'a.png'])
    expect(await order('-modified')).toEqual(['z', 'b.md', 'c.txt', 'a.png'])
    expect(await order('modified')).toEqual(['a.png', 'c.txt', 'b.md', 'z'])
    expect(await order('kind')).toEqual(['z', 'b.md', 'a.png', 'c.txt'])
    expect(await order('-size')).toEqual(['a.png', 'b.md', 'c.txt', 'z'])
    expect(await order('sideways')).toEqual(['a.png', 'b.md', 'c.txt', 'z'])
    expect(tableOf(await show(f, 'files', { sort: '-modified' })).sorted).toEqual({ by: 'modified', desc: true })
    expect(tableOf(await show(f, 'files')).sorted).toEqual({ by: 'name', desc: false })

    const g = await fixture()
    for (let i = 0; i < 70; i++) g.write(`n${String(i).padStart(2, '0')}.md`, 'x'.repeat(i + 1))
    const first = tableOf(await show(g, 'files', { sort: '-size' }))
    expect(first.rows).toHaveLength(50)
    expect(first.rows[0]?.key).toBe('n69.md')
    const next = first.page?.next
    expect(next).toBeTruthy()
    const second = tableOf(await show(g, 'files', next?.params ?? {})).rows
    expect(second.map((r) => r.key)).toEqual(Array.from({ length: 20 }, (_, i) => `n${String(19 - i).padStart(2, '0')}.md`))
  })

  it('config is settings with no column heads: a row and a switch per plugin, where the library is kept, the noise and the record folded', async () => {
    const pages = { views: [{ id: 'ledger.items', title: '库', icon: 'layers' as const, nav: true, filters: [] }], onView: async () => ({ title: '库', subtitle: null, blocks: [] }) }
    const ledger = plugin('ledger', { title: '记账', summary: '记下每样东西从哪来', about: '记下每样东西是哪次会话放进来的。', ...pages })
    const f = await fixture([ledger])
    const config = { ...f.library.config, plugins: [...f.library.config.plugins, 'gone' as never] }
    const ctx = { ...f.ctx, library: { ...f.library, config, unavailable: ['gone' as never] } }
    // A plugin installed on this machine from elsewhere, beside the built-in ones.
    mkdirSync(join(f.home, 'plugins', 'meter'), { recursive: true })
    writeFileSync(join(f.home, 'plugins', 'meter', 'index.js'), "export default { contract: 2, name: 'meter', version: '0.2.0', summary: '量一量', cognition: null, storage: [], statements: [], ownerCommands: [] }\n")
    const table = await loadPlugins(f.home, new Map([['ledger', ledger], ['bare', plugin('bare', { cognition: { title: '光秃秃的', text: '' } })]]))
    const r = shown(await viewerFace.show({ view: 'settings', params: {} }, { ctx, table, env: {}, viaGrant: false }))
    // The owner's name and avatar, plugins, where the library is kept, the record, and local session adapters.
    expect(kinds(r.blocks)).toEqual(['section', 'section', 'section', 'section', 'section'])
    expect(flat(r.blocks).filter((b) => b.kind === 'table')).toEqual([])
    const itemsOf = (b: Block | undefined) => (b?.kind === 'section' && b.blocks[0]?.kind === 'list' ? b.blocks[0].items : [])
    // First, the owner as this machine's pages show them, changed in place: 我 and the line avatar until a name and a picture are set.
    const profile = r.blocks[0]?.kind === 'section' ? r.blocks[0].blocks[0] : undefined
    expect(profile).toMatchObject({ kind: 'profile', name: null, picture: false })
    expect(profile?.kind === 'profile' && Object.values(profile.actions).map((a) => a !== null && a.call.face === 'owner' && a.call.command)).toEqual(['profile set', false, 'profile set', false])

    // In a stable order, whether enabled or not: the display name, opening its page; a short line; the long
    // text with the identifier; a switch that turns it the other way. A built-in plugin has no version.
    const plugins = itemsOf(r.blocks[1])
    expect(plugins.map((i) => [i.cell.text, i.toggle?.on])).toEqual([['记账', true], ['光秃秃的', false], ['meter', false], ['gone', true]])
    expect(plugins[0]).toMatchObject({
      cell: { text: '记账', icon: 'layers', link: { view: 'ledger.items', target: 'main' } },
      note: '记下每样东西从哪来',
      about: expect.stringMatching(/^记下每样东西是哪次会话放进来的。.*ledger/),
      toggle: { on: true, action: { call: { face: 'owner', command: 'plugin disable', args: { positional: ['ledger'] } } } },
      actions: [],
    })
    expect(plugins[0]?.cell.mono).toBeUndefined()
    // Without a summary, its cognition's title; not enabled, the switch enables it.
    expect(plugins[1]).toMatchObject({ cell: { text: '光秃秃的', icon: 'package' }, note: '光秃秃的', toggle: { action: { call: { command: 'plugin enable', args: { positional: ['bare'] } } } }, actions: [] })
    expect(plugins[1]?.cell.link).toBeUndefined()
    // Installed on this machine: its version said quietly, and it can leave the machine from its 「···」.
    expect(plugins[2]).toMatchObject({ note: expect.stringContaining('0.2.0'), actions: [{ tone: 'danger', confirm: expect.any(String), call: { command: 'plugin uninstall' } }] })
    expect(plugins[3]).toMatchObject({ cell: { text: 'gone', tag: { tone: 'warn' } }, toggle: { on: true } })
    expect(r.blocks[1]).toMatchObject({ actions: [{ as: 'icon', call: { command: 'plugin install' } }] })

    // Where the library is kept: one row, its folder on this machine and the provider in use; the other
    // providers and installing another behind its 「···」; the ignore rules folded inside, as a list.
    const storage = r.blocks[2]
    if (storage?.kind !== 'section') throw new Error('no storage section')
    expect(itemsOf(storage)).toMatchObject([{ cell: { text: f.root, local: true, icon: 'folder' }, note: '本机文件夹', actions: [{ call: { command: 'storage install' } }] }])
    expect(storage.actions).toEqual([])
    expect(storage.blocks[1]).toMatchObject({ kind: 'section', collapse: 'closed', count: expect.any(Number), actions: [{ call: { command: 'ignore add' } }] })
    expect(itemsOf(storage.blocks[1])[0]).toMatchObject({ actions: [{ call: { command: 'ignore remove' } }] })
    expect(r.blocks[3]).toMatchObject({ collapse: 'closed', blocks: [{ kind: 'fields', fields: [{ value: { text: f.library.config.id } }, {}] }] })
    const adapters = itemsOf(r.blocks[4])
    expect(adapters.map((entry) => [entry.cell.text, entry.toggle?.on])).toEqual([['Claude Code', undefined], ['Codex', undefined], ['Cursor CLI', undefined], ['Orca', undefined]])
    expect(adapters[1]?.actions.map((action) => action.call)).toMatchObject([{ command: 'plugin update' }, { command: 'plugin pin' }])
    expect(adapters[3]?.actions).toMatchObject([{ call: { command: 'plugin install', args: { positional: ['orca'] } } }])
  })
})

describe('the item panel', () => {
  it('of a file gives the archive and move actions, the file’s facts and a preview that folds; with no file there it says so; of an archived file it offers to take it back, found under its original path too; of an archived path it follows the file once taken back', async () => {
    const f = await fixture()
    f.write('a.md', 'hello')
    const r = shown(await show(f, 'item', { path: 'a.md' }))
    expect(kinds(r.blocks)).toEqual(['actions', 'section', 'section'])
    expect(r).toMatchObject({ icon: 'file', title: 'a.md', subtitle: 'a.md' })
    // Archive and move are the panel's head, each an icon with its key; deleting it for good is in its 「···」, asking first.
    expect(r.blocks[0]).toMatchObject({
      head: true,
      actions: [
        { as: 'icon', key: 'e', call: { verb: 'archive', request: { kind: 'archive', path: 'a.md' } } },
        { as: 'icon', key: 'm', inputs: [{ name: 'to', value: 'a.md' }], call: { verb: 'put', request: { kind: 'move', from: 'a.md', to: '{to}' } } },
        { as: 'menu', tone: 'danger', confirm: expect.stringContaining('永久删除 a.md'), call: { face: 'owner', command: 'delete', args: { positional: ['a.md'] } } },
      ],
    })
    expect(r.blocks[1]).toMatchObject({ collapse: 'open', blocks: [{ kind: 'preview', path: 'a.md' }] })
    // The file's facts, folded: its kind, size and when it changed. The panel reads no content: no fingerprint until something asks for one.
    expect(r.blocks[2]).toMatchObject({ collapse: 'closed', blocks: [{ kind: 'fields', fields: [{ label: '来源', value: { text: '来源待考' } }, {}, { value: { text: '5 B' } }, { value: { at: expect.any(String) } }] }] })
    expect(shown(await show(f, 'item', { path: 'gone.md' })).blocks).toMatchObject([{ kind: 'text', tone: 'warn' }])

    f.write('_archive/c.md', 'c')
    for (const path of ['c.md', '_archive/c.md']) {
      expect(shown(await show(f, 'item', { path })).blocks.slice(0, 2), path).toMatchObject([{ kind: 'actions', head: true, actions: [{ call: { request: { kind: 'unarchive', path: '_archive/c.md' } } }, { call: { face: 'owner', command: 'delete', args: { positional: ['_archive/c.md'] } } }] }, { kind: 'text' }])
    }
    f.write('b.md', 'b')
    const back = shown(await show(f, 'item', { path: '_archive/b.md' }))
    expect([back.title, back.subtitle]).toEqual(['b.md', 'b.md'])
  })

  it('names a plugin whose openDirs throws among the problems of each answer that asks which folders are open: the files page, a folder’s panel, inspect and register of a folder', async () => {
    const f = await fixture([plugin('keeper', { openDirs: async () => Promise.reject(new Error('keeper failed in openDirs')) })])
    f.write('proj/a.md', 'a')
    const problem = { plugin: 'keeper', message: 'keeper failed in openDirs' }
    expect(shown(await show(f, 'files')).problems).toContainEqual(problem)
    expect(shown(await show(f, 'item', { path: 'proj' })).problems).toContainEqual(problem)
    expect((await agentFace.inspect({ target: 'proj' }, f.ctx)).problems).toContainEqual(problem)
    expect((await agentFace.put({ kind: 'register', path: 'proj', origin: { kind: 'imported', source: null, by: null } }, f.ctx)).problems).toContainEqual(problem)
  })

  it('with a plugin keeping records, a folder with nothing registered in it is one row: what a look found, the kernel’s two answers, and it still opens', async () => {
    const f = await fixture([plugin('keeper', { openDirs: async () => ['kept' as never] })])
    f.write('kept/a.md', 'a')
    f.write('proj/package.json', '{}')
    f.write('proj/src/main.ts', 'x')
    const rows = tableOf(await show(f, 'files')).rows
    expect(rows.map((r) => [r.key, r.cells.name?.icon, r.cells.name?.tag !== undefined])).toEqual([
      ['kept', 'folder', false],
      ['proj', 'folder-dot', true],
    ])
    expect(rows[1]).toMatchObject({ cells: { size: { text: expect.stringMatching(/2\D.*package\.json/) } }, link: { view: 'files', params: { dir: 'proj' } } })
    expect(rows[1]?.actions.map((a) => (a.call.face === 'owner' ? a.call.command : a.call.verb))).toEqual(['put', 'ignore add'])
    // Its panel says the same, with the icon of a folder nobody looked into, and lists its first level.
    const panel = shown(await show(f, 'item', { path: 'proj' }))
    expect(panel).toMatchObject({ title: 'proj/', icon: 'folder-dot' })
    expect(panel.blocks.slice(0, 3)).toMatchObject([{ kind: 'text', tone: 'warn', text: expect.stringMatching(/2\D.*package\.json/) }, { kind: 'actions' }, { kind: 'section' }])
    const kept = shown(await show(f, 'item', { path: 'kept' }))
    expect([kept.icon, kept.blocks[0]?.kind]).toEqual(['folder', 'text'])
  })

  it('of a bundle gives its kind and moment and lists its first level, a file opening its own panel, a folder the files page; of a file inside a bundle names the bundle, offers no archive, previews it, and asks a plugin’s section about that file, not the bundle', async () => {
    const f = await fixture()
    site(f)
    const r = shown(await show(f, 'item', { path: 'site' }))
    expect(r.icon).toBe('package')
    expect(kinds(r.blocks)).toEqual(['actions', 'section', 'section'])
    const facts = r.blocks[2]?.kind === 'section' ? r.blocks[2].blocks[0] : undefined
    expect(facts?.kind === 'fields' && facts.fields.map((x) => x.value.at !== undefined)).toEqual([false, false, true])
    const inner = tableOf({ outcome: 'shown', title: '', subtitle: null, blocks: [r.blocks[1] as Block], problems: [] })
    expect(inner.rows.map((row) => [row.cells.path?.text, row.link?.view, row.link?.params.path ?? row.link?.params.dir])).toEqual([
      ['css/', 'files', 'site/css'],
      ['index.html', 'item', 'site/index.html'],
      ['logo.svg', 'item', 'site/logo.svg'],
    ])

    // No head of actions: the bundle changes only as a whole.
    const file = shown(await show(f, 'item', { path: 'site/index.html' }))
    expect(file.blocks.map((b) => (b.kind === 'section' ? b.blocks[0]?.kind : b.kind))).toEqual(['preview', 'fields'])
    expect(file.blocks[1]?.kind === 'section' ? file.blocks[1].blocks : []).toMatchObject([
      { kind: 'fields', fields: expect.arrayContaining([expect.objectContaining({ value: expect.objectContaining({ text: 'site', icon: 'package', link: { view: 'item', params: { path: 'site' }, target: 'panel' } }) })]) },
    ])

    const asked: string[] = []
    const g = await fixture([plugin('knower', { onItemView: async (path) => (asked.push(path), { title: '知道的', blocks: [{ kind: 'text', text: path, tone: 'neutral' }] }) })])
    site(g)
    const known = shown(await show(g, 'item', { path: 'site/css/main.css' }))
    expect(asked).toEqual(['site/css/main.css'])
    expect(known.blocks.map((b) => (b.kind === 'section' ? b.title : b.kind))).toEqual(['预览', '知道的', expect.any(String)])
  })
})

describe('the view slot', () => {
  it('shows a plugin’s view with its parameters, a filter left out at its default, as the page does', async () => {
    const filtered = plugin('filtered', {
      views: [{ id: 'filtered.page', title: '筛', icon: 'list', nav: true, filters: [{ name: 'who', label: '谁', options: [{ value: 'all', label: '全部' }, { value: 'me', label: '我' }], default: 'all' }] }],
      onView: async (req) => ({ title: '筛', subtitle: JSON.stringify(req.params), blocks: [] }),
    })
    const f = await fixture([pager, filtered])
    expect(await show(f, 'pager.page', { q: 'x' })).toEqual({ outcome: 'shown', title: '测试页', subtitle: 'x', blocks: [{ kind: 'text', text: 'from pager', tone: 'info' }], problems: [] })
    expect(shown(await show(f, 'filtered.page')).subtitle).toBe('{"who":"all"}')
    expect(shown(await show(f, 'filtered.page', { who: 'me' })).subtitle).toBe('{"who":"me"}')
  })

  it('gives a plugin that throws in onView, or answers no view at all, a page that says so and a problem, and one that throws in onItemView a section that says it failed; the item panel adds one section per plugin, in configuration order, with no file at the path too; the other views still work (K8)', async () => {
    const broken = plugin('broken', { views: [{ id: 'broken.page', title: '坏页', icon: 'triangle-alert', nav: true, filters: [] }], onView: async () => ({ title: 'x' }) as never })
    const f = await fixture([thrower, pager, broken])
    const r = shown(await show(f, 'thrower.page'))
    expect(r).toMatchObject({ title: '出错的页', blocks: [{ kind: 'empty', title: expect.stringContaining('thrower'), hint: 'thrower failed in onView' }] })
    expect(r.problems).toEqual([{ plugin: 'thrower', message: 'thrower failed in onView' }])
    expect(shown(await show(f, 'broken.page')).problems).toMatchObject([{ plugin: 'broken' }])
    expect(shown(await show(f, 'pager.page')).problems).toEqual([])
    expect(shown(await show(f, 'files')).problems).toEqual([])

    f.write('a.md', 'a')
    const item = shown(await show(f, 'item', { path: 'a.md' }))
    expect(item.blocks.map((b) => (b.kind === 'section' ? b.title : b.kind))).toEqual(['actions', '预览', expect.stringContaining('thrower'), '测试插件知道的', expect.any(String)])
    expect(item.blocks[3]).toMatchObject({ blocks: [{ text: 'pager knows a.md' }] })
    expect(item.problems).toEqual([{ plugin: 'thrower', message: 'thrower failed in onItemView' }])
    const gone = shown(await show(f, 'item', { path: 'gone.md' }))
    expect(gone.blocks).toMatchObject([{ kind: 'text', tone: 'warn' }, { kind: 'section', title: expect.stringContaining('thrower') }, { kind: 'section', title: '测试插件知道的', blocks: [{ text: 'pager knows gone.md' }] }])
  })

  it('showing a view sends no event: the kernel’s views, a plugin’s view, the item panel', async () => {
    const events: Event[] = []
    const f = await fixture([pager, plugin('recorder', { observe: async (e) => void events.push(e) })])
    events.length = 0
    f.write('a.md', 'a')
    for (const view of ['files', 'archive', 'settings', 'pager.page']) await show(f, view)
    await show(f, 'item', { path: 'a.md' })
    expect(events).toEqual([])
  })
})

describe('what a plugin’s view answers is checked (D7)', () => {
  /** A plugin whose view answers `answer`, whose item section gives its blocks, and whose view declares the filter who. */
  const answering = (name: string, answer: unknown, extra: Partial<Parameters<typeof plugin>[1]> = {}) =>
    plugin(name, {
      views: [{ id: `${name}.page`, title: '一页', icon: 'triangle-alert', nav: true, filters: [{ name: 'who', label: '谁', options: [{ value: '', label: '全部' }], default: '' }] }],
      onView: async () => answer as never,
      onItemView: async () => ({ title: '它知道的', blocks: (answer as { blocks: Block[] }).blocks }),
      ...extra,
    })
  const page = (blocks: unknown[], extra: object = {}) => ({ title: '一页', subtitle: null, blocks, ...extra })
  const text = (t: string): Block => ({ kind: 'text', text: t, tone: 'neutral' })
  const unarchive = { label: '取回', tone: 'default', confirm: null, inputs: [], call: { face: 'agent', verb: 'archive', request: { kind: 'unarchive', path: '_archive/a.md' } } }
  const archive = (path: string) => ({ label: '归档', tone: 'default', confirm: null, inputs: [], call: { face: 'agent', verb: 'archive', request: { kind: 'archive', path } } })
  const table = (extra: object) => ({ kind: 'table', columns: [{ key: 'name', label: '名字' }], rows: [{ key: 'a.md', cells: { name: { text: 'a.md' } }, link: null, actions: [], place: { path: 'a.md', kind: 'file', token: null } }], empty: '', ...extra })
  const row = (extra: object = {}) => ({ key: 'f1', at: '2026-11-25T01:00:00.000Z', actor: { kind: 'agent', name: 'claude-code', grant: 'g' }, text: '归档 a.md', meta: [{ text: '场景 s' }], whose: 'agent', link: null, ...extra })
  const good = [
    { kind: 'feed', groups: [{ title: '今天', count: 2, rows: [row({ action: unarchive }), row({ key: 'f2', actor: '记账', whose: 'observed', settled: '已定' })] }], empty: '没有' },
    { kind: 'stats', stats: [{ label: '放入', value: '4', note: null }, { label: '时长', value: '3 分钟', note: '刚开始' }] },
    { kind: 'tree', param: 'dir', selected: 'a', nodes: [{ value: '', label: '全部', count: 3, children: [{ value: 'a', label: 'a', count: null, children: [] }] }] },
    { kind: 'asks', asks: [{ key: 'k', by: { kind: 'owner', name: '主人' }, text: '要上线吗？', about: 'a.md', actions: [unarchive, unarchive], suggested: 1 }], empty: '没有' },
    { kind: 'fields', fields: [{ label: '谁', value: { text: 'claude-code', actor: { kind: 'agent', name: 'claude-code' } } }] },
    { kind: 'chart', form: 'line', text: '要收拾的从 3 样降到 1 样。', unit: '样', x: ['周一', '周二'], series: [{ label: '可能过期', values: [3, 1] }, { label: '来历不明', values: [0, -0.5] }] },
    { kind: 'chart', form: 'stacked', text: '放进 4 样。', unit: '', x: ['今天'], series: [{ label: 'a', values: [1] }, { label: 'b', values: [0] }, { label: 'c', values: [2] }, { label: 'd', values: [1] }] },
  ]

  it('lets through as they are a feed, stats, a tree, asks, charts, an actor on a cell, link cells, embeds, timeline actions, patterned and conditional inputs, a mark’s reason, a row’s second cell, a table’s each actions taking {path} and {in}, and the filter options the view answered', async () => {
    const options = [{ value: '', label: '全部', count: 3 }, { value: 'x', label: '某个', count: 1 }]
    const act = { label: '放回', tone: 'default', confirm: '放回这一版？', inputs: [{ name: 'p', label: '前缀', placeholder: null, value: null, options: null, pattern: '[a-z]+', hint: '小写字母' }], call: { face: 'owner', command: 'grant revoke', args: { positional: ['{p}'], flags: {} } } }
    const choices = [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }]
    const chosen = {
      ...act,
      inputs: [
        { name: 'kind', label: '哪种', placeholder: null, value: null, options: choices },
        { name: 'p', label: '前缀', placeholder: null, value: null, options: null, when: [{ input: 'kind', is: ['b'] }] },
      ],
    }
    const blocks = [
      { kind: 'fields', fields: [{ label: '地址', value: { text: 'https://example.com/', href: 'https://example.com/', copy: true } }] },
      { kind: 'embed', url: 'http://127.0.0.1:18080/apps/demo/', title: '预览', height: 320 },
      { kind: 'timeline', entries: [{ at: '2026-11-25T01:00:00.000Z', title: { text: '第 1 版' }, lines: [], tag: null, actions: [act, chosen] }] },
      { kind: 'list', items: [{ cell: { text: 'shop', tag: { text: '读不到', tone: 'bad', tip: '连不上 space.example.com' } }, note: 'sites', aside: { text: 'https://space.example.com/apps/shop/', href: 'https://space.example.com/apps/shop/', copy: true }, actions: [] }] },
    ]
    const each = table({ each: { actions: [archive('{path}')], rename: { ...archive('{in}{name}'), inputs: [{ name: 'name', label: '名字', placeholder: null, value: null, options: null }] } } })
    const f = await fixture([answering('fine', page([...good, ...blocks], { filters: [{ name: 'who', options }] })), answering('each', page([each]))])
    const r = shown(await show(f, 'fine.page'))
    expect(r.problems).toEqual([])
    expect(r.blocks).toEqual([...good, ...blocks])
    expect(r.filters).toEqual([{ name: 'who', options }])
    expect(shown(await show(f, 'each.page')).blocks[0]?.kind).toBe('table')
  })

  it('replaces a block of a kind no one knows, or malformed, with one saying whose and why, in a view or in the item panel, the rest standing; drops filter options for a filter the view does not declare', async () => {
    const nested = [
      text('前面的'),
      { kind: 'sparkle' },
      { kind: 'table', columns: [{ key: 'a', label: 'A' }], empty: '空' },
      { kind: 'section', title: '一节', note: null, count: null, actions: [], blocks: [text('节里的'), { kind: 'list', items: [{ cell: { text: 1 }, note: null, actions: [] }] }] },
      text('后面的'),
    ]
    const f = await fixture([answering('odd', page(nested))])
    const r = shown(await show(f, 'odd.page'))
    expect(r.blocks).toMatchObject([
      { kind: 'text', text: '前面的' },
      { kind: 'text', tone: 'bad', text: expect.stringMatching(/odd.*sparkle/) },
      { kind: 'text', tone: 'bad', text: expect.stringMatching(/odd.*rows/) },
      { kind: 'section', title: '一节', blocks: [{ kind: 'text', text: '节里的' }, { kind: 'text', tone: 'bad', text: expect.stringContaining('text') }] },
      { kind: 'text', text: '后面的' },
    ])
    expect(r.problems).toHaveLength(3)
    expect(r.problems.every((p) => p.plugin === 'odd')).toBe(true)

    // The blocks of a plugin's section in the item panel are checked the same way.
    const g = await fixture([answering('odd', page([{ kind: 'embed', url: 'file:///etc/passwd', title: '本机文件', height: 200 }]))])
    g.write('a.md', 'a')
    const panel = shown(await show(g, 'item', { path: 'a.md' }))
    expect(panel.blocks[2]).toMatchObject({ kind: 'section', title: '它知道的', blocks: [{ kind: 'text', tone: 'bad', text: expect.stringContaining('http') }] })
    expect(panel.problems).toMatchObject([{ plugin: 'odd' }])

    // A table's each actions take {path} and {in} and no other input they do not ask for; a row's place and a cell's reopen must have their shape.
    const h = await fixture([
      answering('stray', page([table({ each: { actions: [archive('{where}')], rename: null } })])),
      answering('placeless', page([{ ...table({}), rows: [{ key: 'a', cells: {}, link: null, actions: [], place: { path: 'a.md' } }] }])),
      answering('reopener', page([{ kind: 'fields', fields: [{ label: '场景', value: { text: 's', reopen: { url: 1 } } }] }])),
    ])
    for (const [view, words] of [['stray.page', '{where}'], ['placeless.page', 'place'], ['reopener.page', 'reopen']] as const) {
      const one = shown(await show(h, view))
      expect([one.blocks[0]?.kind, one.problems.map((p) => p.message).join('\n')], view).toEqual(['text', expect.stringContaining(words)])
    }

    const bad = [
      { kind: 'feed', groups: [{ title: '今天', count: 1, rows: [row({ action: unarchive, settled: '已定' })] }], empty: '没有' },
      { kind: 'feed', groups: [{ title: '今天', count: 1, rows: [row({ whose: 'someone' })] }], empty: '没有' },
      { kind: 'stats', stats: [{ label: '放入', value: 4, note: null }] },
      { kind: 'tree', param: 'dir', selected: '', nodes: [{ value: '', label: '全部', count: 3 }] },
      { kind: 'asks', asks: [{ key: 'k', by: '某人', text: '要吗？', about: null, actions: [unarchive], suggested: 1 }], empty: '没有' },
      { kind: 'fields', fields: [{ label: '谁', value: { text: 'x', actor: { kind: 'robot', name: 'x' } } }] },
      { kind: 'chart', form: 'pie', text: '一句', unit: '样', x: ['a'], series: [{ label: 's', values: [1] }] },
      { kind: 'chart', form: 'bars', text: '一句', unit: '样', x: ['a', 'b'], series: [{ label: 's', values: [1] }] },
      { kind: 'chart', form: 'bars', text: '一句', unit: '样', x: ['a'], series: [] },
      { kind: 'chart', form: 'bars', text: '一句', unit: '样', x: ['a'], series: ['1', '2', '3', '4', '5'].map((label) => ({ label, values: [1] })) },
      { kind: 'chart', form: 'stacked', text: '一句', unit: '样', x: ['a'], series: [{ label: 's', values: [-1] }] },
      { kind: 'chart', form: 'line', text: '一句', unit: '样', x: ['a'], series: [{ label: 's', values: ['1'] }] },
      { kind: 'chart', form: 'line', unit: '样', x: ['a'], series: [{ label: 's', values: [1] }] },
      { kind: 'list', items: [{ cell: { text: 'shop', tag: { text: '读不到', tone: 'bad', tip: 404 } }, note: null, actions: [] }] },
      { kind: 'list', items: [{ cell: { text: 'shop' }, note: null, actions: [], aside: 'https://space.example.com/' }] },
      { kind: 'actions', actions: [{ ...unarchive, inputs: [{ name: 'p', label: '前缀', placeholder: null, value: null, options: null, when: { input: 'kind', is: 'b' } }] }] },
    ]
    const k = await fixture([answering('odd', page(bad, { filters: [{ name: 'nope', options: [] }] }))])
    const malformed = shown(await show(k, 'odd.page'))
    expect(malformed.blocks.map((b) => b.kind === 'text' && b.tone)).toEqual(Array(bad.length).fill('bad'))
    expect(malformed.problems).toHaveLength(bad.length + 1)
    expect(malformed.problems.at(-1)?.message).toContain('nope')
    expect(malformed.filters).toEqual([])
  })

  it('stamps a custom block with the plugin that gave it, and refuses one from a plugin without ui, with an entry that climbs out, or that does not say in words what it draws', async () => {
    const custom = (entry: string): Block => ({ kind: 'custom', entry, height: 200, text: '一条小图', data: { n: 1 }, actions: {}, plugin: 'someone-else' as never })
    const answer = page([custom('page.html'), custom('../other/page.html')])
    const f = await fixture([answering('drawn', answer, { ui: '/somewhere/ui' }), answering('plain', answer)])
    const drawn = shown(await show(f, 'drawn.page'))
    expect(drawn.blocks[0]).toEqual({ kind: 'custom', entry: 'page.html', height: 200, text: '一条小图', data: { n: 1 }, actions: {}, plugin: 'drawn' })
    expect(drawn.blocks[1]).toMatchObject({ kind: 'text', tone: 'bad', text: expect.stringContaining('entry') })
    const plain = shown(await show(f, 'plain.page'))
    expect(plain.blocks.map((b) => b.kind)).toEqual(['text', 'text'])
    expect(plain.problems[0]?.message).toContain('ui')

    const wordless = { kind: 'custom', entry: 'page.html', height: 200, data: null, actions: {} }
    const g = await fixture([answering('mute', page([wordless]), { ui: '/somewhere/ui' })])
    const mute = shown(await show(g, 'mute.page'))
    expect(mute.blocks).toMatchObject([{ kind: 'text', tone: 'bad', text: expect.stringContaining('text') }])
    expect(mute.problems).toMatchObject([{ plugin: 'mute', message: expect.stringContaining('text') }])
  })

  it('stamps a component block with the plugin that gave it, and refuses one from a plugin without ui, with a module that climbs out, or that does not say in words what it draws', async () => {
    const component = (module: string, extra: object = {}): Block => ({ kind: 'component', module, text: '幻灯片，共 2 页', data: { pages: 2 }, plugin: 'someone-else' as never, ...extra })
    const answer = page([component('preview.js', { path: 'deck.slides', height: 240 }), component('../other/preview.js'), component('/abs/preview.js')])
    const f = await fixture([answering('drawn', answer, { ui: '/somewhere/ui' }), answering('plain', answer)])
    const drawn = shown(await show(f, 'drawn.page'))
    expect(drawn.blocks[0]).toEqual({ kind: 'component', module: 'preview.js', text: '幻灯片，共 2 页', data: { pages: 2 }, path: 'deck.slides', height: 240, plugin: 'drawn' })
    expect(drawn.blocks.slice(1)).toMatchObject([{ kind: 'text', tone: 'bad', text: expect.stringContaining('module') }, { kind: 'text', tone: 'bad', text: expect.stringContaining('module') }])
    const plain = shown(await show(f, 'plain.page'))
    expect(plain.blocks.map((b) => b.kind)).toEqual(['text', 'text', 'text'])
    expect(plain.problems[0]?.message).toContain('ui')

    const wordless = { kind: 'component', module: 'preview.js', data: null }
    const g = await fixture([answering('mute', page([wordless, { ...wordless, text: '一张图', height: 'tall' }]), { ui: '/somewhere/ui' })])
    const mute = shown(await show(g, 'mute.page'))
    expect(mute.blocks).toMatchObject([{ kind: 'text', tone: 'bad', text: expect.stringContaining('text') }, { kind: 'text', tone: 'bad', text: expect.stringContaining('height') }])
    expect(mute.problems).toMatchObject([{ plugin: 'mute', message: expect.stringContaining('text') }, { plugin: 'mute', message: expect.stringContaining('height') }])
  })

  it('refuses a block whose action calls nothing the library runs, arguments its command does not take, a 「说」 no plugin hears, an input it does not ask for, an input pattern that is not a regular expression, or an input shown by one the action does not have', async () => {
    const tag = { name: 'tagger tag', summary: '打标签', params: { positional: [{ name: 'path', hint: '库内路径', required: true }], flags: [{ name: 'color', hint: '颜色', kind: 'value' as const, options: [{ value: 'red', label: '红' }] }] }, destructive: false, ownerOnly: false, run: async () => ({ outcome: 'done' as const, text: '' }) }
    const owner = (args: { positional: string[]; flags: Record<string, string[] | true> }, inputs: string[] = []) => ({
      label: '按钮',
      tone: 'default',
      confirm: null,
      inputs: inputs.map((name) => ({ name, label: name, placeholder: null, value: null, options: null })),
      call: { face: 'owner', command: 'tagger tag', args },
    })
    const say = (kind: string) => ({ label: '说', tone: 'default', confirm: null, inputs: [], call: { face: 'agent', verb: 'say', request: { kind, about: 'a.md', text: null, args: {} } } })
    const actions = [
      owner({ positional: ['a.md'], flags: { color: ['red'] } }),
      owner({ positional: ['{path}'], flags: { color: ['{color}'] } }, ['path', 'color']),
      say('heard'),
      { ...owner({ positional: ['a.md'], flags: {} }), call: { face: 'owner', command: 'tagger nothing', args: { positional: [], flags: {} } } },
      owner({ positional: [], flags: {} }),
      owner({ positional: ['a.md'], flags: { color: ['blue'] } }),
      owner({ positional: ['a.md', 'b.md'], flags: {} }),
      owner({ positional: ['{path}'], flags: {} }),
      say('unheard'),
      { ...say('heard'), call: { face: 'agent', verb: 'shout', request: {} } },
      { ...owner({ positional: ['{p}'], flags: {} }, ['p']), inputs: [{ name: 'p', label: '前缀', placeholder: null, value: null, options: null, pattern: '[a-' }] },
      { ...owner({ positional: ['{path}'], flags: {} }, ['path']), inputs: [{ name: 'path', label: '路径', placeholder: null, value: null, options: null, when: [{ input: 'kind', is: ['file'] }] }] },
    ]
    const f = await fixture([answering('tagger', page(actions.map((a) => ({ kind: 'actions', actions: [a] }))), { statements: ['heard'], onSay: async () => ({ outcome: 'heard', note: '' }), ownerCommands: [tag] })])
    const r = shown(await show(f, 'tagger.page'))
    expect(r.blocks.map((b) => b.kind)).toEqual(['actions', 'actions', 'actions', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text'])
    // Each problem names the block and what in it is wrong.
    const names: [block: number, what: string][] = [
      [3, 'tagger nothing'],
      [4, '库内路径'],
      [5, 'blue'],
      [6, 'b.md'],
      [7, '{path}'],
      [8, 'unheard'],
      [9, '.call'],
      [10, '.pattern'],
      [11, 'kind'],
    ]
    expect(r.problems.map((p) => p.message)).toEqual(names.map(([block, what]) => expect.stringMatching(new RegExp(`blocks\\[${block}\\].*${what.replace(/[.{}[\]]/g, '\\$&')}`))))
  })

  it('keeps a refresh of at least five seconds, raises a shorter one to five, an open that links to a panel, a trail of names and links; drops a refresh that is not a number, an open elsewhere and a trail that is not, each as a problem', async () => {
    const panel = { view: 'item', params: { path: 'a.md' }, target: 'panel' }
    const crumb = { label: '根', link: { view: 'files', params: {}, target: 'main' } }
    const f = await fixture([
      answering('slow', page([], { refresh: 30 })),
      answering('eager', page([], { refresh: 1 })),
      answering('wrong', page([], { refresh: 'often' })),
      answering('quiet', page([])),
      answering('opener', page([], { open: panel })),
      answering('closer', page([], { open: { ...panel, target: 'main' } })),
      answering('trailing', page([], { trail: [crumb] })),
      answering('lost', page([], { trail: [{ label: '根' }] })),
    ])
    expect(shown(await show(f, 'slow.page')).refresh).toBe(30)
    expect(shown(await show(f, 'eager.page')).refresh).toBe(5)
    const wrong = shown(await show(f, 'wrong.page'))
    expect(wrong.refresh).toBeUndefined()
    expect(wrong.problems).toMatchObject([{ plugin: 'wrong', message: expect.stringContaining('refresh') }])
    expect('refresh' in shown(await show(f, 'quiet.page'))).toBe(false)

    expect(shown(await show(f, 'opener.page')).open).toEqual(panel)
    const closer = shown(await show(f, 'closer.page'))
    expect(closer.open).toBeUndefined()
    expect(closer.problems).toMatchObject([{ plugin: 'closer', message: expect.stringContaining('open') }])

    expect(shown(await show(f, 'trailing.page')).trail).toEqual([crumb])
    const lost = shown(await show(f, 'lost.page'))
    expect(lost.trail).toBeUndefined()
    expect(lost.problems).toMatchObject([{ plugin: 'lost', message: expect.stringContaining('trail') }])
  })
})

describe('the home page', () => {
  const asker = (name: string, asks: unknown) => plugin(name, { onAsks: async () => asks as never })
  const off: Action = { label: '不上线', tone: 'default', confirm: null, inputs: [], call: { face: 'agent', verb: 'archive', request: { kind: 'archive', path: 'a.md' } } }

  it('with no plugin, says so under what waits on the owner, and shows the files', async () => {
    const f = await fixture()
    f.write('a.md', 'a')
    const r = shown(await show(f, 'home'))
    // Getting started, what waits on the owner, the line that no plugin is enabled, the files.
    expect(kinds(r.blocks)).toEqual(['section', 'section', 'text', 'section'])
    expect(r.blocks[1]).toMatchObject({ count: null, blocks: [{ kind: 'asks', asks: [] }] })
    expect(r.blocks[2]).toMatchObject({ tone: 'neutral' })
    expect(tableOf(r).rows.map((row) => row.key)).toEqual(['a.md'])
  })

  it('stands each plugin’s asks first, by the plugin’s title, leaving out one that is not an ask as the plugin’s problem, then the blocks of each view a plugin gives the home page, in configuration order; check carries the same asks, each with whose it is', async () => {
    const part = (name: string) =>
      plugin(name, {
        cognition: { title: `插件${name}`, text: '它做的事。' },
        views: [{ id: `${name}.home`, title: '一部分', icon: 'house', nav: false, filters: [], home: true }],
        onView: async () => ({ title: '一部分', subtitle: null, blocks: [{ kind: 'text', text: `${name} 的部分`, tone: 'neutral' }] }),
        onAsks: async () => [{ key: `${name}:a`, text: `${name} 问`, about: null, actions: [off] }],
      })
    const f = await fixture([part('one'), part('two')])
    const r = shown(await show(f, 'home'))
    expect(r.problems).toEqual([])
    expect(r.blocks[1]).toMatchObject({ count: 2, blocks: [{ kind: 'asks', asks: [{ key: 'one:a', by: '插件one', text: 'one 问' }, { key: 'two:a', by: '插件two' }] }] })
    expect(r.blocks.slice(2)).toMatchObject([{ text: 'one 的部分' }, { text: 'two 的部分' }])

    const g = await fixture([asker('good', [{ key: 'k', text: '要上线吗？', about: 'a.md', actions: [off], suggested: 0 }]), asker('bad', [{ key: 'k', text: 3, about: null, actions: [] }]), asker('worse', 'nothing')])
    const home = shown(await show(g, 'home'))
    expect(home.blocks[1]).toMatchObject({ blocks: [{ asks: [{ key: 'k', by: 'good' }] }] })
    expect(home.problems.map((p) => p.plugin)).toEqual(['bad', 'worse'])
    const check = await agentFace.check({ since: 'last', includeArchived: false }, g.ctx)
    expect(check.asks).toMatchObject([{ key: 'k', by: 'good', text: '要上线吗？', suggested: 0 }])
    expect(check.problems.map((p) => p.plugin)).toEqual(['bad', 'worse'])
  })

  it('gives the desktop panel the blocks of each view declared desk, in configuration order, and the library’s top folder when none is', async () => {
    const part = (name: string) =>
      plugin(name, {
        views: [{ id: `${name}.desk`, title: '一部分', icon: 'layout-grid', nav: false, filters: [], desk: true }],
        onView: async () => ({ title: '一部分', subtitle: null, blocks: [{ kind: 'text', text: `${name} 的部分`, tone: 'neutral' }] }),
      })
    const r = shown(await show(await fixture([part('one'), part('two')]), 'desk'))
    expect(r.problems).toEqual([])
    expect(r.blocks).toMatchObject([{ text: 'one 的部分' }, { text: 'two 的部分' }])
    const bare = await fixture([])
    bare.write('a.md', 'a')
    expect(JSON.stringify(shown(await show(bare, 'desk')).blocks)).toContain('a.md')
  })

  const stepper = (name: string, done: boolean, inner: unknown[] = [{ kind: 'text', text: `${name} 的一步`, tone: 'neutral' }]) =>
    plugin(name, {
      views: [{ id: `${name}.home`, title: '一部分', icon: 'house', nav: false, filters: [], home: true }],
      onView: async () => ({ title: '一部分', subtitle: null, blocks: [{ kind: 'steps', steps: [{ key: name, title: `${name} 这一步`, done, summary: done ? '做了' : null, blocks: inner }] }, { kind: 'text', text: `${name} 的部分`, tone: 'neutral' }] as never }),
    })

  it('opens with getting started while a step is left: the kernel’s two, then the steps the home parts give, which leave those parts, their blocks checked as a section’s and a drop as a block of its own; drops it once every step is done, the parts’ steps included', async () => {
    const f = await fixture([stepper('one', false)])
    const r = shown(await show(f, 'home'))
    expect(r.problems).toEqual([])
    expect(kinds(r.blocks)).toEqual(['section', 'section', 'text'])
    expect(r.blocks[0]).toMatchObject({ note: '0 / 3', blocks: [{ kind: 'steps', steps: [{ key: 'connect', done: false }, { key: 'first', done: false }, { key: 'one', title: 'one 这一步', blocks: [{ text: 'one 的一步' }] }] }] })
    expect(r.blocks[2]).toMatchObject({ text: 'one 的部分' })

    const drop = { kind: 'drop', to: 'inbox', command: 'pneuma-base put <文件> --to inbox/<名字>', action: { label: '添加', tone: 'default', confirm: null, inputs: [], call: { face: 'owner', command: 'ignore list', args: { positional: [], flags: {} } } } }
    const checked = shown(await show(await fixture([stepper('one', false, [{ kind: 'nope' }, drop])]), 'home'))
    expect(checked.problems).toEqual([{ plugin: 'one', message: expect.stringMatching(/steps\[0\]\.blocks\[0\].*nope/) }])
    const steps = flat(checked.blocks).find((b) => b.kind === 'steps')
    expect(steps?.kind === 'steps' && steps.steps.find((s) => s.key === 'one')).toMatchObject({ blocks: [{ kind: 'text', tone: 'bad' }, { kind: 'drop', to: 'inbox' }] })

    const g = await fixture([stepper('one', true)])
    g.write('a.md', 'a')
    expect(shown(await show(g, 'home')).blocks[0]).toMatchObject({ note: '2 / 3', blocks: [{ kind: 'steps' }] })
    await saveConnection(g.home, { format: 1, grant: 'claude-code', grantId: 'g', product: 'claude-code', library: g.root, way: 'skill', at: g.ctx.now, wrote: { kind: 'skill', file: `${g.home}/SKILL.md`, fingerprint: 'x', dirs: [] }, command: null })
    expect(shown(await show(g, 'home')).blocks).toMatchObject([{ kind: 'section', blocks: [{ kind: 'asks' }] }, { kind: 'text' }])
  })
})
