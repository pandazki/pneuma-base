// Putting different content at a path keeps the old content, a file's or a directory item's; the
// owner gets it back with the same bytes; at a terminal, input that ends is no confirmation (the gate
// itself is plugin-mechanism.test.ts's). Owner operations show up in an agent's check. With the
// ledger, an archived item stays out of the stale lists, its origin still readable.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { agentFace, initLibrary, makeContext, openLibrary, type Library, type Session, OWNER_ACTOR, agentActor } from '@pneuma-base/kernel'
import { beforeAll, describe, expect, it } from 'vitest'
import { builtinPlugins } from '../dist/plugins.js'
import { factsOf, sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
let outside: string

/** A fresh machine and a library with the ledger. */
function fresh() {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  outside = tempDir('pb-outside-')
  expect(sb.run(['init', lib]).code).toBe(0)
}

const agent = (args: string[], input?: string | Buffer, session = 's1') =>
  sb.run(['--library', lib, '--as', 'claude-code', '--session', session, ...args], { cwd: outside, ...(input === undefined ? {} : { input }) })
const owner = (args: string[], env?: Record<string, string>) => sb.run([...args, '--library', lib], { cwd: outside, ...(env ? { env } : {}) })
const ok = <R extends { code: number; stdout: string; stderr: string }>(r: R): R => {
  expect(r.code, `${r.stdout}\n${r.stderr}`).toBe(0)
  return r
}
const sections = (r: { json: () => any }) => r.json().sections as { title: string; body: string; data: any }[]
/** A check section's data; for a list of items, the first ones it names, which are all of them below twenty. */
const section = (list: { title: string; data: any }[], title: string) => {
  const data = list.find((s) => s.title === title)?.data
  return data?.shown ?? data
}

function write(root: string, files: Record<string, string | Buffer>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
}

/** Every regular file under `dir`, by relative path, with its bytes. */
function filesOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name)
      if (statSync(path).isDirectory()) walk(path)
      else out[relative(dir, path)] = readFileSync(path).toString('base64')
    }
  }
  walk(dir)
  return out
}

const OLD = Buffer.from(Array.from({ length: 256 }, (_, i) => i))
const NEW = Buffer.from('the new version\n')

