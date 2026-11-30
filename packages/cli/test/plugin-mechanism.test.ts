// K8: a plugin that throws in every hook, or one this command line does not know, fails no verb;
// results list its problem; exit 3.
// K5: every operation of either face sends exactly one event to every enabled plugin.
// K7: destructive and owner-only commands are refused in an agent session, a destructive one also
// without confirmation; one of each class, the kernel's and a plugin's.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ownerFace } from '@pneuma-base/kernel'
import { beforeEach, describe, expect, it } from 'vitest'
import { builtinPlugins } from '../dist/plugins.js'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
let outside: string
beforeEach(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  outside = tempDir('pb-outside-')
  expect(sb.runWithTestPlugins(['init', lib, '--bare']).code).toBe(0)
})

const agent = (args: string[], input?: string) =>
  sb.runWithTestPlugins(['--library', lib, '--as', 'claude-code', ...args, '--json'], { cwd: outside, ...(input === undefined ? {} : { input }) })

describe('a plugin that fails (K8)', () => {
  const thrown = (problems: { plugin: string; message: string }[]) => problems.filter((p) => p.plugin === 'thrower').map((p) => p.message)

  it('that throws in every hook fails no verb: each answers, names the hook that threw among its problems, exits 3, and says so in the readable output too', () => {
    expect(sb.runWithTestPlugins(['plugin', 'enable', 'thrower', '--library', lib]).code).toBe(3)
    const put = agent(['put', '-', '--to', 'a.md', '--generated'], 'a')
    expect(put.code).toBe(3)
    expect(put.json()).toMatchObject({ outcome: 'accepted', path: 'a.md', copied: true })
    expect(thrown(put.json().problems)).toEqual(['thrower failed in onPut', 'thrower failed in observe'])
    expect(readFileSync(join(lib, 'a.md'), 'utf8')).toBe('a')
    const cases: [string[], string[]][] = [
      [['find', 'a'], ['thrower failed in onFind', 'thrower failed in observe']],
      [['inspect', 'a.md'], ['thrower failed in onInspect', 'thrower failed in observe']],
      [['check'], ['thrower failed in onCheck', 'thrower failed in observe']],
      [['say', 'boom', 'x'], ['thrower failed in onSay', 'thrower failed in observe']],
      [['say', 'note', 'x'], ['thrower failed in observe']],
      [['archive', 'a.md'], ['thrower failed in onArchive', 'thrower failed in observe']],
      [['unarchive', 'a.md'], ['thrower failed in onArchive', 'thrower failed in observe']],
      [['start', 'a'], []],
    ]
    const answers = new Map<string, any>()
    for (const [args, expected] of cases) {
      const r = agent(args)
      expect(r.code, args.join(' ')).toBe(3)
      if (args[0] !== 'start') expect(thrown(r.json().problems), args.join(' ')).toEqual(expected)
      answers.set(args.join(' '), r.json())
    }
    // Hits come only from plugins' indexes (ARCHITECTURE.md「找、看、说、查、归档」); this library's one plugin threw, so there are none.
    expect(answers.get('find a').hits).toEqual([])
    expect(answers.get('start a').find.hits).toEqual([])
    expect(answers.get('say boom x')).toMatchObject({ outcome: 'not-heard', reason: 'plugin-failed' })
    const text = sb.runWithTestPlugins(['--library', lib, 'check'], { cwd: outside })
    expect(text.code).toBe(3)
    expect(text.stdout).toContain('thrower failed in onCheck')
  })

  it('enabled in the library but unknown to this command line is reported as a problem in every answer; the verbs still work and its directory stays', () => {
    sb.runWithTestPlugins(['plugin', 'enable', 'recorder', '--library', lib])
    const r = sb.run(['--library', lib, 'find', '--json'], { cwd: outside })
    expect(r.code).toBe(3)
    expect(r.json().problems).toEqual([{ plugin: 'recorder', message: 'installed in this library but not known to this pneuma-base' }])
    expect(readFileSync(join(lib, 'PNEUMA-BASE.md'), 'utf8')).not.toContain('未启用任何插件')
    expect(sb.run(['plugin', 'disable', 'recorder', '--library', lib]).code).toBe(0)
    expect(existsSync(join(lib, '.pneuma-base/recorder'))).toBe(true)
  })
})

