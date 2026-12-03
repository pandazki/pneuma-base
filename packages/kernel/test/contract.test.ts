// The plugin contract as a third party builds against it: the sdk's root export, re-exported by the kernel.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as sdk from '@pneuma-base/sdk'
import { describe, expect, it } from 'vitest'
import * as kernel from '../src/index.js'
import { fixture, outsideFile, owner, plugin, session, tempDir } from './support.js'

const imported = { kind: 'imported' as const, source: null, by: null }

describe('the loader of a plugin outside the repository', () => {
  const GOOD = {
    contract: 2,
    name: 'echo',
    version: '0.1.0',
    summary: '回一句话',
    cognition: { title: '回声', text: '## 回声' },
    storage: [{ dir: 'state', kind: 'body' }],
    statements: ['echo'],
    ownerCommands: [{ name: 'echo now', summary: '', params: {}, destructive: false, ownerOnly: false, run: 'RUN' }],
    views: [{ id: 'echo.page', title: '回声', icon: 'repeat', nav: true, filters: [] }],
    onSay: 'HOOK',
  }

  /**
   * Why `plugins/<dir>/index.js` exporting `parts` over GOOD does not load, past the file it names; null
   * when it loads. Functions are written as the strings RUN and HOOK.
   */
  async function why(parts: Record<string, unknown>, drop: string[] = [], dir = 'echo'): Promise<string | null> {
    const home = tempDir('pb-k-home-')
    const value = Object.fromEntries(Object.entries({ ...GOOD, ...parts }).filter(([k]) => !drop.includes(k)))
    const source = `export default ${JSON.stringify(value).replaceAll('"RUN"', 'async () => ({ outcome: "done", text: "" })').replaceAll('"HOOK"', 'async () => null')}\n`
    mkdirSync(join(home, 'plugins', dir), { recursive: true })
    writeFileSync(join(home, 'plugins', dir, 'index.js'), source)
    const table = await kernel.loadPlugins(home, new Map())
    const reason = await kernel.whyNotLoaded(home, dir)
    expect(table.has(dir), dir).toBe(reason === null)
    return reason === null ? null : reason.slice(reason.indexOf('：') + 1)
  }

  it('loads a plugin of the contract this kernel supports, and refuses one of another contract, one written against contract 1 pointing to the section of the standard that says what changes, a shape it can check without calling a hook, and a command name the kernel uses, naming what is wrong', async () => {
    expect(await why({})).toBeNull()
    const command = (parts: Record<string, unknown>) => ({ ownerCommands: [{ ...GOOD.ownerCommands[0], ...parts }] })
    const host = { flags: [{ name: 'host', hint: '主机', kind: 'value' }] }
    const kernelName = { name: 'plugin', statements: [], views: [], ownerCommands: [{ ...GOOD.ownerCommands[0], name: 'plugin enable' }] }
    const deck = (preview: Record<string, unknown>) => ({ suffix: '.deck', icon: 'box', view: 'echo.page', preview })
    const cases: { parts: Record<string, unknown>; drop?: string[]; dir?: string; names: RegExp }[] = [
      { parts: {}, drop: ['contract'], names: /contract.*2/ },
      { parts: { contract: 3 }, names: /contract.*3.*2/ },
      { parts: { contract: 1 }, names: /contract.*1.*PLUGINS\.md.*从第 1 版到第 2 版/ },
      { parts: command({ params: { secret: { name: 'Key', hint: '账户密钥' } } }), names: /secret/ },
      { parts: command({ params: { ...host, secret: { name: 'host', hint: '账户密钥' } } }), names: /host/ },
      { parts: command({ params: host, act: { kind: 'connected', object: ['host', 7] } }), names: /act/ },
      { parts: { cognition: null, onDescribe: 'HOOK' }, names: /onDescribe/ },
      { parts: { name: 'other' }, names: /other.*echo/ },
      { parts: { statements: 'echo' }, names: /statements/ },
      { parts: { storage: [{ dir: 'state', kind: 'forever' }] }, names: /storage/ },
      { parts: { cognition: { title: '回声' } }, names: /cognition/ },
      { parts: { views: [{ id: 'other.page', title: '', icon: '', nav: true, filters: [] }] }, names: /other\.page/ },
      { parts: command({ name: 'now' }), names: /now/ },
      { parts: command({ run: 'not a function' }), names: /run/ },
      { parts: { ownerCommands: [{ name: 'echo now', summary: '', destructive: false, ownerOnly: false, run: 'RUN' }] }, names: /params/ },
      { parts: { onSay: 'not a function' }, names: /onSay/ },
      { parts: { statements: ['echo', 'twice', 'twice'] }, names: /twice/ },
      { parts: { version: 1 }, names: /version/ },
      { parts: kernelName, dir: 'plugin', names: /plugin enable/ },
      { parts: { ui: '/somewhere/ui', presents: [deck({ web: '../preview.js', data: 'HOOK' })] }, names: /preview/ },
      { parts: { ui: '/somewhere/ui', presents: [deck({ web: 'preview.js', mac: 'Deck.app', data: 'HOOK' })] }, names: /preview.*\.bundle/ },
      { parts: { ui: '/somewhere/ui', presents: [deck({ web: 'preview.js' })] }, names: /preview/ },
      { parts: { presents: [deck({ web: 'preview.js', data: 'HOOK' })] }, names: /preview.*ui/ },
    ]
    for (const c of cases) expect(await why(c.parts, c.drop, c.dir), JSON.stringify(c.parts)).toMatch(c.names)
    expect(await why({ ui: '/somewhere/ui', presents: [deck({ web: 'preview.js', mac: 'Deck.bundle', data: 'HOOK' })] })).toBeNull()
  })

  it('checks a built-in plugin as it checks one of this machine: one that breaks a rule is a fault of this pneuma-base, and throws', async () => {
    const odd = plugin('odd', { ownerCommands: [{ name: 'held list', summary: '', params: {}, destructive: false, ownerOnly: false, run: async () => ({ outcome: 'done', text: '' }) }] })
    await expect(kernel.loadPlugins(tempDir('pb-k-home-'), new Map([['odd', odd]]))).rejects.toThrow(/odd.*held list/)
  })
})