// One library: the tests run in order, each on what the one before left.
describe('a new version over an old one', () => {
  beforeAll(() => {
    fresh()
    ok(agent(['put', '-', '--to', 'report.bin', '--generated'], OLD))
    writeFileSync(join(outside, 'report.bin'), NEW)
  })

  it('keeps the old content of a file, a file nobody registered and a directory item; ledger copies restore gives the owner the same bytes at a new path, and refuses to overwrite', () => {
    const r = ok(agent(['put', 'report.bin', '--to', 'report.bin', '--generated', '--json']))
    expect(r.json()).toMatchObject({ outcome: 'accepted', copied: true })
    expect(readFileSync(join(lib, 'report.bin'))).toEqual(NEW)
    const data = sections(ok(agent(['inspect', 'report.bin', '--json'])))[0]?.data
    expect(data.versions).toHaveLength(2)
    expect(data.held).toHaveLength(1)
    expect(readFileSync(join(lib, data.held[0]))).toEqual(OLD)

    expect(ok(owner(['ledger', 'copies', 'list'])).stdout).toContain('report.bin')
    expect(owner(['ledger', 'copies', 'restore', 'report.bin', '--to', 'report.bin']).code).toBe(2)
    expect(readFileSync(join(lib, 'report.bin'))).toEqual(NEW)
    ok(owner(['ledger', 'copies', 'restore', 'report.bin', '--to', 'restored/report.bin']))
    expect(readFileSync(join(lib, 'restored/report.bin'))).toEqual(OLD)
    const restored = sections(ok(agent(['inspect', 'restored/report.bin', '--json'])))[0]?.data
    expect(restored.origin).toMatchObject({ kind: 'imported', by: 'owner' })

    writeFileSync(join(lib, 'dropped.md'), 'by hand')
    writeFileSync(join(outside, 'dropped.md'), 'by the agent')
    ok(agent(['put', 'dropped.md', '--to', 'dropped.md', '--generated']))
    const dropped = sections(ok(agent(['inspect', 'dropped.md', '--json'])))[0]?.data
    expect(readFileSync(join(lib, dropped.held[0]), 'utf8')).toBe('by hand')

    // A directory item: what is made from a file inside it is made from it; a new tree over it keeps the old tree.
    write(outside, { 'site/index.html': '<h1>v1</h1>', 'site/css/site.css': 'body{}', 'site/img/logo.png': Buffer.from([0, 1, 2, 255]) })
    ok(agent(['put', 'site', '--to', 'sites/a', '--generated']))
    ok(agent(['put', '-', '--to', 'review.md', '--generated', '--from', 'sites/a/index.html'], 'review'))
    expect(sections(ok(agent(['inspect', 'review.md', '--json'])))[0]?.data.basis).toMatchObject([{ path: 'sites/a' }])
    const old = filesOf(join(lib, 'sites/a'))
    write(outside, { 'site/index.html': '<h1>v2</h1>', 'site/about.html': 'about' })
    rmSync(join(outside, 'site/img'), { recursive: true })
    expect(ok(agent(['put', 'site', '--to', 'sites/a', '--generated', '--json'])).json()).toMatchObject({ outcome: 'accepted', copied: true })
    expect(Object.keys(filesOf(join(lib, 'sites/a'))).sort()).toEqual(['.pneuma-item', 'about.html', 'css/site.css', 'index.html'])
    expect(ok(owner(['ledger', 'copies', 'list'])).stdout).toContain('sites/a')
    ok(owner(['ledger', 'copies', 'restore', 'sites/a', '--to', 'restored/a']))
    expect(filesOf(join(lib, 'restored/a'))).toEqual(old)
    const tree = ok(agent(['inspect', 'restored/a', '--json']))
    expect(tree.json().file).toMatchObject({ kind: 'bundle', level: { entries: [{ name: 'css' }, { name: 'img' }, { name: 'index.html' }], more: 0 } })
    expect(sections(tree)[0]?.data).toMatchObject({ origin: { kind: 'imported', by: 'owner' } })
  })

  it.skipIf(!HAS_PTY)('in a terminal, input that ends (Ctrl+D) is no confirmation: refused, exit 2; typing yes confirms', () => {
    const copiesDir = join(lib, '.pneuma-base/ledger/held')
    const copies = readdirSync(copiesDir).length
    expect(copies).toBeGreaterThan(0)
    const ended = inTerminal('EOF', ['ledger', 'copies', 'drop', '--library', lib])
    expect(ended.stdout).not.toMatch(/Aborted|Ctrl\+D/)
    expect(ended.stdout).toContain('not-confirmed')
    expect(ended.code).toBe(2)
    expect(readdirSync(copiesDir)).toHaveLength(copies)
    const confirmed = inTerminal('yes', ['ledger', 'copies', 'drop', '--library', lib])
    expect(confirmed.code, confirmed.stdout).toBe(0)
    expect(existsSync(copiesDir) ? readdirSync(copiesDir) : []).toEqual([])
  })
})

const TERMINAL = fileURLToPath(new URL('./fixtures/terminal.py', import.meta.url))
const BIN = fileURLToPath(new URL('../dist/bin.js', import.meta.url))
const HAS_PTY = process.platform !== 'win32' && spawnSync('python3', ['--version']).status === 0

/** `pneuma-base ...args` as the owner at a terminal, who answers the confirmation with `answer`, or ends the input. */
function inTerminal(answer: 'EOF' | 'yes', args: string[]): { code: number; stdout: string } {
  const r = spawnSync('python3', [TERMINAL, answer, process.execPath, BIN, ...args], {
    cwd: outside,
    env: { PATH: process.env.PATH ?? '', HOME: sb.home, PNEUMA_BASE_HOME: join(sb.home, '.pneuma-base'), PNEUMA_BASE_LANG: process.env.PNEUMA_BASE_LANG ?? 'zh' },
    encoding: 'utf8',
    timeout: 90_000,
  })
  return { code: r.status ?? -1, stdout: r.stdout }
}