describe('events (K5)', () => {
  it('each operation of either face reaches the enabled plugins exactly once', () => {
    const run = (args: string[], opts?: { input?: string; env?: Record<string, string> }) =>
      sb.runWithTestPlugins(['--library', lib, ...args], { cwd: outside, ...opts })
    run(['plugin', 'enable', 'recorder'])
    run(['put', '-', '--to', 'a.md', '--generated'], { input: 'a' })
    run(['put', '-', '--to', 'a.md', '--generated'], { input: 'b' }) // refused
    run(['find', 'a'])
    run(['inspect', 'a.md'])
    run(['say', 'note', 'x'])
    run(['check'])
    run(['archive', 'a.md'])
    run(['unarchive', 'a.md'])
    run(['start', 'a']) // say, check, find
    run(['grant', 'create', 'g', '--agent', 'x'])
    run(['archive', 'purge'], { env: { CLAUDE_CODE_SESSION_ID: 's' } }) // refused
    expect(run(['put', '-', '--to', 'b.md'], { input: 'b' }).code).toBe(1) // usage error: no operation
    run(['plugin', 'disable', 'recorder'])
    run(['find', 'a']) // the recorder is disabled

    const events = readFileSync(join(lib, '.pneuma-base/recorder/events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(events.map((e) => `${e.face}:${e.what}:${e.outcome}`)).toEqual([
      'owner:plugin enable:done',
      'agent:put:accepted',
      'agent:put:refused',
      'agent:find:undefined',
      'agent:inspect:undefined',
      'agent:say:not-heard',
      'agent:check:undefined',
      'agent:archive:accepted',
      'agent:archive:accepted',
      'agent:say:not-heard',
      'agent:check:undefined',
      'agent:find:undefined',
      'owner:grant create:done',
      'owner:archive purge:refused',
    ])
  })
})

describe('the gate (K7)', () => {
  it('refuses a destructive command, the kernel’s or a plugin’s, in an agent session whichever variable shows it, through a grant, and without an in-person confirmation; and an owner-only command in an agent session and through a grant', () => {
    agent(['put', '-', '--to', 'old.md', '--generated'], 'old')
    agent(['archive', 'old.md'])
    sb.runWithTestPlugins(['grant', 'create', 'claude', '--library', lib, '--agent', 'claude-code'])
    sb.runWithTestPlugins(['plugin', 'enable', 'recorder', '--library', lib])
    const events = join(lib, '.pneuma-base/recorder/events.jsonl')
    writeFileSync(events, 'kept\n')
    const home = join(sb.home, '.pneuma-base')

    const rows: [string, string[], Record<string, string>, string][] = [
      ['archive purge in PNEUMA_BASE_SESSION', ['archive', 'purge', '--library', lib], { PNEUMA_BASE_SESSION: 'session-1' }, 'agent-session'],
      ['archive purge in CLAUDE_CODE_SESSION_ID', ['archive', 'purge', '--library', lib], { CLAUDE_CODE_SESSION_ID: 'session-1' }, 'agent-session'],
      ['archive purge in CODEX_THREAD_ID', ['archive', 'purge', '--library', lib], { CODEX_THREAD_ID: 'session-1' }, 'agent-session'],
      ['archive purge through a grant', ['@claude', 'archive', 'purge'], {}, 'agent-session'],
      ['archive purge unconfirmed', ['archive', 'purge', '--library', lib], {}, 'not-confirmed'],
      ['recorder clear in CODEX_THREAD_ID', ['recorder', 'clear', '--library', lib], { CODEX_THREAD_ID: 't' }, 'agent-session'],
      ['recorder clear unconfirmed', ['recorder', 'clear', '--library', lib], {}, 'not-confirmed'],
      ['grant create in CLAUDE_CODE_SESSION_ID', ['grant', 'create', 'sneaky', '--agent', 'x', '--library', lib], { CLAUDE_CODE_SESSION_ID: 'c' }, 'agent-session'],
      ['grant create through a grant', ['@claude', 'grant', 'create', 'sneaky', '--agent', 'x'], {}, 'agent-session'],
    ]
    for (const [row, args, env, reason] of rows) {
      const r = sb.runWithTestPlugins([...args, '--json'], { env, input: 'yes\n' })
      expect(r.code, row).toBe(2)
      expect(r.json(), row).toMatchObject({ outcome: 'refused', reason })
    }
    expect(existsSync(join(lib, '_archive/old.md'))).toBe(true)
    expect(readFileSync(events, 'utf8').startsWith('kept\n')).toBe(true)
    expect(existsSync(join(home, 'grants', 'sneaky.json'))).toBe(false)
  })

  it('holds back from agents every built-in plugin command that loses data, reaches outside the library or decides for the owner, and only those', () => {
    const commands = ownerFace.commands([...builtinPlugins.values()]).filter((c) => c.by !== 'kernel')
    const gated = (c: (typeof commands)[number]) => c.destructive || c.ownerOnly
    expect(commands.filter(gated).map((c) => c.name)).toEqual([
      'ledger copies restore', 'ledger copies drop', 'ledger register', 'ledger dismiss', 'ledger export', 'version prune', 'sync target set',
      'deploy publish', 'deploy unpublish', 'deploy target set', 'deploy target remove', 'search embedding set', 'search embedding clear',
      'pneuma-skills source set', 'pneuma-skills source dismiss',
    ])
    expect(commands.filter((c) => !gated(c)).map((c) => c.name)).toEqual([
      'ledger copies list', 'ledger stats', 'version list', 'version export', 'version restore', 'sync now', 'sync status', 'deploy sync', 'deploy list', 'deploy target list', 'search rebuild', 'search status', 'link check',
    ])
  })
})
