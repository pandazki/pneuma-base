// A plugin is a directory (index.js, what it imports, an optional ui/) the owner installs
// on this machine, replaces, lists and uninstalls; a running UI server uses a changed plugin on its
// next request. That these are the owner's alone is packages/kernel/test/owner.test.ts's; a secret set
// from the settings page, packages/kernel/test/secrets.test.ts's.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PNEUMA_BASE_VERSION } from '@pneuma-base/kernel'
import { pager, writePlugin } from './fixtures/machine-plugins.js'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox
let home: string
let lib: string

beforeEach(() => {
  sb = sandbox()
  home = join(sb.home, '.pneuma-base')
  lib = join(tempDir(), 'lib')
  expect(sb.run(['init', lib]).code).toBe(0)
})

const source = (files: Record<string, string>) => writePlugin(join(tempDir('pb-src-'), 'dist'), files)
const install = (dir: string) => sb.run(['plugin', 'install', dir, '--json'])

describe('a plugin on this machine', () => {
  it('is installed from a directory, with the modules it imports and its ui, saying its version; refused under a built-in name, as no plugin, or with a command that declares no params, at enable too when put in place by hand, leaving the installed one as it was; listed with version, contract, its short line and whole text, and which a library has; replaced, saying which version replaced which; uninstalled once no library given has it, refusing a built-in plugin and one this machine does not have', () => {
    const r = install(source(pager('第一版', '0.1.0')))
    expect(r.code, r.stderr).toBe(0)
    expect(r.json()).toMatchObject({ outcome: 'done', data: { name: 'pager', version: '0.1.0', replaced: null } })
    expect(r.json().text).toContain('pager 0.1.0')
    const dir = join(home, 'plugins', 'pager')
    expect(readFileSync(join(dir, 'lib', 'words.js'), 'utf8')).toContain('第一版')
    expect(existsSync(join(dir, 'ui', 'page.html'))).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))).toEqual({ type: 'module' })

    // Refused, leaving the installed one as it was.
    const builtIn = install(source({ 'index.js': "export default { contract: 2, name: 'ledger', cognition: null, storage: [], statements: [], ownerCommands: [] }\n" }))
    expect(builtIn.json()).toMatchObject({ outcome: 'refused', reason: 'built-in-name' })
    const bad = pager('坏的', '9.9.9')
    const broken = install(source({ ...bad, 'index.js': (bad['index.js'] as string).replace('contract: 2', 'contract: 7') }))
    expect(broken.json()).toMatchObject({ outcome: 'refused', reason: 'plugin-failed-to-load' })
    expect(broken.json().text).toMatch(/contract\D+7/)
    const badParams = source({
      'index.js': `export default { contract: 2, name: 'odd', cognition: null, storage: [], statements: [], ownerCommands: [
  { name: 'odd go', summary: '', destructive: false, ownerOnly: false, params: { flags: [{ name: 'quiet', hint: '安静', kind: 'boolean', required: true }] }, run: async () => ({ outcome: 'done', text: '' }) },
] }\n`,
    })
    expect(install(badParams).json().text).toMatch(/--quiet\b.*required/)
    expect(install(join(tempDir('pb-empty-'))).json()).toMatchObject({ outcome: 'refused', reason: 'plugin-failed-to-load' })
    expect(readFileSync(join(home, 'plugins', 'pager', 'lib', 'words.js'), 'utf8')).toContain('第一版')
    expect(existsSync(join(home, 'plugins', 'odd'))).toBe(false)
    const LOOSE = {
      'package.json': '{ "type": "module" }\n',
      'index.js': `export default { contract: 2, name: 'loose', cognition: null, storage: [], statements: [], ownerCommands: [
  { name: 'loose go', summary: '', destructive: false, ownerOnly: false, run: async () => ({ outcome: 'done', text: '' }) },
] }\n`,
    }
    const loose = install(source(LOOSE))
    expect(loose.json()).toMatchObject({ outcome: 'refused', reason: 'plugin-failed-to-load' })
    expect(loose.json().text).toMatch(/「loose go」.*params/)
    expect(existsSync(join(home, 'plugins', 'loose'))).toBe(false)
    writePlugin(join(home, 'plugins', 'loose'), LOOSE)
    const added = sb.run(['plugin', 'enable', 'loose', '--library', lib, '--json'])
    expect(added.json()).toMatchObject({ outcome: 'refused', reason: 'plugin-failed-to-load' })
    expect(added.json().text).toMatch(/「loose go」.*params/)
    expect(JSON.parse(readFileSync(join(lib, '.pneuma-base', 'config.json'), 'utf8')).plugins).toEqual(['ledger', 'pneuma-skills'])

    // Listed, on this machine and for a library.
    const machine = sb.run(['plugin', 'list'])
    expect(machine.code, machine.stderr).toBe(0)
    expect(machine.stdout).toContain('pager 0.1.0  契约 2 · 已安装\n    一页字\n')
    expect(machine.stdout).toContain(`ledger ${PNEUMA_BASE_VERSION}  契约 2 · 内置\n    溯源：`)
    expect(machine.stdout).toMatch(/溯源：[^\n]+\n {4}记录每个条目由哪次会话/)
    expect(machine.stdout).not.toContain('此资料库已启用')
    expect(sb.run(['plugin', 'enable', 'pager', '--library', lib]).code).toBe(0)
    const listed = sb.run(['plugin', 'list', '--library', lib, '--json']).json().data.plugins
    expect(listed).toContainEqual({ name: 'pager', version: '0.1.0', contract: 2, title: null, summary: '一页字', about: null, origin: 'machine', enabled: true, failed: null })
    expect(listed).toContainEqual(expect.objectContaining({ name: 'ledger', origin: 'built-in', enabled: true }))
    expect(listed).toContainEqual(expect.objectContaining({ name: 'deploy', origin: 'built-in', enabled: false }))
    // Each built-in plugin: a title, a short line of twenty characters at most, and its whole text in sentences.
    const titles = Object.fromEntries(listed.map((p: { name: string; title: string | null }) => [p.name, p.title]))
    expect([titles.ledger, titles.version, titles.sync, titles.deploy, titles.search]).toEqual(['溯源', '版本管理', '同步', '部署', '搜索'])
    for (const name of ['ledger', 'version', 'sync', 'deploy', 'search']) {
      const p = listed.find((q: { name: string }) => q.name === name)
      expect(p, name).toMatchObject({ version: PNEUMA_BASE_VERSION, summary: expect.stringMatching(/^[^\n。]{1,20}$/u), about: expect.stringMatching(/^[^\n]+。$/u) })
    }

    // Replaced.
    const again = install(source(pager('第二版', '0.2.0')))
    expect(again.code, again.stderr).toBe(0)
    expect(again.json()).toMatchObject({ data: { version: '0.2.0', replaced: '0.1.0' } })
    expect(readFileSync(join(dir, 'lib', 'words.js'), 'utf8')).toContain('第二版')

    // Uninstalled.
    const held = sb.run(['plugin', 'uninstall', 'pager', '--library', lib, '--json'])
    expect(held.json()).toMatchObject({ outcome: 'refused', reason: 'still-enabled' })
    expect(sb.run(['plugin', 'uninstall', 'pager', '--json']).json()).toMatchObject({ outcome: 'done' })
    expect(existsSync(dir)).toBe(false)
    const find = sb.run(['--library', lib, 'find', '--json'])
    expect(find.json().problems).toContainEqual(expect.objectContaining({ plugin: 'pager' }))
    expect(sb.run(['plugin', 'uninstall', 'ledger', '--json']).json()).toMatchObject({ outcome: 'refused', reason: 'built-in' })
    expect(sb.run(['plugin', 'uninstall', 'nobody', '--json']).json()).toMatchObject({ outcome: 'refused', reason: 'not-on-machine' })
  })

  it('installs optional launch adapters and independently pins, updates, and rolls back a default', () => {
    const list = () => sb.run(['plugin', 'list', '--json']).json().data.plugins
    expect(list()).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'codex-opener', version: '1.0.0', origin: 'built-in' }),
      expect.objectContaining({ name: 'claude-code-opener', version: '1.0.0', origin: 'built-in' }),
    ]))
    expect(list()).not.toContainEqual(expect.objectContaining({ name: 'orca' }))
    expect(install('orca').json()).toMatchObject({ outcome: 'done', data: { name: 'orca', version: '1.0.0' } })
    expect(list()).toContainEqual(expect.objectContaining({ name: 'orca', origin: 'machine' }))
    const newer = source({ 'index.js': "export default { contract: 2, name: 'codex-opener', version: '1.1.0', cognition: null, storage: [], statements: [], ownerCommands: [], provenance: [] }\n" })
    const update = () => sb.run(['plugin', 'update', 'codex-opener', newer, '--json']).json()
    expect(sb.run(['plugin', 'pin', 'codex-opener', '--json']).json()).toMatchObject({ outcome: 'done', data: { pinned: true, version: '1.0.0' } })
    expect(update()).toMatchObject({ outcome: 'refused', reason: 'adapter-install-failed' })
    expect(sb.run(['plugin', 'pin', 'codex-opener', '--clear', '--json']).json()).toMatchObject({ outcome: 'done', data: { pinned: false } })
    expect(update()).toMatchObject({ outcome: 'done', data: { version: '1.1.0', replaced: '1.0.0' } })
    expect(sb.run(['plugin', 'rollback', 'codex-opener', '--json']).json()).toMatchObject({ outcome: 'done', data: { version: '1.0.0' } })
    expect(list()).toContainEqual(expect.objectContaining({ name: 'codex-opener', version: '1.0.0' }))
  })
})