describe('a new tree over a directory item', () => {
  beforeAll(fresh)
  // What the item does not count: its history, its dependencies, what its .gitignore excludes.
  const kept = { '.git/HEAD': 'ref: main\n', 'node_modules/x/i.js': 'm', 'secrets/key.txt': 'token=abc\n', 'app.local': 'dev cfg\n' }
  /** The owner's folder at `path`, registered in place by an agent; then the agent's rewrite, outside. */
  function registered(path: string, rewrite: Record<string, string>) {
    write(join(lib, path), { ...kept, '.gitignore': 'secrets/\n*.local\n', 'main.py': 'code v1\n', 'notes.txt': 'notes\n' })
    ok(agent(['put', path, '--imported', '--source', "owner's repo"]))
    write(join(outside, `rewrite-${path}`), rewrite)
  }
  const text = (files: Record<string, string>, path: string) => (files[path] === undefined ? undefined : Buffer.from(files[path], 'base64').toString())

  it('replaces only what the item counts: what it does not count stays in the folder with its bytes, and check finds the item as recorded', () => {
    registered('myrepo', { '.gitignore': 'secrets/\n*.local\n', 'main.py': 'code v2\n' })
    ok(agent(['put', 'rewrite-myrepo', '--to', 'myrepo', '--generated', '--from', 'myrepo']))
    const now = filesOf(join(lib, 'myrepo'))
    for (const [path, bytes] of Object.entries(kept)) expect(text(now, path)).toBe(bytes)
    expect(text(now, 'main.py')).toBe('code v2\n')
    expect(now['notes.txt']).toBeUndefined()
    expect(ok(agent(['check', '--json'])).json().sections.find((s: any) => s.title === '外部修改')).toBeUndefined()
  })

  it('refuses, changing nothing, when the new tree would count what the item does not: kept-out names those paths', () => {
    registered('other', { 'main.py': 'code v2\n' })
    const before = filesOf(join(lib, 'other'))
    const r = agent(['put', 'rewrite-other', '--to', 'other', '--generated', '--from', 'other', '--json'])
    expect(r.code).toBe(2)
    expect(r.json()).toMatchObject({ outcome: 'refused', reason: 'kept-out' })
    expect(r.json().subject).toContain('app.local')
    expect(r.json().subject).toContain('secrets')
    expect(filesOf(join(lib, 'other'))).toEqual(before)
  })
})

describe('the same content put again', () => {
  beforeAll(fresh)

  it('adds the basis it names that the record lacks, as say basis would, and says so; naming nothing new writes no fact', () => {
    for (const name of ['flat', 'usage', 'tiered']) ok(agent(['put', '-', '--to', `p/${name}.md`, '--imported'], name))
    ok(agent(['put', '-', '--to', 'p/cmp.md', '--generated', '--from', 'p/flat.md', 'p/usage.md'], 'v1'))
    writeFileSync(join(outside, 'cmp.md'), 'v2')
    ok(agent(['put', 'cmp.md', '--to', 'p/cmp.md', '--generated']))
    const again = ok(agent(['put', 'cmp.md', '--to', 'p/cmp.md', '--generated', '--from', 'p/flat.md', 'p/usage.md', 'p/tiered.md', '--from-external', 'pricing call', '--json'])).json()
    expect(again.notes).toMatchObject([{ plugin: 'ledger', data: { added: { items: 1, outside: 1 } } }])
    const view = ok(agent(['inspect', 'p/cmp.md', '--json'])).json().sections[0].data
    expect(view.basis.map((b: { path: string }) => b.path)).toEqual(['p/flat.md', 'p/usage.md', 'p/tiered.md'])
    expect(view.outside).toEqual(['pricing call'])
    const facts = factsOf(lib).length
    ok(agent(['put', 'cmp.md', '--to', 'p/cmp.md', '--generated', '--from', 'p/tiered.md']))
    expect(factsOf(lib)).toHaveLength(facts)
  })
})

