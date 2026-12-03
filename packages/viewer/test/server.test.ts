// The server's contract: only this machine and the token holder reach /api; the file
// endpoint gives the content and the archive and nothing else; views and calls over HTTP; a
// directory that is not a library can be made one. Runs the built server, as the command line does.
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, existsSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initLibrary, type Plugin, type PluginTable, OWNER_ACTOR } from '@pneuma-base/kernel'
import { FRAME_CLASSES } from '@pneuma-base/sdk/frame'
import { afterEach, describe, expect, it } from 'vitest'
import { startServer, type RunningServer } from '../dist/server/index.js'

const tempDir = (prefix: string) => realpathSync(mkdtempSync(join(process.env.PNEUMA_BASE_TEST_TMP ?? tmpdir(), prefix)))

const running: RunningServer[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((s) => s.close()))
})

type Lib = { root: string; home: string; write(path: string, content: string): void }

async function library(plugins: Plugin[] = []): Promise<Lib> {
  const root = join(tempDir('pb-v-'), 'lib')
  const table = new Map(plugins.map((p) => [p.name as string, p]))
  const home = tempDir('pb-v-home-')
  await initLibrary(root, { plugins: plugins.map((p) => p.name), table, actor: OWNER_ACTOR, session: { id: 's', source: 'flag', cwd: '/', machine: 'm', transcript: null }, home })
  return {
    root,
    home,
    write(path, content) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), content)
    },
  }
}

async function serve(dir: string, opts: { table?: PluginTable; env?: Record<string, string>; home?: string } = {}): Promise<RunningServer> {
  const server = await startServer({ dir, builtins: opts.table ?? new Map(), home: opts.home ?? tempDir('pb-v-home-'), env: opts.env ?? {}, port: 0 })
  running.push(server)
  return server
}

type Answer = { status: number; type: string; headers: Record<string, string | string[] | undefined>; text: string; json(): any }

