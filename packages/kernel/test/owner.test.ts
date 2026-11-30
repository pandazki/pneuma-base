// K7 at the kernel: the confirmed path of a destructive command, through an injected confirmer.
// K5 on failure: an operation that throws still sends exactly one event, marked failed.
import { chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentFace, KERNEL_COMMAND_NAMES, ownerFace, type Event, type OwnerCall } from '../src/index.js'
import { fixture, outsideFile, plugin, type Fixture } from './support.js'

const NO_ARGS = { positional: [], flags: {} }

function call(f: Fixture, overrides: Partial<OwnerCall> = {}): OwnerCall {
  return { ctx: f.ctx, table: new Map(), env: {}, viaGrant: false, confirm: async () => true, ...overrides }
}

describe('a destructive owner command', () => {
  it('is refused in an agent session before anyone is asked, naming what showed it, and when the person does not confirm; runs once the person confirms, asked once: the kernel’s and a plugin’s alike', async () => {
    let ran = 0
    const p = plugin('wiper', {
      ownerCommands: [{ name: 'wiper wipe', summary: '', params: {}, destructive: true, ownerOnly: true, run: async () => (ran++, { outcome: 'done', text: 'wiped' }) }],
    })
    const f = await fixture([p])
    f.write('_archive/old.md', 'old')
    let asked = false
    const confirm = async () => (asked = true)
    // The refusal says why, so a person who started the server inside an agent session knows what to change.
    expect(await ownerFace.dispatch(call(f, { env: { CODEX_THREAD_ID: 't' }, confirm }), 'archive purge', NO_ARGS)).toMatchObject({ outcome: 'refused', reason: 'agent-session', text: expect.stringContaining('CODEX_THREAD_ID') })
    expect(await ownerFace.dispatch(call(f, { viaGrant: true, confirm }), 'archive purge', NO_ARGS)).toMatchObject({ outcome: 'refused', reason: 'agent-session', text: expect.stringContaining('授权') })
    expect(await ownerFace.dispatch(call(f, { env: { PNEUMA_BASE_SESSION: 's' }, confirm }), 'wiper wipe', NO_ARGS)).toMatchObject({ outcome: 'refused', reason: 'agent-session' })
    expect(asked).toBe(false)
    expect(await ownerFace.dispatch(call(f, { confirm: async () => false }), 'wiper wipe', NO_ARGS)).toMatchObject({ outcome: 'refused', reason: 'not-confirmed' })
    expect([ran, f.read('_archive/old.md')]).toEqual([0, 'old'])

    const questions: string[] = []
    expect(await ownerFace.dispatch(call(f, { confirm: async (q) => (questions.push(q), true) }), 'archive purge', NO_ARGS)).toMatchObject({ outcome: 'done', problems: [] })
    expect(questions).toHaveLength(1)
    expect(existsSync(join(f.root, '_archive'))).toBe(false)
    expect(await ownerFace.dispatch(call(f), 'wiper wipe', NO_ARGS)).toMatchObject({ outcome: 'done', text: 'wiped' })
    expect(ran).toBe(1)
  })
})

describe('delete', () => {
  it('deletes one item, a file or a whole bundle, in the library or the archive, and tells the plugins', async () => {
    const heard: string[][] = []
    const f = await fixture([plugin('listener', { onPurged: async (paths) => void heard.push([...paths]) })])
    f.write('notes/a.md', 'a')
    f.write('site/.pneuma-item', '')
    f.write('site/index.html', '<p>')
    f.write('_archive/old/b.md', 'b')
    const del = (path: string) => ownerFace.dispatch(call(f), 'delete', { positional: [path], flags: {} })

    expect(await del('site/index.html')).toMatchObject({ outcome: 'refused', reason: 'inside-bundle' })
    expect(await del('notes')).toMatchObject({ outcome: 'refused', reason: 'no-such-item' })
    expect(await del('../outside.md')).toMatchObject({ outcome: 'refused', reason: 'outside-library' })
    expect(heard).toEqual([])

    expect(await del('notes/a.md')).toMatchObject({ outcome: 'done', data: { paths: ['notes/a.md'] } })
    expect(await del('site')).toMatchObject({ outcome: 'done', data: { paths: ['site'] } })
    expect(await del('_archive/old/b.md')).toMatchObject({ outcome: 'done', data: { paths: ['_archive/old/b.md'] } })
    expect([existsSync(join(f.root, 'notes/a.md')), existsSync(join(f.root, 'notes')), existsSync(join(f.root, 'site')), existsSync(join(f.root, '_archive/old'))]).toEqual([false, true, false, false])
    expect(heard).toEqual([['notes/a.md'], ['site'], ['_archive/old/b.md']])
  })

  it('is refused to an agent, and no agent may ask for it', async () => {
    const f = await fixture()
    f.write('a.md', 'a')
    const agent = { ...f.ctx, actor: { kind: 'agent' as const, name: 'codex', grant: null } }
    expect(await ownerFace.dispatch(call(f, { ctx: agent }), 'delete', { positional: ['a.md'], flags: {} })).toMatchObject({ outcome: 'refused', reason: 'agent-session' })
    expect(f.read('a.md')).toBe('a')
  })
})