describe('owner operations', () => {
  beforeAll(fresh)

  it('are news in an agent’s check after its last visit when they change the content, the capabilities or the published state; setup before an agent’s first visit is not, unless it asks since a moment', () => {
    const setup = ['plugin enable', 'deploy target set']
    const target = () => join(tempDir('pb-www-'), 'www')
    ok(owner(['plugin', 'enable', 'deploy']))
    ok(owner(['deploy', 'target', 'set', '--kind', 'folder', '--to', target()]))

    writeFileSync(join(outside, 'brief.md'), 'brief\n')
    ok(agent(['put', 'brief.md', '--to', 'brief.md', '--imported'], undefined, 'claude-1'))
    ok(agent(['say', 'deployable', 'brief.md'], undefined, 'claude-1'))
    ok(owner(['deploy', 'publish', 'brief.md']))

    // A brand-new agent arriving via start or check sees the put, say and deploy publish, not the setup before them.
    const started = ok(sb.run(['--library', lib, '--as', 'codex', '--session', 'codex-1', 'start', '接着做'], { cwd: outside })).stdout
    for (const setupOp of setup) expect(started).not.toContain(setupOp)
    expect(started).toContain('导入 brief.md')
    expect(started).toContain('pneuma-base deploy publish')

    const firstCheck = ok(sb.run(['--library', lib, '--as', 'antigravity', '--session', 'agy-1', 'check'], { cwd: outside })).stdout
    for (const setupOp of setup) expect(firstCheck).not.toContain(setupOp)
    expect(firstCheck).toContain('pneuma-base deploy publish')

    // Explicit --since asks for everything since that moment, including setup operations.
    const explicit = ok(sb.run(['--library', lib, '--as', 'antigravity', '--session', 'agy-1', 'check', '--since', '2000-01-01T00:00:00Z'], { cwd: outside })).stdout
    for (const setupOp of setup) expect(explicit).toContain(`pneuma-base ${setupOp}`)

    // Once codex has visited, a later setup change by the owner IS news on codex's next visit.
    ok(owner(['deploy', 'target', 'set', '--kind', 'folder', '--to', target()]))
    const returning = ok(sb.run(['--library', lib, '--as', 'codex', '--session', 'codex-2', 'check'], { cwd: outside })).stdout
    expect(returning).toContain('pneuma-base deploy target set')

    // Enabling and disabling a plugin is news to an agent that was here; creating and revoking a grant is not.
    ok(agent(['check'], undefined, 's1'))
    const withTest = (args: string[]) => ok(sb.runWithTestPlugins([...args, '--library', lib], { cwd: outside }))
    withTest(['plugin', 'enable', 'recorder'])
    withTest(['grant', 'create', 'helper', '--agent', 'codex'])
    withTest(['grant', 'revoke', 'helper'])
    withTest(['plugin', 'disable', 'recorder'])

    const r = ok(agent(['check', '--json'], undefined, 's2'))
    const since = section(sections(r), '最近动态')
    const ops = since.scenes.flatMap((s: any) => s.facts).filter((f: any) => f.kind === 'owner.op').map((f: any) => f.text)
    expect(ops).toHaveLength(2)
    for (const [i, command] of ['plugin enable', 'plugin disable'].entries()) expect(ops[i]).toContain(command)
    // That check was a look; the text asks from the same moment the look did.
    const text = ok(agent(['check', '--since', since.since], undefined, 's3')).stdout
    expect(text).toMatch(/^场景 adhoc-owner-\d{4}-\d\d-\d\d · /m)
    expect(text).toContain('pneuma-base plugin disable')
    expect(text).not.toContain('grant')
  })
})

