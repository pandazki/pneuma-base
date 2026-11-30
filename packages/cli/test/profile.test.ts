// How this machine's pages show the owner: a name and a picture, kept under $PNEUMA_BASE_HOME/owner/,
// set and reset only by the owner; the settings page shows them.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ownerProfile } from '@pneuma-base/kernel'
import { beforeAll, describe, expect, it } from 'vitest'
import { factsOf, sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
let picture: string

beforeAll(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  picture = join(tempDir('pb-outside-'), 'me.png')
  writeFileSync(picture, Buffer.from('89504e470d0a1a0a', 'hex'))
  expect(sb.run(['init', lib]).code).toBe(0)
})

const home = () => join(sb.home, '.pneuma-base')

describe('the owner’s name and picture', () => {
  it('are set by the owner, shown on the settings page, kept on this machine, and reset to 我 and the line avatar', async () => {
    const set = sb.run(['--library', lib, 'profile', 'set', '--name', '熊猫', '--avatar', picture])
    expect(set.code, set.stderr).toBe(0)
    expect(await ownerProfile(home())).toMatchObject({ name: '熊猫', avatar: { type: 'image/png' } })
    expect(sb.run(['--library', lib, 'show', 'settings']).stdout).toContain('熊猫')

    expect(sb.run(['--library', lib, 'profile', 'reset', '--avatar']).code).toBe(0)
    expect(await ownerProfile(home())).toEqual({ name: '熊猫', avatar: null })
    expect(sb.run(['--library', lib, 'profile', 'reset']).code).toBe(0)
    expect(await ownerProfile(home())).toEqual({ name: null, avatar: null })
  })

  it('leave nothing in the library they were set from: no record, no row on the activity page', () => {
    expect(sb.run(['--library', lib, 'profile', 'set', '--name', '熊猫', '--avatar', picture]).code).toBe(0)
    expect(sb.run(['--library', lib, 'profile', 'reset']).code).toBe(0)
    expect(factsOf(lib).filter((f) => f.kind === 'owner.op').map((f) => f.command)).toEqual(['init'])
    const files = readdirSync(lib, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    const holding = files.filter((e) => ['熊猫', picture].some((s) => readFileSync(join(e.parentPath, e.name)).includes(s)))
    expect(holding.map((e) => e.name)).toEqual([])
    expect(sb.run(['--library', lib, 'show', 'ledger.activity']).stdout).not.toContain('profile')
  })

  it('takes no picture a page cannot draw safely, no name too long, and nothing from an agent', async () => {
    const svg = join(tempDir('pb-outside-'), 'me.svg')
    writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg"/>')
    expect(sb.run(['--library', lib, 'profile', 'set', '--avatar', svg]).code).not.toBe(0)
    expect(sb.run(['--library', lib, 'profile', 'set', '--name', '长'.repeat(41)]).code).not.toBe(0)
    expect(sb.run(['--library', lib, '--as', 'codex', '--session', 's1', 'profile', 'set', '--name', 'x']).code).not.toBe(0)
    expect(await ownerProfile(home())).toEqual({ name: null, avatar: null })
  })
})