describe('a plugin’s own area', () => {
  it('takes a write whenever a hook runs, also in a library that arrived by sync before this machine had the plugin', async () => {
    const p = plugin('keeper', {
      contract: 2,
      onPut: async (_req, ctx) => {
        const written = await ctx.tools.storage.own.write('state.json', { data: '{}' }, 'empty')
        return { text: 'entry' in written ? 'written' : `refused ${written.reason}` }
      },
    })
    const f = await fixture([p])
    // A synced library carries the configuration, and nothing of the plugin's own area need come with it.
    rmSync(join(f.root, '.pneuma-base', 'keeper'), { recursive: true, force: true })
    await f.reopen()
    const r = await kernel.agentFace.put({ kind: 'place', from: { kind: 'file', path: outsideFile('a') }, to: 'a.md', origin: imported }, f.ctx)
    expect(r).toMatchObject({ outcome: 'accepted', notes: [{ plugin: 'keeper', text: 'written' }] })
    expect(f.read('.pneuma-base/keeper/state.json')).toBe('{}')
  })
})

describe('a hook that did its part but not an outside step', () => {
  it('answers problems beside its note from onPut, onArchive and onSay; the verb’s result stands', async () => {
    const p = plugin('outward', {
      statements: ['ship'],
      onPut: async () => ({ note: { text: '记下了' }, problems: ['没能发布，主人运行 outward sync'] }),
      onArchive: async () => ({ note: null, problems: ['没能下线'] }),
      onSay: async () => ({ outcome: 'heard', note: '记下了', problems: ['目标没有答复'] }),
    })
    const f = await fixture([p])
    const put = await kernel.agentFace.put({ kind: 'place', from: { kind: 'file', path: outsideFile('a') }, to: 'a.md', origin: imported }, f.ctx)
    expect(put).toMatchObject({ outcome: 'accepted', notes: [{ plugin: 'outward', text: '记下了' }], problems: [{ plugin: 'outward', message: '没能发布，主人运行 outward sync' }] })
    const archived = await kernel.agentFace.archive({ kind: 'archive', path: 'a.md' }, f.ctx)
    expect(archived).toMatchObject({ outcome: 'accepted', notes: [], problems: [{ plugin: 'outward', message: '没能下线' }] })
    expect(f.read('_archive/a.md')).toBe('a')
    const said = await kernel.agentFace.say({ kind: 'ship', about: null, text: null, args: {} }, f.ctx)
    expect(said).toEqual({ outcome: 'heard', by: 'outward', note: '记下了', problems: [{ plugin: 'outward', message: '目标没有答复' }] })
  })
})