/** A raw HTTP request, so the test can send any Host header. */
function http(server: RunningServer, path: string, opts: { token?: string | null; host?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Answer> {
  const token = opts.token === undefined ? server.token : opts.token
  const sep = path.includes('?') ? '&' : '?'
  const full = token === null ? path : `${path}${sep}token=${token}`
  return new Promise((resolve, reject) => {
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body)
    const req = request(
      { host: '127.0.0.1', port: server.port, path: full, method: body === undefined ? 'GET' : 'POST', headers: { host: opts.host ?? `127.0.0.1:${server.port}`, ...(body ? { 'content-type': 'application/json' } : {}), ...opts.headers } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), headers: res.headers, text, json: () => JSON.parse(text) })
        })
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

describe('the description at the root', () => {
  it('is brought to what the product says now when the server begins serving the library', async () => {
    const lib = await library()
    const today = readFileSync(join(lib.root, 'PNEUMA-BASE.md'), 'utf8')
    lib.write('PNEUMA-BASE.md', 'written by an earlier version\n')
    const server = await serve(lib.root, { home: lib.home })
    await http(server, '/api/view?view=files')
    await expect.poll(() => readFileSync(join(lib.root, 'PNEUMA-BASE.md'), 'utf8')).toBe(today)
  })
})

describe('who reaches the server', () => {
  it('refuses /api without the token or with a wrong one; takes it as a query parameter or a header; serves the page itself without the token, and nothing above it', async () => {
    const lib = await library()
    const server = await serve(lib.root)
    expect((await http(server, '/api/state', { token: null })).status).toBe(401)
    expect((await http(server, '/api/state', { token: 'x'.repeat(server.token.length) })).status).toBe(401)
    expect((await http(server, '/api/file?path=a.md', { token: null })).status).toBe(401)
    expect((await http(server, '/api/state')).status).toBe(200)
    const viaHeader = await fetch(`http://127.0.0.1:${server.port}/api/state`, { headers: { 'x-pneuma-token': server.token } })
    expect(viaHeader.status).toBe(200)

    const page = await http(server, '/', { token: null })
    expect(page.status).toBe(200)
    expect(page.type).toContain('text/html')
    expect(page.text).toContain('<div id="root">')
    expect((await http(server, '/../../package.json', { token: null })).status).toBe(404)
  })

  it('serves the page and the desk’s host page under a policy that lets nothing in them send to another origin: scripts their own, the inline ones by hash, connections to the server, pictures also over https', async () => {
    const server = await serve(tempDir('pb-v-'))
    for (const path of ['/', '/plugin-kit/preview.html']) {
      const page = await http(server, path, { token: null })
      const policy = String(page.headers['content-security-policy'])
      const directive = (name: string) => policy.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `))
      expect([directive('default-src'), directive('connect-src'), directive('img-src')]).toEqual(["default-src 'self'", "connect-src 'self'", "img-src 'self' data: blob: https:"])
      expect(directive('script-src')).toMatch(/^script-src 'self'( 'sha256-[A-Za-z0-9+/]+={0,2}')+$/)
      // The page's own inline scripts run: each is the one a hash names.
      for (const [, body] of page.text.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) expect(policy).toContain(`'sha256-${createHash('sha256').update(body ?? '').digest('base64')}'`)
    }
  })
})

describe('the file endpoint', () => {
  it('gives files of the content and the archive as they are, a file inside a bundle, and one range of a file when asked; never a path outside the library, the kernel’s files, a folder, a bundle itself or a link that leads out; and never lets the browser run a library file', async () => {
    const lib = await library()
    lib.write('notes/a.md', '# 你好')
    lib.write('_archive/old.txt', 'old')
    lib.write('site/.pneuma-item', '{"format":1}\n')
    lib.write('site/index.html', '<h1>hi</h1>')
    lib.write('_archive/old-site/.pneuma-item', '{"format":1}\n')
    lib.write('_archive/old-site/a.txt', 'archived inner')
    lib.write('notes/long.txt', 'abcdefghij')
    lib.write('page.html', '<script>alert(1)</script>')
    lib.write('pic.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    lib.write('blob.bin', '\u0000\u0001\u0002')
    lib.write('clip.mp4', '\u0000\u0000\u0000\u0018ftypmp42')
    lib.write('dir/inner.md', 'x')
    const outside = join(tempDir('pb-v-out-'), 'secret.txt')
    writeFileSync(outside, 'secret')
    symlinkSync(outside, join(lib.root, 'leak.txt'))
    symlinkSync(join(lib.root, '.pneuma-base', 'config.json'), join(lib.root, 'config-link.json'))
    const server = await serve(lib.root)
    const file = (path: string, headers?: Record<string, string>) => http(server, `/api/file?path=${encodeURIComponent(path)}`, headers === undefined ? {} : { headers })

    for (const [path, text] of [['notes/a.md', '# 你好'], ['_archive/old.txt', 'old'], ['site/index.html', '<h1>hi</h1>'], ['_archive/old-site/a.txt', 'archived inner']]) {
      const r = await file(path as string)
      expect(r, path).toMatchObject({ status: 200, text })
      expect(r.type, path).toBe('text/plain; charset=utf-8')
    }

    expect((await file('notes/long.txt')).headers['accept-ranges']).toBe('bytes')
    const part = await file('notes/long.txt', { range: 'bytes=2-5' })
    expect(part).toMatchObject({ status: 206, text: 'cdef' })
    expect(part.headers['content-range']).toBe('bytes 2-5/10')
    expect((await file('notes/long.txt', { range: 'bytes=-3' })).text).toBe('hij')
    expect((await file('notes/long.txt', { range: 'bytes=20-' })).status).toBe(416)

    for (const path of ['../a.md', '../../etc/passwd', outside, '.pneuma-base/config.json', 'PNEUMA-BASE.md', 'notes/../../x', 'leak.txt', 'config-link.json', '', '.', 'dir', 'site', 'site/../../x']) {
      const r = await file(path)
      expect(r.status, path).toBe(404)
      expect(r.text, path).not.toContain('secret')
    }

    const html = await file('page.html')
    expect(html.type).toBe('text/plain; charset=utf-8')
    expect(html.headers['content-security-policy']).toContain('sandbox')
    expect(html.headers['x-content-type-options']).toBe('nosniff')
    expect((await file('pic.svg')).headers['content-security-policy']).toContain('sandbox')
    expect((await file('blob.bin')).type).toBe('application/octet-stream')
    // A video plays in the page's own preview only when it is typed as one.
    expect((await file('clip.mp4')).type).toBe('video/mp4')
  })

  it('does not fetch a placeholder’s content unless asked', async () => {
    // A storage program that answers as a sync service's placeholder would for files named *.placeholder.
    const dir = tempDir('pb-v-core-')
    const proxy = join(dir, 'core')
    writeFileSync(
      proxy,
      `#!/usr/bin/env node
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const real = spawn(process.env.REAL_CORE, process.argv.slice(2), { stdio: ['pipe', 'pipe', 'inherit'] })
const asked = new Map()
createInterface({ input: process.stdin }).on('line', (line) => {
  const r = JSON.parse(line)
  if (r.op === 'read' && String(r.place).endsWith('.placeholder') && r.fetch !== true) return process.stdout.write(JSON.stringify({ id: r.id, outcome: 'failed', reason: 'elsewhere', size: 4096 }) + '\\n')
  if (r.op === 'read') require('node:fs').appendFileSync(process.env.READS, r.place + (r.fetch ? ' fetch' : '') + '\\n')
  real.stdin.write(line + '\\n')
}).on('close', () => real.stdin.end())
real.stdout.pipe(process.stdout)
real.on('exit', (code) => process.exit(code ?? 0))
`,
    )
    chmodSync(proxy, 0o755)
    const reads = join(dir, 'reads.txt')
    writeFileSync(reads, '')
    const before = { core: process.env.PNEUMA_BASE_CORE, real: process.env.REAL_CORE, reads: process.env.READS }
    process.env.REAL_CORE = fileURLToPath(new URL('../../../core/target/release/pneuma-base-core', import.meta.url))
    process.env.READS = reads
    process.env.PNEUMA_BASE_CORE = proxy
    try {
      const lib = await library()
      lib.write('cloud/report.placeholder', 'the bytes of the report')
      const server = await serve(lib.root)
      const unasked = await http(server, `/api/file?path=${encodeURIComponent('cloud/report.placeholder')}`)
      expect(unasked.status).toBe(409)
      expect(unasked.json()).toEqual({ error: 'elsewhere', size: 4096 })
      expect(readFileSync(reads, 'utf8')).not.toContain('cloud/report.placeholder')
      const asked = await http(server, `/api/file?path=${encodeURIComponent('cloud/report.placeholder')}&fetch=1`)
      expect(asked).toMatchObject({ status: 200, text: 'the bytes of the report' })
      expect(readFileSync(reads, 'utf8')).toContain('cloud/report.placeholder fetch')
    } finally {
      for (const [k, v] of [['PNEUMA_BASE_CORE', before.core], ['REAL_CORE', before.real], ['READS', before.reads]] as const) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })
})

describe('a library with no plugin over HTTP', () => {
  it('archives and takes back through calls, leaving the files where expected; answers a malformed call with 400 and changes nothing', async () => {
    const lib = await library()
    lib.write('notes/a.md', 'a')
    lib.write('a.md', 'a')
    const server = await serve(lib.root)
    const archive = (kind: string, path: string) => http(server, '/api/call', { body: { call: { face: 'agent', verb: 'archive', request: { kind, path } }, confirmed: false } })
    const done = (await archive('archive', 'notes/a.md')).json()
    expect(done).toMatchObject({ tone: 'good', result: { outcome: 'accepted' } })
    expect(existsSync(join(lib.root, 'notes/a.md'))).toBe(false)
    expect(readFileSync(join(lib.root, '_archive/notes/a.md'), 'utf8')).toBe('a')
    expect((await archive('unarchive', '_archive/notes/a.md')).json()).toMatchObject({ tone: 'good', result: { outcome: 'accepted' } })
    expect(readFileSync(join(lib.root, 'notes/a.md'), 'utf8')).toBe('a')
    expect(existsSync(join(lib.root, '_archive/notes/a.md'))).toBe(false)

    for (const call of [null, { face: 'agent', verb: 'delete', request: {} }, { face: 'agent', verb: 'archive', request: { kind: 'shred', path: 'a.md' } }, { face: 'owner', command: 1 }]) {
      expect((await http(server, '/api/call', { body: { call, confirmed: true } })).status, JSON.stringify(call)).toBe(400)
    }
    expect(readFileSync(join(lib.root, 'a.md'), 'utf8')).toBe('a')
  })

  it('a destructive call runs only with the page’s confirmation, and never when the server runs in an agent session', async () => {
    const lib = await library()
    lib.write('_archive/old.md', 'o')
    const purge = (server: RunningServer, confirmed: boolean) => http(server, '/api/call', { body: { call: { face: 'owner', command: 'archive purge', args: { positional: [], flags: {} } }, confirmed } })
    const inSession = await serve(lib.root, { env: { CLAUDE_CODE_SESSION_ID: 'x' } })
    expect((await purge(inSession, true)).json()).toMatchObject({ tone: 'bad', result: { outcome: 'refused', reason: 'agent-session' } })
    const server = await serve(lib.root)
    expect((await purge(server, false)).json()).toMatchObject({ tone: 'bad', result: { outcome: 'refused', reason: 'not-confirmed' } })
    expect(existsSync(join(lib.root, '_archive/old.md'))).toBe(true)
    expect((await purge(server, true)).json()).toMatchObject({ tone: 'good', result: { outcome: 'done' } })
    expect(existsSync(join(lib.root, '_archive'))).toBe(false)
  })

  it('gives the root as people read it, the home directory as ~; holds no state, a server started afresh showing the same views; and a revision stamp that changes when a file changes, looking into no directory no record points into', async () => {
    const home = tempDir('pb-v-user-')
    const root = join(home, 'work', 'lib')
    await initLibrary(root, { plugins: [], table: new Map(), actor: OWNER_ACTOR, session: { id: 's', source: 'flag', cwd: '/', machine: 'm', transcript: null }, home: tempDir('pb-v-home-') })
    writeFileSync(join(root, 'a.md'), 'a')
    const first = await serve(root)
    const before = process.env.HOME
    process.env.HOME = home
    try {
      expect((await http(first, '/api/state')).json().library).toMatchObject({ root, shown: '~/work/lib' })
    } finally {
      process.env.HOME = before
    }
    const files = (await http(first, '/api/view?view=files')).text
    await first.close()
    const server = await serve(root)
    expect((await http(server, '/api/view?view=files')).text).toBe(files)

    const rev = async () => (await http(server, '/api/rev')).json().rev as string
    const a = await rev()
    expect(await rev()).toBe(a)
    writeFileSync(join(root, 'new.md'), 'n')
    expect(await rev()).not.toBe(a)
    // ARCHITECTURE.md「界面的服务」: the stamp looks at the open directories only, never into one no record points into.
    mkdirSync(join(root, 'closed'))
    writeFileSync(join(root, 'closed/x.md'), 'x')
    const b = await rev()
    expect(b).not.toBe(a)
    writeFileSync(join(root, 'closed/y.md'), 'y')
    expect(await rev()).toBe(b)
  })
})

describe('the owner’s name and picture', () => {
  it('set from the settings page, change /api/state and /api/rev, so every open page fetches again; a profile.json cut short reads as none and breaks no page', async () => {
    const lib = await library()
    const server = await serve(lib.root, { home: lib.home })
    const rev = async () => (await http(server, '/api/rev')).json().rev as string
    const before = await rev()
    const set = await http(server, '/api/call', { body: { call: { face: 'owner', command: 'profile set', args: { positional: [], flags: { name: ['熊猫'] } } }, confirmed: false } })
    expect(set.json()).toMatchObject({ tone: 'good', result: { outcome: 'done' } })
    expect((await http(server, '/api/state')).json().owner).toMatchObject({ name: '熊猫' })
    expect(await rev()).not.toBe(before)
    writeFileSync(join(lib.home, 'owner', 'profile.json'), '{"name":"熊')
    const state = await http(server, '/api/state')
    expect(state.status).toBe(200)
    expect(state.json().owner).toMatchObject({ name: null, avatar: null })
  })
})

describe('a directory that is not a library', () => {
  it('says so, and init makes it a library with the chosen plugins', async () => {
    const dir = tempDir('pb-v-plain-')
    writeFileSync(join(dir, 'kept.md'), 'kept')
    const pager: Plugin = { contract: 2, name: 'pager' as Plugin['name'], cognition: { title: '测试插件', text: '## 测试' }, storage: [], statements: [], ownerCommands: [] }
    const server = await serve(dir, { table: new Map([['pager', pager]]) })
    expect((await http(server, '/api/state')).json()).toMatchObject({ library: null, views: [], available: [{ name: 'pager', title: '测试插件' }] })
    expect((await http(server, '/api/view?view=files')).status).toBe(409)
    expect((await http(server, '/api/init', { body: { plugins: ['nope'] } })).json()).toMatchObject({ tone: 'bad', result: { reason: 'unknown-plugin' } })
    expect((await http(server, '/api/init', { body: { plugins: ['pager'] } })).json()).toMatchObject({ tone: 'good', result: { outcome: 'done' } })
    const config = JSON.parse(readFileSync(join(dir, '.pneuma-base/config.json'), 'utf8'))
    expect(config.plugins).toEqual(['pager'])
    expect(readFileSync(join(dir, 'kept.md'), 'utf8')).toBe('kept')
    expect((await http(server, '/api/state')).json().library.root).toBe(dir)
    expect((await http(server, '/api/init', { body: { plugins: [] } })).json()).toMatchObject({ result: { reason: 'already-a-library' } })
  })
})

describe('a plugin’s own pages and the kit they load (custom blocks)', () => {
  const name = (n: string) => n as Plugin['name']
  /** A ui directory with a page, a script in a folder, and beside it a file that must stay out of reach. */
  function uiDir(): string {
    const dir = tempDir('pb-v-ui-')
    mkdirSync(join(dir, 'ui', 'js'), { recursive: true })
    writeFileSync(join(dir, 'ui', 'page.html'), '<!doctype html><p>drawn page</p>')
    writeFileSync(join(dir, 'ui', 'js', 'app.js'), 'console.log(1)')
    writeFileSync(join(dir, 'secret.txt'), 'outside the ui directory')
    symlinkSync(join(dir, 'secret.txt'), join(dir, 'ui', 'out.txt'))
    return join(dir, 'ui')
  }
  const drawn = (ui: string): Plugin => ({ contract: 2, name: name('drawn'), cognition: null, storage: [], statements: [], ownerCommands: [], ui })

  it('serves an enabled plugin’s ui files without the token, as pages that cannot reach the viewer’s origin; nothing for a plugin the library has not enabled, or one without ui, and nothing outside the ui directory; and the frame kit at a fixed address any frame can load, with every call and class the sdk’s frame types promise', async () => {
    const plugin = drawn(uiDir())
    const lib = await library([plugin])
    const server = await serve(lib.root, { table: new Map([['drawn', plugin]]) })
    const page = await http(server, '/plugin-ui/drawn/page.html', { token: null })
    expect(page.status).toBe(200)
    expect(page.type).toContain('text/html')
    expect(page.text).toContain('drawn page')
    expect(page.headers['content-security-policy']).toContain('sandbox allow-scripts')
    expect(page.headers['content-security-policy']).not.toContain('allow-same-origin')
    expect(page.headers['referrer-policy']).toBe('no-referrer')
    expect(page.headers['x-content-type-options']).toBe('nosniff')
    const script = await http(server, '/plugin-ui/drawn/js/app.js', { token: null })
    expect(script.status).toBe(200)
    expect(script.type).toContain('text/javascript')
    expect((await http(server, '/plugin-ui/drawn/page.html', { token: null, host: 'evil.example' })).status).toBe(403)

    const bare: Plugin = { contract: 2, name: name('bare'), cognition: null, storage: [], statements: [], ownerCommands: [] }
    const other = await library([bare])
    const s1 = await serve(other.root, { table: new Map([['drawn', plugin], ['bare', bare]]) })
    expect((await http(s1, '/plugin-ui/drawn/page.html', { token: null })).status).toBe(404)
    expect((await http(s1, '/plugin-ui/bare/page.html', { token: null })).status).toBe(404)
    for (const path of ['/plugin-ui/drawn/..%2Fsecret.txt', '/plugin-ui/drawn/%2e%2e/secret.txt', '/plugin-ui/drawn/js/..%2F..%2Fsecret.txt', '/plugin-ui/drawn/out.txt', '/plugin-ui/drawn/js', '/plugin-ui/drawn/', '/plugin-ui/drawn/missing.html']) {
      const r = await http(server, path, { token: null })
      expect(r.status, path).toBe(404)
      expect(r.text, path).not.toContain('outside the ui directory')
    }

    for (const [path, type] of [['/plugin-kit/frame.js', 'text/javascript'], ['/plugin-kit/frame.css', 'text/css']] as const) {
      const r = await http(server, path, { token: null })
      expect(r.status, path).toBe(200)
      expect(r.type, path).toContain(type)
      expect(r.headers['access-control-allow-origin'], path).toBe('*')
    }
    const kit = (await http(server, '/plugin-kit/frame.js', { token: null })).text
    for (const call of ['onData', 'run', 'open']) expect(kit, call).toMatch(new RegExp(`\\b${call}\\(`))
    const sheet = (await http(server, '/plugin-kit/frame.css', { token: null })).text
    const missing = FRAME_CLASSES.filter((c) => !new RegExp(`(^|[\\s,}>])\\.${c}\\s*[{,:.>[]`, 'm').test(sheet))
    expect(missing).toEqual([])
  })
})

describe('an item drawn by its plugin’s own component', () => {
  it('answers how the plugin presenting an item draws it, its web root and its compiled bundle; null when no plugin presents it, its kind has no preview, or its data is null', async () => {
    const ui = tempDir('pb-v-ui-')
    writeFileSync(join(ui, 'preview.js'), 'export function mount() {}\n')
    mkdirSync(join(ui, 'Deck.bundle'))
    const view = { id: 'decks.item', title: 'Decks', icon: 'box' as const, nav: false, filters: [] }
    const plugin: Plugin = { contract: 2, name: 'decks' as Plugin['name'], cognition: null, storage: [], statements: [], ownerCommands: [], ui, views: [view],
      onView: async () => ({ title: 'Decks', subtitle: null, blocks: [] }),
      presents: [
        { suffix: '.deck', view: view.id, icon: 'box', webRoot: 'content', card: async () => ({ title: 'Quarterly review', shows: null, opens: null }),
          preview: { web: 'preview.js', mac: 'Deck.bundle', data: async (path) => (path.startsWith('blank') ? null : { kind: 'deck', pages: [{ file: 'a.html', title: 'Cover' }] }) } },
        { suffix: '.sheet', view: view.id, icon: 'box', preview: { web: 'preview.js', mac: 'Missing.bundle', data: async () => ({ kind: 'sheet' }) } },
        { suffix: '.note', view: view.id, icon: 'box' },
      ] }
    const lib = await library([plugin])
    for (const item of ['one.deck', 'blank.deck', 'two.sheet', 'three.note']) {
      lib.write(`${item}/.pneuma-item`, '{}')
      lib.write(`${item}/content/a.html`, '<h1>Cover</h1>')
    }
    lib.write('loose.md', 'not an item')
    const server = await serve(lib.root, { table: new Map([[plugin.name, plugin]]) })
    const ask = (path: string) => http(server, `/api/item-preview?path=${encodeURIComponent(path)}`)
    expect((await http(server, '/api/item-preview?path=one.deck', { token: null })).status).toBe(401)

    const deck = await ask('one.deck')
    expect(deck.status, deck.text).toBe(200)
    const answer = deck.json()
    expect(answer).toEqual({ plugin: 'decks', web: '/plugin-ui/decks/preview.js', mac: join(realpathSync(ui), 'Deck.bundle'), data: { kind: 'deck', pages: [{ file: 'a.html', title: 'Cover' }] }, webRoot: expect.stringMatching(/^\/work-preview\/[\w-]+\/[\w-]+\/$/), text: 'Quarterly review' })
    expect((await http(server, `${answer.webRoot}a.html`, { token: null })).text).toBe('<h1>Cover</h1>')
    expect((await http(server, answer.web, { token: null })).text).toContain('export function mount')

    // No web root and no bundle on this machine: both null; no card: the plugin names it.
    expect((await ask('two.sheet')).json()).toEqual({ plugin: 'decks', web: '/plugin-ui/decks/preview.js', mac: null, data: { kind: 'sheet' }, webRoot: null, text: 'decks' })
    for (const path of ['blank.deck', 'three.note', 'loose.md', 'nothing.deck', 'one.deck/content', '../one.deck']) {
      const r = await ask(path)
      expect(r.status, path).toBe(200)
      expect(r.json(), path).toBeNull()
    }
  })

  it('serves the desk’s host page with the design tokens written in', async () => {
    const server = await serve(tempDir('pb-v-'))
    const page = await http(server, '/plugin-kit/preview.html', { token: null })
    expect(page.status).toBe(200)
    expect(page.type).toContain('text/html')
    expect(page.headers['referrer-policy']).toBe('no-referrer')
    expect(page.headers['cache-control']).toBe('no-store')
    expect(page.text).toMatch(/<html lang="(zh-CN|ja|en)" data-shell>/)
    expect(page.text).toContain('/api/item-preview')
    expect(page.text).not.toContain('/* tokens */')
    for (const rule of [':root {', ":root:where([data-scheme='dark']) {", 'html[data-shell] {']) expect(page.text).toContain(rule)
  })
})

describe('archived web previews', () => {
  it('issues a read capability to the owner for only a presented bundle’s web root', async () => {
    const plugin: Plugin = { contract: 2, name: 'web' as Plugin['name'], cognition: null, storage: [], statements: [], ownerCommands: [],
      views: [{ id: 'web.item', title: 'Web', icon: 'box', nav: false, filters: [] }],
      onView: async () => ({ title: 'Web', subtitle: null, blocks: [] }),
      presents: [{ suffix: '.site', view: 'web.item', icon: 'box', webRoot: 'content' }] }
    const lib = await library([plugin])
    lib.write('one.site/.pneuma-item', '{}')
    lib.write('one.site/content/index.html', '<h1>saved page</h1>')
    lib.write('one.site/work.json', '{}')
    const server = await serve(lib.root, { table: new Map([[plugin.name, plugin]]) })
    const issue = '/api/web-preview?item=one.site'
    expect((await http(server, issue, { token: null })).status).toBe(401)
    const nested = await http(server, '/api/web-preview?item=one.site/content')
    expect(nested.status, nested.text).toBe(404)
    const { base } = (await http(server, issue)).json()
    expect(base).not.toContain(server.token)
    const read = await http(server, base + 'index.html', { token: null, headers: { origin: 'null' } })
    expect(read.status).toBe(200)
    expect(read.headers['referrer-policy']).toBe('no-referrer')
    expect(read.headers['content-security-policy']).toContain("sandbox allow-scripts;")
    expect(read.text).toBe('<h1>saved page</h1>')
    expect((await http(server, base + 'work.json', { token: null })).status).toBe(404)
    expect((await http(server, base + 'index.html', { token: null, body: {} })).status).toBe(404)
  })
})