// In process, with the built ledger: the command line adds nothing to what check, find and inspect answer
// here, and each call is a fresh context, as each command is a fresh process.
describe('archive with the ledger', () => {
  let root: string
  let home: string
  let library: Library
  const session = (id: string): Session => ({ id, source: 'flag', cwd: '/', machine: 'test', transcript: null })
  const as = (name: string, id: string) => makeContext(library, agentActor(name), session(id), home)
  const claude = () => as('claude-code', 's1')
  const stdin = (text: string) => ({ kind: 'stdin', content: new TextEncoder().encode(text) }) as const
  const check = async (includeArchived: boolean, ctx = claude()) => (await agentFace.check({ since: 'last', includeArchived }, ctx)).sections as { title: string; data: any }[]
  const archive = async (kind: 'archive' | 'unarchive', path: string) => expect(await agentFace.archive({ kind, path }, claude())).toMatchObject({ outcome: 'accepted' })

  beforeAll(async () => {
    root = join(tempDir(), 'lib')
    home = tempDir('pb-home-')
    const init = await initLibrary(root, { plugins: ['ledger'], table: builtinPlugins, actor: OWNER_ACTOR, session: session('init'), home })
    expect(init.outcome).toBe('done')
    library = (await openLibrary(root, builtinPlugins)) as Library
    expect(await agentFace.put({ kind: 'place', from: stdin('source'), to: 'sources/s.md', origin: { kind: 'imported', source: 'https://example.com/s', by: null } }, claude())).toMatchObject({ outcome: 'accepted' })
    expect(await agentFace.put({ kind: 'place', from: stdin('draft from s'), to: 'drafts/a.md', origin: { kind: 'generated', from: ['sources/s.md'], outside: [] } }, claude())).toMatchObject({ outcome: 'accepted' })
    await archive('archive', 'drafts/a.md')
  })

  it('records an archive and a return as moves of the same item; compares an archived source as usual; keeps an archived item out of find and the stale list by default, in with the switch, its origin readable; enters a file nobody registered when it is archived', async () => {
    const quiet = await check(true)
    for (const title of ['未登记', '已缺失', '已移动']) expect(section(quiet, title), title).toBeUndefined()
    // The same agent did it, so nothing new from others.
    expect(section(await check(false, as('claude-code', 'other')), '最近动态')).toBeUndefined()
    const lines = section(await check(false, as('codex', 'codex-1')), '最近动态').scenes.flatMap((s: any) => s.facts.map((f: any) => f.text))
    expect(lines).toContain('归档 drafts/a.md')

    await archive('archive', 'sources/s.md')
    await archive('unarchive', 'drafts/a.md')
    expect(section(await check(false), '可能已过期')).toBeUndefined()
    writeFileSync(join(root, '_archive/sources/s.md'), 'archived source, edited')
    expect(section(await check(false), '可能已过期')).toMatchObject([{ path: 'drafts/a.md', sources: [{ path: '_archive/sources/s.md' }] }])

    await archive('archive', 'drafts/a.md')
    const found = async (includeArchived: boolean) => (await agentFace.find({ text: 'draft', match: 'terms', filters: {}, includeArchived, skipOwnSession: false }, claude())).hits.filter((h) => h.by === 'ledger').map((h) => h.path)
    expect(await found(false)).toEqual([])
    expect(await found(true)).toEqual(['_archive/drafts/a.md'])
    expect(section(await check(false), '可能已过期')).toBeUndefined()
    expect(section(await check(true), '可能已过期')).toMatchObject([{ path: '_archive/drafts/a.md' }])
    const inspected = await agentFace.inspect({ target: 'drafts/a.md' }, claude())
    expect(inspected.file).toMatchObject({ path: '_archive/drafts/a.md', archived: true })
    expect(inspected.sections[0]?.data).toMatchObject({ origin: { kind: 'generated' }, basis: [{ path: '_archive/sources/s.md' }] })
    await archive('unarchive', 'drafts/a.md')
    expect(section(await check(false), '可能已过期')).toMatchObject([{ path: 'drafts/a.md' }])

    writeFileSync(join(root, 'loose.md'), 'loose')
    await archive('archive', 'loose.md')
    const data = (await agentFace.inspect({ target: 'loose.md' }, claude())).sections[0]?.data
    expect(data).toMatchObject({ origin: { kind: 'unknown' }, archived: true, path: '_archive/loose.md' })
    expect(existsSync(join(root, '_archive/loose.md'))).toBe(true)
  })

  it('records the move of an archive cut short after storage moved the item: archiving it again writes the record', async () => {
    expect(await agentFace.put({ kind: 'place', from: stdin('cut short'), to: 'notes/cut.md', origin: { kind: 'imported', source: null, by: null } }, claude())).toMatchObject({ outcome: 'accepted' })
    // What a kill between storage's move and the ledger's record leaves: the file archived, the record at the old path.
    mkdirSync(join(root, '_archive/notes'), { recursive: true })
    renameSync(join(root, 'notes/cut.md'), join(root, '_archive/notes/cut.md'))
    expect(section(await check(true), '已缺失')).toMatchObject([{ path: 'notes/cut.md' }])
    expect(await agentFace.archive({ kind: 'archive', path: 'notes/cut.md' }, claude())).toMatchObject({ outcome: 'accepted', moved: false })
    expect(section(await check(true), '已缺失')).toBeUndefined()
    expect((await agentFace.inspect({ target: 'notes/cut.md' }, claude())).sections[0]?.data).toMatchObject({ archived: true, path: '_archive/notes/cut.md' })
  })
})