describe('an owner-only command', () => {
  it('runs for the owner without asking, and is refused for an agent, without asking, naming what showed it', async () => {
    let ran = 0
    const p = plugin('switch', {
      ownerCommands: [{ name: 'switch on', summary: '', params: {}, destructive: false, ownerOnly: true, run: async () => (ran++, { outcome: 'done', text: 'on' }) }],
    })
    const f = await fixture([p])
    let asked = false
    const confirm = async () => (asked = true)
    expect(await ownerFace.dispatch(call(f, { confirm }), 'switch on', NO_ARGS)).toMatchObject({ outcome: 'done', text: 'on' })
    expect(asked).toBe(false)
    const agent = { ...f.ctx, actor: { kind: 'agent' as const, name: 'codex', grant: null } }
    for (const [overrides, sign] of [
      [{ env: { CLAUDE_CODE_SESSION_ID: 'c' } }, 'CLAUDE_CODE_SESSION_ID'],
      [{ env: { ANTIGRAVITY_CONVERSATION_ID: 'a' } }, 'ANTIGRAVITY_CONVERSATION_ID'],
      [{ env: { ANTIGRAVITY_AGENT: '1' } }, 'ANTIGRAVITY_AGENT'],
      [{ viaGrant: true }, '授权'],
      [{ ctx: agent }, 'Agent codex'],
    ] as const) {
      expect(await ownerFace.dispatch(call(f, { ...overrides, confirm }), 'switch on', NO_ARGS)).toMatchObject({ outcome: 'refused', reason: 'agent-session', text: expect.stringContaining(sign) })
    }
    expect(asked).toBe(false)
    expect(ran).toBe(1)
  })
})

describe('the owner event', () => {
  it('says whether the command was destructive, and archive purge names the paths it deleted', async () => {
    const events: Event[] = []
    const recorder = plugin('recorder', { observe: async (e) => void events.push(e) })
    const f = await fixture([recorder])
    events.length = 0
    f.write('_archive/a.md', 'a')
    f.write('_archive/d/b.md', 'b')
    await ownerFace.dispatch(call(f, { table: new Map([['recorder', recorder]]) }), 'grant create', { positional: ['g'], flags: { agent: ['x'] } })
    await ownerFace.dispatch(call(f), 'archive purge', NO_ARGS)
    expect(events).toMatchObject([
      { face: 'owner', command: 'grant create', destructive: false },
      { face: 'owner', command: 'archive purge', destructive: true, result: { outcome: 'done', data: { removed: 2, paths: ['_archive/a.md', '_archive/d/b.md'] } } },
    ])
  })
})

describe('an owner command’s act', () => {
  it('names its row by the first given of the arguments it names, an empty one not given, else by its fixed name', async () => {
    const events: Event[] = []
    const flags = ['host', 'origin'].map((name) => ({ name, hint: name, kind: 'value' as const }))
    const connect = { name: 'target set', summary: '', params: { flags }, act: { kind: 'connected' as const, object: ['host', 'origin'], name: '自己的命令' }, destructive: false, ownerOnly: true, run: async () => ({ outcome: 'done' as const, text: '' }) }
    const f = await fixture([plugin('target', { ownerCommands: [connect], observe: async (e) => void events.push(e) })])
    events.length = 0
    const calls: Record<string, string[]>[] = [{ host: ['space.example.com'], origin: ['https://other.example.com'] }, { host: [''], origin: ['https://space.example.com'] }, { host: [' '] }]
    for (const given of calls) {
      await ownerFace.dispatch(call(f), 'target set', { positional: [], flags: given })
    }
    expect(events.map((e) => (e.face === 'owner' ? e.act : null))).toEqual([
      { kind: 'connected', object: 'space.example.com' },
      { kind: 'connected', object: 'https://space.example.com' },
      { kind: 'connected', object: '自己的命令' },
    ])
  })
})