describe('the tools on a plugin’s context', () => {
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')

  async function probe() {
    const heard: string[] = []
    let grabbed: sdk.PluginContext | undefined
    const p = plugin('probe', {
      onCheck: async (_req, ctx) => ((grabbed = ctx), []),
      onPut: async (req) => (heard.push(req.path), null),
    })
    const f = await fixture([p])
    f.write('notes/a.md', 'a')
    f.write('site/.pneuma-item', '{"format":1}\n')
    f.write('site/index.html', '<h1>')
    for (const left of ['site/.git/HEAD', 'site/node_modules/x.js', 'site/.DS_Store']) f.write(left, 'left out')
    f.write('_archive/old.md', 'old')
    await kernel.agentFace.check({ since: null, includeArchived: false }, f.ctx)
    if (!grabbed) throw new Error('onCheck was not called')
    return { f, ctx: grabbed, heard }
  }

  it('turn an agent’s input into a library path with its region and the bundle it lies in, without asking whether something is there', async () => {
    const { f, ctx } = await probe()
    const t = ctx.tools
    expect(await t.resolve('site/index.html')).toEqual({ path: 'site/index.html', region: 'content', bundle: 'site' })
    expect(await t.resolve(join(f.root, 'notes', 'a.md'))).toEqual({ path: 'notes/a.md', region: 'content', bundle: null })
    expect(await t.resolve('.pneuma-base/probe/x')).toMatchObject({ region: 'kernel' })
    expect(await t.resolve('../elsewhere.md')).toBeNull()
    expect(t.regionOf('_archive/old.md' as sdk.LibraryPath)).toBe('archive')
    expect(t.archivedPath('a.md' as sdk.LibraryPath)).toBe('_archive/a.md')
    expect(t.originalPath('_archive/a.md' as sdk.LibraryPath)).toBe('a.md')
    expect('abs' in t).toBe(false)
    expect(await t.resolve('notes/absent.md')).toEqual({ path: 'notes/absent.md', region: 'content', bundle: null })
    for (const input of ['', '.', '..', '../x.md', f.root, join(f.root, '..', 'x.md')]) expect(await t.resolve(input), input).toBeNull()
  })

  it('say what is at a path, and give a bundle’s files and fingerprints from storage', async () => {
    const { ctx } = await probe()
    const t = ctx.tools
    expect(await t.what(['site', 'notes/a.md', 'notes', 'gone.md'] as sdk.LibraryPath[])).toMatchObject([{ kind: 'bundle' }, { kind: 'file' }, { kind: 'folder' }, { kind: 'none', entry: null }])
    expect(await t.storage.content('notes/a.md')).toMatchObject({ kind: 'file', fingerprint: sha('a'), size: 1 })
    const site = await t.storage.content('site', { manifest: true })
    expect(site).toMatchObject({ kind: 'dir', fingerprint: sha(`index.html\0${sha('<h1>')}\n`), files: 1 })
    expect(!sdk.isFailure(site) && site.kind === 'dir' ? site.manifest?.entries : null).toEqual([{ path: 'index.html', fingerprint: sha('<h1>'), size: 4 }])
    expect(await t.storage.content('gone.md')).toMatchObject({ outcome: 'failed', reason: 'no_such_place' })
    for (const v1 of ['thing', 'things', 'files', 'copyOut', 'fingerprint', 'manifest', 'fingerprintOfManifest', 'fingerprintOfFile', 'putting']) expect(v1 in t, v1).toBe(false)
  })

  it('agree with each other and with the verbs that a symbolic link in the library is no item: none follows one', async () => {
    const { f, ctx } = await probe()
    const t = ctx.tools
    const outside = tempDir('pb-k-outside-')
    writeFileSync(join(outside, 'o.md'), 'outside')
    mkdirSync(join(outside, 'dir'))
    writeFileSync(join(outside, 'dir', 'x.md'), 'x')
    symlinkSync(join(f.root, 'notes', 'a.md'), join(f.root, 'alias.md'))
    symlinkSync(join(outside, 'o.md'), join(f.root, 'out.md'))
    symlinkSync(join(outside, 'dir'), join(f.root, 'outdir'))
    symlinkSync(join(f.root, 'notes'), join(f.root, 'notelink'))
    symlinkSync(join(f.root, 'site'), join(f.root, 'sitelink'))
    symlinkSync(join(f.root, 'notes', 'a.md'), join(f.root, 'site', 'inlink.md'))

    const site = await t.storage.content('site', { manifest: true })
    expect(!sdk.isFailure(site) && site.kind === 'dir' ? site.manifest?.entries.map((e) => e.path) : null).toEqual(['index.html'])
    const linked = ['alias.md', 'out.md', 'outdir', 'outdir/x.md', 'notelink/a.md', 'sitelink', 'site/inlink.md'] as sdk.LibraryPath[]
    for (const [i, at] of (await t.what(linked)).entries()) expect(at.kind === 'other' || at.kind === 'none', linked[i]).toBe(true)
    for (const path of linked) expect(sdk.isFailure(await t.storage.content(path)), path).toBe(true)
    for (const path of ['alias.md', 'notelink/a.md', 'outdir/x.md']) {
      expect(await t.resolve(path), path).toMatchObject({ path })
      expect(await t.resolve(join(f.root, path)), path).toMatchObject({ path })
    }

    const put = (req: sdk.PutRequest) => kernel.agentFace.put(req, ctx)
    expect(await put({ kind: 'register', path: 'alias.md', origin: imported })).toMatchObject({ outcome: 'refused', reason: 'no-such-file' })
    expect(await put({ kind: 'register', path: 'notelink/a.md', origin: imported })).toMatchObject({ outcome: 'refused', reason: 'no-such-file' })
    expect(await put({ kind: 'move', from: 'out.md', to: 'moved.md' })).toMatchObject({ outcome: 'refused', reason: 'no-such-file' })
    // Storage takes nothing below a link: a place there is outside the library.
    expect(await put({ kind: 'place', from: { kind: 'file', path: outsideFile('new') }, to: 'outdir/new.md', origin: imported })).toMatchObject({ outcome: 'refused', reason: 'outside-library' })
    expect(existsSync(join(outside, 'dir', 'new.md'))).toBe(false)
    expect(await kernel.agentFace.archive({ kind: 'archive', path: 'alias.md' }, ctx)).toMatchObject({ outcome: 'refused', reason: 'no-such-file' })
    expect(await kernel.agentFace.inspect({ target: 'out.md' }, ctx)).toMatchObject({ file: null })
  })

  it('mark a directory as one item with the kernel’s marker, compare the places its own rows expect, hand back a bundle’s manifest, and put through the agent face so every plugin hears it', async () => {
    const { f, ctx, heard } = await probe()
    const t = ctx.tools
    f.write('made/page.html', '<p>')
    expect(await t.what(['made' as sdk.LibraryPath])).toMatchObject([{ kind: 'folder' }])
    expect(sdk.isFailure(await t.markBundle('made' as sdk.LibraryPath))).toBe(false)
    expect(await t.what(['made' as sdk.LibraryPath])).toMatchObject([{ kind: 'bundle' }])
    expect(readFileSync(join(f.root, 'made', kernel.BUNDLE_MARKER), 'utf8')).toBe(readFileSync(join(f.root, 'site', kernel.BUNDLE_MARKER), 'utf8'))
    // A marker there already, as a directory replaced over a bundle keeps it, is written over.
    expect(sdk.isFailure(await t.markBundle('made' as sdk.LibraryPath))).toBe(false)

    const [a] = await t.storage.glance(['notes/a.md'])
    const token = (a as sdk.Description).token as string
    await t.storage.records.put({ expected: [{ key: 'notes/a.md', fields: { token }, value: 1 }, { key: 'notes/b.md', fields: { token: 'empty' }, value: 1 }] })
    expect(await t.storage.lookRows('expected', 'token')).toMatchObject({ compared: 2, same: 2, changed: [], gone: [], more: null })
    f.write('notes/b.md', 'b')
    expect(await t.storage.lookRows('expected', 'token')).toMatchObject({ compared: 2, same: 1, changed: [{ place: 'notes/b.md' }], more: null })

    const answer = await t.storage.content('site', { manifest: true })
    expect(answer).toMatchObject({ kind: 'dir', manifest: { entries: [{ path: 'index.html', size: 4 }], more: null } })
    if (sdk.isFailure(answer) || answer.kind !== 'dir' || !answer.manifest) throw new Error('no manifest')
    expect(answer.fingerprint).toBe(kernel.fingerprintOfManifest(answer.manifest.entries))

    const r = await t.put({ kind: 'place', from: { kind: 'file', path: outsideFile('b') }, to: 'b.md', origin: imported })
    expect(r).toMatchObject({ outcome: 'accepted', path: 'b.md' })
    expect(heard).toEqual(['b.md'])
  })
})

