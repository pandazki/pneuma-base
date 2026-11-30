// Connecting an agent product in one command, and undoing it in one. Every run has a temporary HOME
// with configuration files the test makes itself, and a PATH of its own.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { instant, recordEndpoint } from '@pneuma-base/kernel'
import { describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Run, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
let bin: string
let work: string

/** A machine of its own, with a HOME the test writes, and a library on it. */
function fresh(): void {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  bin = tempDir('pb-bin-')
  work = tempDir('pb-work-')
  expect(sb.run(['init', lib]).code).toBe(0)
}

const run = (args: string[], env: Record<string, string> = {}, input?: string): Run => sb.run(args, { env: { PATH: bin, ...env }, cwd: work, ...(input === undefined ? {} : { input }) })
const ok = (r: Run): Run => {
  expect(r.code, `${r.stdout}${r.stderr}`).toBe(0)
  return r
}

function put(path: string, content: string): void {
  const file = join(sb.home, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

/** Every file under `root` but the ones in `skip`, by relative path, as bytes; every folder too. */
function tree(root: string, skip: string[] = ['.pneuma-base']): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      const rel = relative(root, path)
      if (skip.includes(rel)) continue
      if (statSync(path).isDirectory()) {
        out[`${rel}/`] = ''
        walk(path)
      } else out[rel] = readFileSync(path).toString('base64')
    }
  }
  walk(root)
  return out
}

const grants = () => (JSON.parse(readFileSync(join(lib, '.pneuma-base', 'config.json'), 'utf8')) as { grants: { name: string; agent: string }[] }).grants
const pbHome = () => join(sb.home, '.pneuma-base')
const launcher = () => join(pbHome(), 'bin', 'pneuma-base')

type Case = { product: string; via?: 'mcp'; setup: Record<string, string>; skill?: string; file?: string; format?: 'json' | 'toml' }

/** One case per kind of configuration a product needs: a skill, MCP in JSON, MCP in TOML, and Claude Desktop's JSON. */
const CASES: Case[] = [
  { product: 'claude-code', setup: { '.claude/skills/mine/SKILL.md': '---\nname: mine\n---\n' }, skill: '.claude/skills/pneuma-base-claude-code/SKILL.md' },
  {
    product: 'claude-code',
    via: 'mcp',
    setup: { '.claude.json': '{"numStartups": 3,\n\t"mcpServers" : { "other": {"command":"x"} },\n  "big": 12345678901234567890, "1": "a", "z": [1, 2.50, 1e3]}', '.claude/settings.json': '{}' },
    file: '.claude.json',
    format: 'json',
  },
  {
    product: 'codex',
    via: 'mcp',
    setup: { '.codex/config.toml': '# mine\nmodel = "o3"   # the model\n\n[mcp_servers.other]\ncommand = "x"\nargs = [ "a" ]' },
    file: '.codex/config.toml',
    format: 'toml',
  },
  { product: 'claude-desktop', setup: { 'Library/Application Support/Claude/claude_desktop_config.json': '{\n    "globalShortcut": "",\n    "preferences": {"menuBarEnabled": false}\n}' }, file: 'Library/Application Support/Claude/claude_desktop_config.json', format: 'json' },
]

type Entry = { type?: string; command: string; args: string[]; env?: Record<string, string> }

/** The command an MCP entry runs, as each format writes it. */
function entryOf(c: Case): Entry | string {
  const text = readFileSync(join(sb.home, c.file as string), 'utf8')
  if (c.format === 'toml') return text
  return (JSON.parse(text) as { mcpServers: Record<string, Entry> }).mcpServers[`pneuma-base-${c.product}`] as Entry
}

const origin = 'http://127.0.0.1:7638'
const serve = () => recordEndpoint(pbHome(), { url: origin, port: 7638, pid: process.pid, library: lib, at: instant(Date.now()) })