// ---- the UI's server ----

const running: ChildProcessWithoutNullStreams[] = []
afterEach(() => {
  for (const child of running.splice(0)) child.kill('SIGINT')
})

/** Starts `pneuma-base view` and answers its address and token once it printed them. */
function serve(): Promise<{ origin: string; token: string }> {
  const child = sb.start(['view', lib, '--no-open', '--port', '0'])
  running.push(child)
  return new Promise((resolve, reject) => {
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8')
      const match = /(http:\/\/127\.0\.0\.1:\d+)\/\?token=([0-9a-f]+)/.exec(out)
      if (match) resolve({ origin: match[1] as string, token: match[2] as string })
    })
    child.once('exit', (code) => reject(new Error(`view exited with ${code}: ${out}`)))
  })
}

async function api(server: { origin: string; token: string }, path: string): Promise<any> {
  const res = await fetch(`${server.origin}${path}${path.includes('?') ? '&' : '?'}token=${server.token}`)
  return res.json()
}

const textOf = (view: any) => view.blocks.find((b: any) => b.kind === 'text')?.text

describe('a running UI server', () => {
  it('uses a plugin’s changed files on its next request, without a restart', async () => {
    install(source(pager('第一版', '0.1.0')))
    sb.run(['plugin', 'enable', 'pager', '--library', lib])
    const server = await serve()
    expect(textOf(await api(server, '/api/view?view=pager.page'))).toBe('第一版')
    install(source(pager('第二版', '0.2.0')))
    expect(textOf(await api(server, '/api/view?view=pager.page'))).toBe('第二版')
    writePlugin(join(home, 'plugins', 'pager'), { 'lib/words.js': "export const WORDS = '第三版'\nexport const VERSION = '0.3.0'\n" })
    expect(textOf(await api(server, '/api/view?view=pager.page'))).toBe('第三版')
    const page = await fetch(`${server.origin}/plugin-ui/pager/page.html`)
    expect(await page.text()).toContain('第二版')
  })
})