describe('a name a plugin claims', () => {
  const command = (name: string, text: string): sdk.OwnerCommand => ({ name, summary: '', params: {}, destructive: false, ownerOnly: false, run: async () => ({ outcome: 'done', text }) })
  const first = plugin('first', {
    statements: ['deployable'],
    onSay: async () => ({ outcome: 'heard', note: 'first heard' }),
    ownerCommands: [command('first on', 'first on')],
    views: [{ id: 'first.sites', title: '网站', icon: 'globe', nav: true, filters: [] }],
  })
  // A table made without the loader can hold a plugin that shares a command or view name with another.
  const second = Object.freeze(plugin('second', {
    statements: ['deployable', 'second-only'],
    onSay: async () => ({ outcome: 'heard', note: 'second heard' }),
    ownerCommands: [command('first on', 'second on'), command('second off', 'second off')],
  }))
  const owners = (f: Awaited<ReturnType<typeof fixture>>, table: Map<string, sdk.Plugin>): kernel.OwnerCall => ({ ctx: f.ctx, table, env: {}, viaGrant: false, confirm: async () => true })

  it('cannot be taken by a plugin added later, nor at init: plugin enable and init refuse it, naming each name taken, and change nothing', async () => {
    const table = new Map<string, sdk.Plugin>([['first', first], ['second', second]])
    const f = await fixture([first])
    const enabled = await kernel.ownerFace.dispatch(owners(f, table), 'plugin enable', { positional: ['second'], flags: {} })
    expect(enabled).toMatchObject({ outcome: 'refused', reason: 'name-taken' })
    expect(enabled.text).toContain('deployable')
    expect(enabled.text).toContain('first on')
    expect(enabled.text).not.toContain('second-only')
    expect(JSON.parse(f.read('.pneuma-base/config.json')).plugins).toEqual(['first'])

    const root = join(tempDir(), 'lib')
    const init = await kernel.initLibrary(root, { plugins: ['first', 'second'], table, actor: owner, session, home: tempDir('pb-k-home-') })
    expect(init).toMatchObject({ outcome: 'refused', reason: 'name-taken' })
    expect(init.text).toContain('deployable')
    expect(existsSync(join(root, '.pneuma-base'))).toBe(false)
  })

  it('in a configuration that already has a clash stays with the earlier plugin; the later one’s is left out and listed', async () => {
    const f = await fixture([first])
    // Edited by hand, or synced from machines that installed one each.
    f.write('.pneuma-base/config.json', JSON.stringify({ ...JSON.parse(f.read('.pneuma-base/config.json')), plugins: ['first', 'second'] }))
    const library = await kernel.openLibrary(f.root, new Map<string, sdk.Plugin>([['first', first], ['second', second]]))
    if (library === null) throw new Error('no library')
    f.library = library
    f.ctx = kernel.makeContext(library, owner, session, f.home)
    const said = await kernel.agentFace.say({ kind: 'deployable', about: null, text: null, args: {} }, f.ctx)
    expect(said).toMatchObject({ outcome: 'heard', by: 'first' })
    const listed = said.problems.filter((p) => p.plugin === 'second').map((p) => p.message)
    expect(listed).toEqual([expect.stringContaining('deployable'), expect.stringContaining('first on')])
    expect(await kernel.agentFace.say({ kind: 'second-only', about: null, text: null, args: {} }, f.ctx)).toMatchObject({ outcome: 'heard', by: 'second' })
    const commands = kernel.ownerFace.commands(f.library.plugins).filter((c) => c.by !== 'kernel').map((c) => `${c.by}: ${c.name}`)
    expect(commands).toEqual(['first: first on', 'second: second off'])
    expect(kernel.viewerFace.views(f.library).problems.map((p) => p.plugin)).toEqual(['second', 'second'])
  })
})