describe('agent connect, list and disconnect', () => {
  it('for each kind of configuration a product needs (a skill, MCP in JSON, MCP in TOML, Claude Desktop’s JSON, an endpoint’s address, none for a product the table does not know) connect, list and disconnect leave HOME exactly as it was; connecting again changes nothing, disconnecting again is quiet', async () => {
    for (const c of CASES) {
      const row = `${c.product}${c.via ? ' --via mcp' : ''}`
      fresh()
      for (const [path, content] of Object.entries(c.setup)) put(path, content)
      const before = tree(sb.home)

      const connected = ok(run(['agent', 'connect', c.product, '--library', lib, ...(c.via ? ['--via', c.via] : [])]))
      expect(grants(), row).toEqual([expect.objectContaining({ name: c.product, agent: c.product })])
      if (c.skill) {
        const skill = readFileSync(join(sb.home, c.skill), 'utf8')
        expect(skill, row).toContain(`${launcher()} @${c.product} start`)
        expect(skill, row).toContain(lib)
        expect(connected.stdout, row).toContain(`~/${c.skill}`)
      } else {
        const entry = entryOf(c)
        if (typeof entry === 'string') expect(entry, row).toContain(`[mcp_servers.pneuma-base-${c.product}]\ncommand = ${JSON.stringify(launcher())}\nargs = ["@${c.product}", "mcp"]\n`)
        else expect(entry, row).toEqual({ ...(c.product === 'claude-desktop' ? {} : { type: 'stdio' }), command: launcher(), args: [`@${c.product}`, 'mcp'] })
        expect(connected.stdout, row).toContain(`~/${c.file}`)
        // A product that loads skills, connected by MCP, gets the MCP server and no skill.
        for (const skills of ['.claude/skills', '.agents/skills']) expect(existsSync(join(sb.home, skills, `pneuma-base-${c.product}`)), row).toBe(false)
      }

      const listed = ok(run(['agent', 'list', '--library', lib, '--json'])).json()
      expect(listed.data.connections, row).toEqual([expect.objectContaining({ grant: c.product, product: c.product, way: c.skill ? 'skill' : 'mcp', inPlace: true })])
      ok(run(['agent', 'list', '--library', lib]))

      // Connecting again changes nothing.
      const home = tree(sb.home, [])
      const config = readFileSync(join(lib, '.pneuma-base', 'config.json'), 'utf8')
      ok(run(['agent', 'connect', c.product, '--library', lib, ...(c.via ? ['--via', c.via] : [])]))
      expect(tree(sb.home, []), row).toEqual(home)
      expect(readFileSync(join(lib, '.pneuma-base', 'config.json'), 'utf8'), row).toBe(config)

      ok(run(['agent', 'disconnect', c.product]))
      expect(tree(sb.home), row).toEqual(before)
      expect(grants(), row).toEqual([])
      expect(ok(run(['agent', 'list', '--library', lib, '--json'])).json().data.connections, row).toEqual([])
      expect(ok(run(['agent', 'disconnect', c.product, '--json'])).json().data, row).toEqual({ removed: false })
    }

    // The endpoint's MCP address.
    fresh()
    put('.claude.json', '{"numStartups": 3}\n')
    put('.claude/settings.json', '{}')
    await serve()
    const before = tree(sb.home)
    const connected = ok(run(['agent', 'connect', 'claude-code', '--library', lib, '--via', 'mcp-http']))
    expect(connected.stdout, 'mcp-http').toContain(`${origin}/mcp/claude-code`)
    const text = readFileSync(join(sb.home, '.claude.json'), 'utf8')
    expect((JSON.parse(text) as { mcpServers: Record<string, unknown> }).mcpServers['pneuma-base-claude-code'], 'mcp-http').toEqual({ type: 'http', url: `${origin}/mcp/claude-code` })
    expect(ok(run(['agent', 'list', '--library', lib, '--json'])).json().data.connections, 'mcp-http').toEqual([expect.objectContaining({ grant: 'claude-code', way: 'mcp-http', inPlace: true })])
    ok(run(['agent', 'disconnect', 'claude-code']))
    expect(tree(sb.home), 'mcp-http').toEqual(before)
    expect(grants(), 'mcp-http').toEqual([])

    // A product the table does not know, by MCP alone: a grant under its name, nothing written, and the ways to reach the library.
    fresh()
    const alone = ok(run(['agent', 'connect', 'antigravity', '--library', lib]))
    expect(alone.stdout, 'unknown, no endpoint').toContain(`${launcher()} @antigravity mcp`)
    expect(alone.stdout, 'unknown, no endpoint').not.toContain('/mcp/antigravity')
    ok(run(['agent', 'disconnect', 'antigravity']))
    await serve()
    const untouched = tree(sb.home)
    const r = ok(run(['agent', 'connect', 'my-agent', '--library', lib]))
    expect(grants(), 'unknown').toEqual([expect.objectContaining({ name: 'my-agent', agent: 'my-agent' })])
    expect(r.stdout, 'unknown').toContain(`${launcher()} @my-agent`)
    expect(r.stdout, 'unknown').toContain(`${origin}/mcp/my-agent`)
    expect(r.stdout, 'unknown').toContain(`${launcher()} @my-agent mcp`)
    expect(tree(sb.home), 'unknown').toEqual(untouched)
    expect(ok(run(['agent', 'list', '--library', lib, '--json'])).json().data.connections, 'unknown').toEqual([expect.objectContaining({ grant: 'my-agent', product: 'my-agent', way: 'mcp-http', inPlace: true })])
    ok(run(['agent', 'connect', 'my-agent', '--library', lib]))
    ok(run(['agent', 'disconnect', 'my-agent']))
    expect(grants(), 'unknown').toEqual([])
    expect(ok(run(['agent', 'list', '--library', lib, '--json'])).json().data.connections, 'unknown').toEqual([])
  })

  it('refuses, writing nothing and issuing no grant: a configuration it cannot read, printing what to paste; an entry the owner changed, which disconnect does not take out; a grant name that clashes, until another name is given; Claude Desktop by address; an address with no endpoint running', () => {
    fresh()
    const unreadable = '{\n  // mine\n  "mcpServers": {}\n}\n'
    put('.cursor/mcp.json', unreadable)
    const r = run(['agent', 'connect', 'cursor', '--library', lib, '--via', 'mcp'])
    expect(r.code, r.stdout).toBe(2)
    expect(r.stdout).toContain('"pneuma-base-cursor"')
    expect(r.stdout).toContain(`grant create cursor --agent cursor --library ${lib}`)
    expect(readFileSync(join(sb.home, '.cursor/mcp.json'), 'utf8')).toBe(unreadable)
    expect(grants()).toEqual([])
    expect(existsSync(join(pbHome(), 'connections', 'cursor'))).toBe(false)

    // Entries the owner changed: JSON, TOML and a skill.
    fresh()
    put('Library/Application Support/Claude/claude_desktop_config.json', '{}\n')
    put('.codex/config.toml', 'model = "o3"\n')
    put('.cursor/x', '')
    ok(run(['agent', 'connect', 'claude-desktop', '--library', lib]))
    ok(run(['agent', 'connect', 'codex', '--library', lib, '--via', 'mcp']))
    ok(run(['agent', 'connect', 'cursor', '--library', lib]))
    const edit = (path: string, from: string, to: string) => {
      const file = join(sb.home, path)
      writeFileSync(file, readFileSync(file, 'utf8').replace(from, to))
      return readFileSync(file, 'utf8')
    }
    const desktop = edit('Library/Application Support/Claude/claude_desktop_config.json', '"@claude-desktop"', '"@claude-desktop", "--verbose"')
    const codex = edit('.codex/config.toml', '"@codex"', '"@other"')
    const skill = edit('.cursor/skills/pneuma-base-cursor/SKILL.md', 'Pneuma Base', 'My Base')
    const listed = ok(run(['agent', 'list', '--library', lib, '--json'])).json().data.connections as { grant: string; inPlace: boolean }[]
    expect(listed.map((c) => [c.grant, c.inPlace])).toEqual([['claude-desktop', false], ['codex', false], ['cursor', false]])
    for (const [grant, path, text] of [['claude-desktop', 'Library/Application Support/Claude/claude_desktop_config.json', desktop], ['codex', '.codex/config.toml', codex], ['cursor', '.cursor/skills/pneuma-base-cursor/SKILL.md', skill]] as const) {
      expect(ok(run(['agent', 'disconnect', grant, '--json'])).json().data, grant).toEqual({ removed: false, state: 'changed' })
      expect(readFileSync(join(sb.home, path), 'utf8'), grant).toBe(text)
    }
    expect(grants()).toEqual([])

    // A grant of the same name for the same product is reused; one that clashes is refused; another name is taken.
    fresh()
    put('.cursor/x', '')
    ok(run(['--library', lib, 'grant', 'create', 'cursor', '--agent', 'cursor']))
    ok(run(['agent', 'connect', 'cursor', '--library', lib]))
    ok(run(['agent', 'disconnect', 'cursor', '--keep-grant']))
    expect(grants().map((g) => g.name)).toEqual(['cursor'])
    ok(run(['--library', lib, 'grant', 'revoke', 'cursor']))
    ok(run(['--library', lib, 'grant', 'create', 'cursor', '--agent', 'someone-else']))
    const beforeClash = tree(sb.home)
    const clash = run(['agent', 'connect', 'cursor', '--library', lib])
    expect(clash.code, clash.stdout).toBe(2)
    expect(clash.stdout).toContain('--name')
    expect(tree(sb.home)).toEqual(beforeClash)
    const other = join(tempDir(), 'other')
    ok(run(['init', other]))
    ok(run(['--library', other, 'grant', 'create', 'cursor-2', '--agent', 'cursor']))
    expect(run(['agent', 'connect', 'cursor', '--library', lib, '--name', 'cursor-2']).code).toBe(2)
    ok(run(['agent', 'connect', 'cursor', '--library', lib, '--name', 'cursor-3']))
    expect(existsSync(join(sb.home, '.cursor/skills/pneuma-base-cursor-3/SKILL.md'))).toBe(true)

    // By address: Claude Desktop's configuration takes none, and with no endpoint running there is none to give.
    fresh()
    put('Library/Application Support/Claude/claude_desktop_config.json', '{}\n')
    put('.claude.json', '{}\n')
    put('.claude/settings.json', '{}')
    const before = tree(sb.home)
    const desktopByAddress = run(['agent', 'connect', 'claude-desktop', '--library', lib, '--via', 'mcp-http'])
    expect(desktopByAddress.code, desktopByAddress.stdout).toBe(2)
    expect(desktopByAddress.stdout).toContain('no-such-way')
    const none = run(['agent', 'connect', 'claude-code', '--library', lib, '--via', 'mcp-http'])
    expect(none.code, none.stdout).toBe(2)
    expect(none.stdout).toContain('no-endpoint')
    expect(tree(sb.home)).toEqual(before)
    expect(grants()).toEqual([])
  })
})

