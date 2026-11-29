// The guide an agent reads to connect itself: `pneuma-base guide [<产品>]` prints what the local
// endpoint serves at `/guide` and `/guide/<产品>`. With an endpoint running for the library, the
// guide gives its addresses; without, only the command-line forms. Its usage errors are
// params.test.ts's.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { instant, recordEndpoint } from '@pneuma-base/kernel'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Run, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string

const origin = 'http://127.0.0.1:7638'
const pbHome = () => join(sb.home, '.pneuma-base')
const launcher = () => join(pbHome(), 'bin', 'pneuma-base')
const serve = (library = lib) => recordEndpoint(pbHome(), { url: origin, port: 7638, pid: process.pid, library, at: instant(Date.now()) })

const ok = (r: Run): Run => {
  expect(r.code, `${r.stdout}${r.stderr}`).toBe(0)
  return r
}

// One library for the file: the tests with no endpoint come first, then one is recorded for the rest.
beforeAll(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  ok(sb.run(['init', lib]))
})

describe('pneuma-base guide with no endpoint running', () => {
  it('gives the library, the command this machine runs and the command-line form of pairing only, for Codex what its sandbox needs; refuses a folder that is no library, and has no address to give', () => {
    const text = ok(sb.run(['guide', '--library', lib])).stdout
    expect(text).toMatch(/^# Pneuma Base：lib\n/)
    expect(text).toContain(lib)
    expect(text).toContain(`${launcher()} pair request <产品> "<原因>" --library ${lib}`)
    expect(text).toContain(`${launcher()} @<授权名称> start "<任务描述>"`)
    expect(text).toContain(join(lib, 'PNEUMA-BASE.md'))
    expect(text).toContain(`${launcher()} @<授权名称> mcp`)
    expect(text).toContain('pneuma-base guide claude-code')
    expect(text).not.toContain('http://')
    expect(existsSync(launcher())).toBe(true)

    const codex = ok(sb.run(['guide', 'codex', '--library', lib])).stdout
    expect(codex).toContain(`codex --add-dir ${lib}`)
    expect(codex).not.toContain('http://')

    const notLibrary = sb.run(['guide', '--library', tempDir()])
    expect(notLibrary.code).toBe(2)
    expect(notLibrary.stdout).toContain('not-a-library')
    const url = sb.run(['guide', '--url'])
    expect(url.code).toBe(2)
    expect(url.stdout).toContain('no-endpoint')
  })
})

describe('pneuma-base guide with an endpoint running', () => {
  beforeAll(async () => {
    await serve()
  })

  it('gives its pairing, guide and MCP addresses and needs no --library; for Claude Code its way of connecting here, its pairing filled in and what is known of it; --url prints the guide address, and with --json the sentence the owner says', () => {
    const text = ok(sb.run(['guide'])).stdout
    expect(text).toContain(`curl -s -X POST ${origin}/pair -H 'content-type: application/json' -d '{"product": "<产品>", "why": "<原因>"}'`)
    expect(text).toContain(`${origin}/pair/<id>`)
    expect(text).toContain(`${launcher()} pair request <产品> "<原因>" --library ${lib}`)
    expect(text).toContain(`${origin}/guide/claude-code`)
    expect(text).toContain(`${origin}/guide/codex`)
    expect(text).toContain(`${origin}/mcp/<授权名称>`)

    const claude = ok(sb.run(['guide', 'claude-code'])).stdout
    expect(claude).toMatch(/^# Pneuma Base：lib（适用于 Claude Code）\n/)
    expect(claude).toContain('~/.claude/skills/pneuma-base-claude-code/SKILL.md')
    expect(claude).toContain(`"product": "claude-code"`)
    expect(claude).toContain(`${launcher()} pair request claude-code "<原因>" --library ${lib}`)
    expect(claude).toContain(`${launcher()} @claude-code start "<任务描述>"`)
    expect(claude).toContain('WebFetch')
    expect(claude).toContain('CLAUDE_CODE_SESSION_ID')

    expect(ok(sb.run(['guide', '--url'])).stdout.trim()).toBe(`${origin}/guide`)
    expect(ok(sb.run(['guide', '--url', '--json'])).json()).toEqual({ url: `${origin}/guide`, port: 7638, library: lib, sentence: expect.stringContaining(`${origin}/guide`) })
  })
})