describe('a plugin’s own lifecycle', () => {
  const calls = (f: Awaited<ReturnType<typeof fixture>>, table: Map<string, sdk.Plugin>): kernel.OwnerCall => ({ ctx: f.ctx, table, env: {}, viaGrant: false, confirm: async () => true })
  const configured = (f: Awaited<ReturnType<typeof fixture>>) => JSON.parse(f.read('.pneuma-base/config.json')).plugins

  it('hears archive purge through onPurged, with the paths as they were in the archive', async () => {
    const heard: string[][] = []
    const f = await fixture([plugin('keeper', { onPurged: async (paths) => void heard.push([...paths]) }), plugin('broken', { onPurged: async () => { throw new Error('purge broke') } })])
    const r1 = await kernel.ownerFace.dispatch(calls(f, new Map()), 'archive purge', { positional: [], flags: {} })
    expect(r1).toMatchObject({ outcome: 'done', problems: [] })
    expect(heard).toEqual([])
    f.write('_archive/a.md', 'a')
    f.write('_archive/site/.pneuma-item', '{"format":1}\n')
    f.write('_archive/site/index.html', '<h1>')
    const r2 = await kernel.ownerFace.dispatch(calls(f, new Map()), 'archive purge', { positional: [], flags: {} })
    expect(r2).toMatchObject({ outcome: 'done', problems: [{ plugin: 'broken', message: 'purge broke' }] })
    expect(heard).toEqual([['_archive/a.md', '_archive/site']])
  })

  it('hears its own plugin enable once through onAdd; what it reports shows in the answer, which still succeeds', async () => {
    const f = await fixture()
    const seen: string[] = []
    const reporter = plugin('reporter', {
      onAdd: async (ctx) => {
        seen.push(ctx.library.plugins.map((p) => p.name).join(','))
        return { problems: ['目标还没设：运行 reporter target set'] }
      },
    })
    const thrower = plugin('thrower', { onAdd: async () => { throw new Error('add broke') } })
    const table = new Map<string, sdk.Plugin>([['reporter', reporter], ['thrower', thrower]])
    const add = (name: string) => kernel.ownerFace.dispatch(calls(f, table), 'plugin enable', { positional: [name], flags: {} })
    expect(await add('reporter')).toMatchObject({ outcome: 'done', problems: [{ plugin: 'reporter', message: '目标还没设：运行 reporter target set' }] })
    expect(seen).toEqual(['reporter'])
    f.ctx = { ...f.ctx, library: (await kernel.openLibrary(f.root, table)) as sdk.Library }
    expect(await add('reporter')).toMatchObject({ outcome: 'done', problems: [] })
    expect(seen).toHaveLength(1)
    expect(await add('thrower')).toMatchObject({ outcome: 'done', problems: [{ plugin: 'thrower', message: 'add broke' }] })
    expect(configured(f)).toEqual(['reporter', 'thrower'])
  })

  it('may refuse plugin disable through onRemove, saying why; --force removes it and repeats the warning', async () => {
    const warning = '还有 3 个网站在线；先运行 holder off，网站才会下线。'
    const holder = plugin('holder', { onRemove: async () => ({ refuse: warning }) })
    const thrower = plugin('thrower', { onRemove: async () => { throw new Error('remove broke') } })
    const f = await fixture([holder, thrower])
    const table = new Map<string, sdk.Plugin>([['holder', holder], ['thrower', thrower]])
    const remove = (name: string, flags: sdk.OwnerArgs['flags'] = {}) => kernel.ownerFace.dispatch(calls(f, table), 'plugin disable', { positional: [name], flags })
    const refused = await remove('holder')
    expect(refused).toMatchObject({ outcome: 'refused', reason: 'plugin-refused' })
    expect(refused.text).toContain(warning)
    expect(refused.text).toContain('--force')
    // What the page offers beside the refusal: the same command with --force, asking first with the plugin's sentence.
    if (refused.outcome !== 'refused') return
    expect(refused.offer).toMatchObject({
      tone: 'danger',
      confirm: expect.stringContaining(warning),
      inputs: [],
      call: { face: 'owner', command: 'plugin disable', args: { positional: ['holder'], flags: { force: true } } },
    })
    expect(configured(f)).toEqual(['holder', 'thrower'])
    const offered = refused.offer?.call
    if (offered?.face !== 'owner') throw new Error('no owner call offered')
    const anyway = await kernel.ownerFace.dispatch(calls(f, table), offered.command, offered.args)
    expect(anyway).toMatchObject({ outcome: 'done' })
    expect(anyway.text).toContain(warning)
    expect(configured(f)).toEqual(['thrower'])
    await f.reopen()
    expect(await remove('thrower')).toMatchObject({ outcome: 'done', problems: [{ plugin: 'thrower', message: 'remove broke' }] })
    expect(configured(f)).toEqual([])
  })
})