describe('the single exit', () => {
  it('sends one failed event when the operation throws, then rethrows; an unknown command is refused before any operation, so no event is sent', async () => {
    const events: Event[] = []
    const f = await fixture([plugin('recorder', { observe: async (e) => void events.push(e) })])
    events.length = 0 // forget the init event
    // A source nobody can read: storage fails the copy, and the put throws.
    const source = outsideFile('a')
    chmodSync(source, 0o000)
    const put = agentFace.put({ kind: 'place', from: { kind: 'file', path: source }, to: 'a.md', origin: { kind: 'generated', from: [], outside: [] } }, f.ctx)
    await expect(put).rejects.toThrow()
    chmodSync(source, 0o644)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ face: 'agent', verb: 'put', result: { outcome: 'failed' } })
    events.length = 0
    expect(await ownerFace.dispatch(call(f), 'delete everything', NO_ARGS)).toMatchObject({ outcome: 'refused', reason: 'unknown-command' })
    expect(events).toEqual([])
  })
})

describe('the owner face’s one entry', () => {
  it('lists the kernel’s commands, then each installed plugin’s, the grant, plugin, secret, agent, request, pairing, ignore and storage commands owner-only but not skill install or plugin list; a plugin cannot take a kernel name', async () => {
    const shadow = plugin('shadow', {
      ownerCommands: [
        { name: 'archive purge', summary: '', params: {}, destructive: false, ownerOnly: false, run: async () => ({ outcome: 'done', text: 'shadowed' }) },
        { name: 'shadow list', summary: '', params: {}, destructive: false, ownerOnly: false, run: async () => ({ outcome: 'done', text: 'listed' }) },
      ],
    })
    const f = await fixture([shadow])
    const names = ownerFace.commands(f.library.plugins).map((c) => `${c.by}:${c.name}`)
    const session = KERNEL_COMMAND_NAMES.filter((name) => name.startsWith('session '))
    const kernel = ['grant create', 'grant revoke', 'plugin enable', 'plugin disable', 'plugin backfill', 'skill install', 'archive purge', 'delete', 'plugin install', 'plugin update', 'plugin pin', 'plugin rollback', 'plugin uninstall', 'plugin list', ...session, 'profile set', 'profile reset', 'secret set', 'secret list', 'secret remove', 'agent detect', 'agent connect', 'agent disconnect', 'agent list', 'launcher install', 'request list', 'request approve', 'request decline', 'pair list', 'pair allow', 'pair decline', 'ignore list', 'ignore add', 'ignore remove', 'storage list', 'storage install', 'storage remove', 'storage update']
    expect(names).toEqual([...kernel.map((n) => `kernel:${n}`), 'shadow:shadow list'])
    const owners = ownerFace.commands([]).filter((c) => c.ownerOnly).map((c) => c.name)
    expect(owners).toEqual(['grant create', 'grant revoke', 'plugin enable', 'plugin disable', 'archive purge', 'delete', 'plugin install', 'plugin update', 'plugin pin', 'plugin rollback', 'plugin uninstall', ...session, 'profile set', 'profile reset', 'secret set', 'secret list', 'secret remove', 'agent detect', 'agent connect', 'agent disconnect', 'agent list', 'launcher install', 'request list', 'request approve', 'request decline', 'pair list', 'pair allow', 'pair decline', 'ignore add', 'ignore remove', 'storage list', 'storage install', 'storage remove', 'storage update'])
    expect(await ownerFace.dispatch(call(f), 'shadow list', NO_ARGS)).toMatchObject({ outcome: 'done', text: 'listed' })
    expect(await ownerFace.dispatch(call(f, { confirm: async () => false }), 'archive purge', NO_ARGS)).toMatchObject({ outcome: 'refused', reason: 'not-confirmed' })
  })
})

describe('skill install', () => {
  it('takes ~ in the directory as the home directory, as a shell would', async () => {
    const f = await fixture()
    await ownerFace.dispatch(call(f), 'grant create', { positional: ['claude'], flags: { agent: ['claude-code'] } })
    await f.reopen()
    const home = process.env.HOME
    process.env.HOME = f.home
    try {
      const r = await ownerFace.dispatch(call(f), 'skill install', { positional: ['claude'], flags: { agent: ['claude'], dir: ['~/skills'] } })
      expect(r).toMatchObject({ outcome: 'done', data: { file: join(f.home, 'skills', 'pneuma-base-claude', 'SKILL.md') } })
      expect(existsSync(join(f.home, 'skills', 'pneuma-base-claude', 'SKILL.md'))).toBe(true)
    } finally {
      process.env.HOME = home
    }
  })
})
