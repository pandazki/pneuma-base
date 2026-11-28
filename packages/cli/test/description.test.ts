// C8, K6: the description promises only what the installed plugins provide.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

const packages = fileURLToPath(new URL('../..', import.meta.url))
const part = (path: string) => readFileSync(join(packages, path), 'utf8').trimEnd().replaceAll('{{授权的名字}}', '<授权名称>')
const LEDGER_SECTION = part('plugin-ledger/cognition/2-ledger-section.md')
const SAME_NAME_BARE = part('kernel/cognition/3-same-name-bare.txt')
const SAME_NAME_SOME = part('kernel/cognition/3-same-name-some.txt')
const SAME_NAME_EVERY = part('kernel/cognition/3-same-name-every.txt')

let sb: Sandbox
let root: string
beforeEach(() => {
  sb = sandbox()
  root = tempDir()
})

const description = (lib: string) => readFileSync(join(lib, 'PNEUMA-BASE.md'), 'utf8')

describe('the description', () => {
  it('of a bare library is the kernel parts and the bare configuration, and makes no ledger promise; says what happens to replaced content as the plugins change (K6): refused with no plugin that revises, some kept, or every one kept; plugin enable brings a plugin’s section and lists it, refuses an unknown plugin, and adding twice changes nothing; plugin disable takes both away, keeps the plugin’s directory, and refuses one not enabled', () => {
    const lib = join(root, 'lib')
    expect(sb.runWithTestPlugins(['init', lib, '--bare']).code).toBe(0)
    const bare = description(lib)
    const rules = part('kernel/cognition/3-kernel-rules.md').replace('{{同名时怎么办}}', SAME_NAME_BARE)
    expect(bare).toBe(`${[part('kernel/cognition/1-kernel-intro.md'), rules, part('kernel/cognition/4-config-bare.md')].join('\n\n')}\n`)
    for (const promise of ['回到', '可能已过期', '溯源', 'start', '来自', '依据']) expect(bare, promise).not.toContain(promise)
    expect(bare).not.toContain('{{')
    expect(bare).toContain('授权名称记录在技能文件中')

    const plugins = () => JSON.parse(readFileSync(join(lib, '.pneuma-base/config.json'), 'utf8')).plugins
    const unknown = sb.run(['plugin', 'enable', 'nope', '--library', lib, '--json'])
    expect(unknown.code).toBe(2)
    expect(unknown.json()).toMatchObject({ outcome: 'refused', reason: 'unknown-plugin' })
    expect(plugins()).toEqual([])

    const sentence = () => [SAME_NAME_BARE, SAME_NAME_SOME, SAME_NAME_EVERY].filter((s) => description(lib).includes(s))
    expect(sentence()).toEqual([SAME_NAME_BARE])
    // A plugin that revises without saying what it keeps keeps only some, as far as the description promises.
    expect(sb.runWithTestPlugins(['plugin', 'enable', 'thrower', '--library', lib]).code).toBe(3)
    expect(sentence()).toEqual([SAME_NAME_SOME])
    sb.runWithTestPlugins(['plugin', 'disable', 'thrower', '--library', lib])
    // The version plugin keeps only what agents declared versioned; the ledger keeps every replaced thing.
    expect(sb.run(['plugin', 'enable', 'version', '--library', lib]).code).toBe(0)
    expect(sentence()).toEqual([SAME_NAME_SOME])
    expect(sb.run(['plugin', 'enable', 'ledger', '--library', lib]).code).toBe(0)
    expect(sentence()).toEqual([SAME_NAME_EVERY])
    expect(description(lib)).toContain(LEDGER_SECTION)
    expect(description(lib)).toContain('- `ledger`：溯源')
    const both = description(lib)
    expect(sb.run(['plugin', 'enable', 'ledger', '--library', lib]).code).toBe(0)
    expect(plugins()).toEqual(['version', 'ledger'])
    expect(description(lib)).toBe(both)

    expect(sb.run(['plugin', 'disable', 'ledger', '--library', lib]).code).toBe(0)
    expect(() => readFileSync(join(lib, '.pneuma-base/ledger'))).toThrow(/EISDIR/)
    expect(sb.run(['plugin', 'disable', 'ledger', '--library', lib]).code).toBe(2)
    expect(sb.run(['plugin', 'disable', 'version', '--library', lib]).code).toBe(0)
    expect(description(lib)).toBe(bare)
  })

  it('with only the version plugin, an undeclared thing is refused as the description says, and the answer names the declaration that lets it through', () => {
    const lib = join(root, 'lib')
    sb.run(['init', lib, '--bare'])
    expect(sb.run(['plugin', 'enable', 'version', '--library', lib]).code).toBe(0)
    const agent = (args: string[], input: string) => sb.run(['--library', lib, '--as', 'claude-code', ...args, '--json'], { input })
    expect(agent(['put', '-', '--to', 'a.md', '--generated'], 'one').code).toBe(0)
    const refused = agent(['put', '-', '--to', 'a.md', '--generated'], 'two')
    expect(refused.code).toBe(2)
    expect(refused.json()).toMatchObject({ outcome: 'refused', reason: 'would-overwrite' })
    expect(JSON.stringify(refused.json())).toContain('say versioned a.md')
    expect(agent(['say', 'versioned', 'a.md'], '').code).toBe(0)
    expect(agent(['put', '-', '--to', 'a.md', '--generated'], 'two').code).toBe(0)
  })
})
