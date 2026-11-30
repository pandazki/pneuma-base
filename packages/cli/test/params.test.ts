// How the command line reads its words. A plugin's owner command declares its arguments, and the
// command line reads the words by that declaration: a switch never takes the word after it, a list
// takes the words up to the next flag; a verb's own flags may come before the verb. A call that does
// not fit exits 1, naming what is wrong, with the usage line help shows too. What the kernel checks
// in a call is packages/kernel/test/params.test.ts's.
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { ARGV, writePlugin } from './fixtures/machine-plugins.js'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
let outside: string

beforeAll(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  outside = tempDir('pb-outside-')
  writePlugin(join(sb.home, '.pneuma-base', 'plugins', 'argv'), ARGV)
  expect(sb.run(['init', lib]).code).toBe(0)
  expect(sb.run(['plugin', 'enable', 'argv', '--library', lib]).code).toBe(0)
  expect(sb.run(['grant', 'create', 'agy', '--library', lib, '--agent', 'antigravity']).code).toBe(0)
})

const argv = (args: string[]) => sb.run(['--library', lib, 'argv', 'show', ...args, '--json'])
const given = (args: string[]) => {
  const r = argv(args)
  expect(r.code, r.stderr).toBe(0)
  return r.json().data
}

const USAGE = 'argv show <路径> [<更多>…] [--force] [--tags <标签>…] [--mode a|b]'

describe('the words of a call', () => {
  it('a switch before the path is a switch, a list runs to the next flag, the rest are positionals; a verb’s own flags may come before the verb', () => {
    expect(given(['--force', 'site/a'])).toEqual({ positional: ['site/a'], flags: { force: true }, values: { path: 'site/a', more: [], force: true, tags: [], mode: null } })
    expect(given(['site/a', '--tags', 'x', 'y', '--force', 'b', 'c']).values).toEqual({ path: 'site/a', more: ['b', 'c'], force: true, tags: ['x', 'y'], mode: null })
    expect(given(['--mode', 'b', 'site/a', '--tags=z']).values).toEqual({ path: 'site/a', more: [], force: false, tags: ['z'], mode: 'b' })

    const as = (args: string[], input?: string) => sb.run(['--library', lib, '--as', 'codex', '--session', 's1', ...args], input === undefined ? {} : { input })
    const put = as(['--to', 'notes/a.md', '--generated', 'put', '-'], 'hello\n')
    expect(put.code, put.stderr).toBe(0)
    const denied = as(['delete', 'notes/a.md', '--json'])
    expect(denied.code).toBe(2)
    expect(denied.json()).toMatchObject({ outcome: 'refused', reason: 'agent-session' })
    expect(as(['archive', 'notes/a.md']).code).toBe(0)
    const found = as(['--include-archived', 'find', 'a.md'])
    expect(found.code, found.stderr).toBe(0)
    expect(found.stdout).toContain('_archive/notes/a.md')
  })

  it('that does not fit exits 1 and names what is wrong, for a plugin’s command, the kernel’s and a verb’s; nothing is written; help lists the usage line', () => {
    writeFileSync(join(outside, 'x.md'), 'x')
    writeFileSync(join(outside, 'b.txt'), 'b')
    writeFileSync(join(lib, 'a.txt'), 'a')
    expect(sb.run(['--library', lib, 'put', '-', '--to', 'brief.md', '--imported'], { input: 'brief' }).code).toBe(0)
    const owner = (args: string[]) => sb.run(['--library', lib, ...args], { cwd: outside })
    const rows: { name: string; run: () => ReturnType<Sandbox['run']>; names: string[] }[] = [
      { name: 'a flag the plugin does not declare', run: () => argv(['site', '--colour', 'red']), names: ['--colour', USAGE] },
      { name: 'a required flag left out', run: () => owner(['grant', 'create', 'reader']), names: ['--agent', 'grant create <授权名称> --agent <授权对象> [--area <子文件夹>] [--read-only]'] },
      { name: 'put with neither origin', run: () => owner(['put', 'x.md', '--to', 'x.md']), names: ['--imported', '--generated'] },
      { name: 'put with both origins', run: () => owner(['put', 'x.md', '--to', 'x.md', '--imported', '--generated']), names: ['--imported', '--generated'] },
      { name: 'a move, which changes no content, with a note', run: () => owner(['put', 'brief.md', '--to', 'moved/brief.md', '--note', '挪个地方']), names: ['--note'] },
      { name: 'via without --by owner', run: () => owner(['put', 'x.md', '--to', 'x.md', '--imported', '--via', 'paste']), names: ['--via'] },
      { name: 'via of no known way', run: () => owner(['put', 'x.md', '--to', 'x.md', '--imported', '--by', 'owner', '--via', 'fax']), names: ['--via'] },
      { name: 'observed with --generated', run: () => owner(['put', 'a.txt', '--generated', '--observed']), names: [] },
      { name: 'observed without --by owner', run: () => owner(['put', 'a.txt', '--imported', '--observed']), names: [] },
      { name: 'observed from outside the library', run: () => owner(['put', join(outside, 'b.txt'), '--to', 'b.txt', '--imported', '--by', 'owner', '--observed']), names: [] },
      { name: 'a second path to inspect without --content', run: () => owner(['inspect', 'brief.md', 'b.md']), names: [] },
      { name: 'a guide for a name no product has', run: () => owner(['guide', 'My Agent']), names: ['My Agent'] },
      { name: 'a guide with no library and no endpoint', run: () => sb.run(['guide']), names: ['--library'] },
      { name: 'a pairing for a name no product has', run: () => owner(['pair', 'request', 'My Agent', '要放论文']), names: [] },
      { name: 'a pairing with an empty reason', run: () => owner(['pair', 'request', 'codex', '   ']), names: [] },
      { name: 'a pairing with a reason too long', run: () => owner(['pair', 'request', 'codex', '长'.repeat(201)]), names: [] },
      { name: 'a skill with nowhere to write it', run: () => sb.run(['skill', 'install', 'agy']), names: [] },
      ...['rm', 'remove'].map((verb) => ({ name: `the agent face has no ${verb}`, run: () => sb.run(['--library', lib, '--as', 'claude-code', verb, 'brief.md']), names: [verb] })),
    ]
    for (const row of rows) {
      const r = row.run()
      expect(r.code, `${row.name}\n${r.stdout}${r.stderr}`).toBe(1)
      for (const name of row.names) expect(r.stderr, row.name).toContain(name)
    }
    for (const path of ['x.md', 'moved/brief.md', 'b.txt']) expect(existsSync(join(lib, path)), path).toBe(false)
    expect(sb.run(['--help', '--library', lib]).stdout).toContain(`  ${USAGE}\n`)
  })
})