describe('a plugin’s paragraph in the description', () => {
  const calls = (f: Awaited<ReturnType<typeof fixture>>, table: Map<string, sdk.Plugin>): kernel.OwnerCall => ({ ctx: f.ctx, table, env: {}, viaGrant: false, confirm: async () => true })
  const SECTION = '## 目标：发到哪里\n\n这个库装了**目标**插件。'
  /** What the target it is set to asks, kept whole in its own place; `refuse` writes it and refuses, `note` writes it in a command that is not setup. */
  const writes = (answer: 'done' | 'refused') =>
    async (args: sdk.CommandArgs, ctx: sdk.PluginContext): Promise<sdk.OwnerAnswer> => {
      const own = ctx.tools.storage.own
      const [at] = await own.glance(['asks'])
      await own.write('asks', { data: args.positional[0] ?? '' }, at !== undefined && sdk.isDescribed(at) && at.kind !== 'none' ? (at.token ?? 'empty') : 'empty')
      return answer === 'done' ? { outcome: 'done', text: '' } : { outcome: 'refused', reason: 'no', text: '' }
    }
  const command = (name: string, answer: 'done' | 'refused', setup: boolean): sdk.OwnerCommand => ({
    name: `target ${name}`,
    summary: '',
    params: { positional: [{ name: 'asks', hint: '要求', required: true }] },
    destructive: false,
    ownerOnly: true,
    ...(setup ? { setup: true } : {}),
    run: writes(answer),
  })
  const target = plugin('target', {
    cognition: { title: '目标', text: SECTION },
    storage: [{ dir: '.', kind: 'body' }],
    ownerCommands: [command('set', 'done', true), command('refuse', 'refused', true), command('note', 'done', false)],
    onDescribe: async (ctx) => {
      const read = await ctx.tools.storage.own.read('asks')
      return sdk.isFailure(read) || read.data === null ? null : `目标要求：${Buffer.from(read.data).toString('utf8')}。`
    },
  })
  const description = (f: Awaited<ReturnType<typeof fixture>>) => f.read('PNEUMA-BASE.md')
  const stamp = (f: Awaited<ReturnType<typeof fixture>>) => statSync(join(f.root, 'PNEUMA-BASE.md'), { bigint: true }).mtimeNs

  it('follows its section whenever the description is written, and is written again after a setup command of its answered done, only when the text changed', async () => {
    const f = await fixture([target])
    const table = new Map<string, sdk.Plugin>([['target', target]])
    const run = (name: string, ...positional: string[]) => kernel.ownerFace.dispatch(calls(f, table), name, { positional, flags: {} })
    expect(description(f)).toContain(`${SECTION}\n\n## `)
    expect(await run('target set', '至多 256 个文件')).toMatchObject({ outcome: 'done', problems: [] })
    expect(description(f)).toContain(`${SECTION}\n\n目标要求：至多 256 个文件。\n\n`)
    const written = stamp(f)
    await run('target set', '至多 256 个文件')
    await run('target refuse', '至多 4 MiB')
    await run('target note', '顶上有 index.html')
    expect([stamp(f), description(f)]).toEqual([written, expect.stringContaining('目标要求：至多 256 个文件。')])
    // A change of the configuration writes the description as the plugin now describes itself.
    expect(await kernel.ownerFace.dispatch(calls(f, table), 'grant create', { positional: ['g'], flags: { agent: ['x'] } })).toMatchObject({ outcome: 'done' })
    expect(description(f)).toContain('目标要求：顶上有 index.html。')
  })

  it('from a hook that throws adds nothing and is a problem of that plugin; the others’ paragraphs stand', async () => {
    const broken = plugin('broken', { cognition: { title: '坏的', text: '## 坏的：总出错\n\n这个库装了**坏的**插件。' }, onDescribe: async () => { throw new Error('describe broke') } })
    const f = await fixture([target])
    const table = new Map<string, sdk.Plugin>([['target', target], ['broken', broken]])
    await kernel.ownerFace.dispatch(calls(f, table), 'target set', { positional: ['至多 256 个文件'], flags: {} })
    const added = await kernel.ownerFace.dispatch(calls(f, table), 'plugin enable', { positional: ['broken'], flags: {} })
    expect(added).toMatchObject({ outcome: 'done', problems: [{ plugin: 'broken', message: 'describe broke' }] })
    expect(description(f)).toContain('这个库装了**坏的**插件。\n\n## ')
    expect(description(f)).toContain('目标要求：至多 256 个文件。')
  })
})