describe('the agents page and agent detect', () => {
  type Item = { cell: { text: string; actor?: { name: string; grant?: string }; tag?: { text: string; tone?: string } }; note: string | null; actions: { label: string; tone: string; confirm: string | null; call: { command: string } }[] }
  type Page = { blocks: { kind: string; title: string; about?: string; normal?: true; actions: { label: string; call: { command: string } }[]; blocks: { kind: string; items?: Item[]; text?: string; title?: string }[] }[]; problems: unknown[] }
  const page = () => {
    const shown = ok(run(['--library', lib, 'show', 'agents', '--json'])).json() as Page
    expect(shown.problems).toEqual([])
    return shown
  }
  const sections = () => Object.fromEntries(page().blocks.map((b) => [b.title, b.blocks]))
  const section = (title: string) => page().blocks.find((b) => b.title === title)

  it('find the products on this machine by a program on PATH or a folder under HOME; the page has a row per connected agent and per grant no product connected with: its mark and name, how it is connected, what the grant reaches, when it was last here, and what can be done with it; and the products found here to connect', () => {
    fresh()
    writeFileSync(join(bin, 'codex'), '#!/bin/sh\n')
    chmodSync(join(bin, 'codex'), 0o755)
    put('.claude/x', '')
    put('.cursor/x', '')
    const found = ok(run(['agent', 'detect', '--json'])).json().data.products as { name: string; found: boolean; signs: string[]; ways: { way: string }[] }[]
    const byName = Object.fromEntries(found.map((p) => [p.name, p]))
    expect(byName['claude-code']).toMatchObject({ found: true, signs: [expect.stringContaining('~/.claude')], ways: [{ way: 'skill' }, { way: 'mcp' }, { way: 'mcp-http' }] })
    expect(byName.codex).toMatchObject({ found: true, signs: [expect.stringContaining('codex')] })
    expect(byName['claude-desktop']).toMatchObject({ found: false, ways: [{ way: 'mcp' }] })
    expect(byName.cursor).toMatchObject({ found: true })
    expect(Object.keys(byName)).not.toContain('antigravity')
    expect(ok(run(['agent', 'detect', '--library', lib])).stdout).toContain(`agent connect cursor --library ${lib}`)

    // The page, on a machine where Claude Code and Cursor are found and Codex is not.
    fresh()
    put('.claude/x', '')
    put('.cursor/x', '')
    // None connected yet: one quiet line, and the section's head creates a grant by hand.
    expect(section('已连接的 Agent')).toMatchObject({ blocks: [{ kind: 'text', tone: 'neutral' }], actions: [{ call: { command: 'grant create' } }] })
    expect(section('已连接的 Agent')?.about).toContain(`codex --add-dir ${lib}`)
    ok(run(['agent', 'connect', 'claude-code', '--library', lib, '--area', 'notes', '--read-only']))
    let shown = sections()
    // What the grant reaches: the area in the note, read-only as the one mark.
    expect(shown['已连接的 Agent']).toMatchObject([{ kind: 'list', items: [{ cell: { text: 'Claude Code', actor: { name: 'claude-code', grant: 'claude-code' }, tag: { text: expect.any(String) } }, note: expect.stringContaining('notes/'), actions: [{ call: { command: 'agent disconnect' } }] }] }])
    expect(shown['已连接的 Agent']?.[0]?.items?.[0]?.note).toContain('~/.claude/skills/pneuma-base-claude-code/SKILL.md')
    expect(section('已连接的 Agent')?.normal).toBeUndefined()
    expect(shown['可连接']).toMatchObject([{ kind: 'list', items: [{ cell: { text: 'Cursor', actor: { name: 'cursor' } }, actions: [{ call: { command: 'agent connect' } }] }] }])
    // What was looked for and not found is there on demand.
    expect(section('可连接')?.about).toContain('未检测到：Codex')
    expect(Object.keys(shown)).toEqual(['已连接的 Agent', '可连接', 'Agent 权限'])

    ok(run(['@claude-code', 'start', '整理笔记'], { PNEUMA_BASE_SESSION: 'one' }))
    shown = sections()
    expect(shown['已连接的 Agent']?.[0]?.items?.[0]?.note).toMatch(/\d{4}-\d\d-\d\d \d\d:\d\dZ/)
    rmSync(join(sb.home, '.claude/skills/pneuma-base-claude-code/SKILL.md'))
    expect(sections()['已连接的 Agent']?.[0]?.items?.[0]?.cell.tag).toMatchObject({ tone: 'warn' })

    // A grant no product connected with is an agent row too: the grant when named otherwise, the area, read-only as a mark; skills and revoking in its 「···」.
    ok(run(['grant', 'create', 'grok', '--agent', 'grok-bot', '--library', lib]))
    ok(run(['grant', 'create', 'helper', '--agent', 'helper', '--area', 'notes', '--read-only', '--library', lib]))
    const items = (sections()['已连接的 Agent']?.[0]?.items ?? []).filter((i) => i.cell.actor?.name !== 'claude-code')
    expect(items.map((i) => [i.cell.text, i.cell.actor, i.cell.tag === undefined])).toEqual([
      ['grok-bot', { kind: 'agent', id: expect.any(String), name: 'grok-bot', grant: 'grok' }, true],
      ['helper', { kind: 'agent', id: expect.any(String), name: 'helper', grant: 'helper' }, false],
    ])
    expect(items[0]?.note).toContain('grok')
    expect(items[1]?.note).toContain('notes/')
    expect(items[0]?.actions).toMatchObject([
      { call: { command: 'skill install' } },
      { call: { command: 'skill install' } },
      { tone: 'danger', confirm: expect.stringContaining('grok'), call: { command: 'grant revoke' } },
    ])
  })
})
