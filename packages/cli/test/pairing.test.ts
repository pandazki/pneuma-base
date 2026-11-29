// Pairing: an agent not connected asks to be, the owner allows it with one act on the home page or
// with `pair allow`, and `agent connect` connects it under its own name. Every run has a temporary
// HOME with the product folders the test makes, and a PATH with no agent program on it. How long a
// pairing waits is packages/kernel/test/pairing.test.ts's; its usage errors are params.test.ts's;
// that pair allow is the owner's, packages/kernel/test/owner.test.ts's.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Ask, Block } from '@pneuma-base/kernel'
import { describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Run, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
let bin: string

const WHY = '要把这次读的论文放进库里'
const pbHome = () => join(sb.home, '.pneuma-base')
const launcher = () => join(pbHome(), 'bin', 'pneuma-base')
const run = (args: string[], env: Record<string, string> = {}): Run => sb.run(args, { env: { PATH: bin, ...env } })
const ok = (r: Run): Run => {
  expect(r.code, `${r.stdout}${r.stderr}`).toBe(0)
  return r
}
const owner = (args: string[]) => run(['--library', lib, ...args])
const request = (product: string, why = WHY, library = lib) => run(['pair', 'request', product, why, '--library', library, '--json'])
const requested = (product: string, why = WHY, library = lib) => ok(request(product, why, library)).json().pairing as { id: string; code: string }
const status = (id: string) => ok(run(['pair', 'status', id, '--json'])).json()
const grants = () => (JSON.parse(readFileSync(join(lib, '.pneuma-base', 'config.json'), 'utf8')) as { grants: { name: string; agent: string }[] }).grants

/** Lets a pairing's ten minutes run out. */
function age(id: string): void {
  const file = join(pbHome(), 'pairings', `${id}.json`)
  const p = JSON.parse(readFileSync(file, 'utf8')) as { expires: string }
  writeFileSync(file, JSON.stringify({ ...p, expires: new Date(Date.now() - 60_000).toISOString() }))
}

const home = () => ok(owner(['show', 'home', '--json'])).json() as { blocks: Block[] }
const asksOf = (blocks: Block[]): Ask[] => {
  const decide = blocks.find((b) => b.kind === 'section' && b.title === '待处理')
  const asks = decide?.kind === 'section' ? decide.blocks[0] : undefined
  return asks?.kind === 'asks' ? asks.asks : []
}

/** A machine of its own, where Claude Code is found, and a library on it. */
function fresh(): void {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  bin = tempDir('pb-bin-')
  mkdirSync(join(sb.home, '.claude'), { recursive: true })
  ok(run(['init', lib]))
}

describe('pairing', () => {
  it('records a request with an id and a code to show, answers the same one again, and says it waits; pair allow connects the product under its name, or the product with a number when that name connects something else here, and the agent is told its command', () => {
    fresh()
    const first = ok(request('claude-code')).json()
    expect(first).toMatchObject({ outcome: 'requested', again: false, pairing: { product: 'claude-code', why: WHY, library: lib, via: 'command-line', decision: null } })
    expect(first.pairing.id).toMatch(/^p-[0-9a-f]{8}$/)
    expect(first.pairing.code).toMatch(/^\d{3}-\d{3}$/)
    const text = ok(run(['pair', 'request', 'claude-code', WHY, '--library', lib])).stdout
    expect(text).toContain(first.pairing.code)
    expect(text).toContain(`pair status ${first.pairing.id}`)
    expect(ok(request('claude-code', '换一句话也一样')).json()).toMatchObject({ again: true, pairing: { id: first.pairing.id, code: first.pairing.code } })
    expect(status(first.pairing.id)).toMatchObject({ id: first.pairing.id, state: 'waiting', product: 'claude-code', code: first.pairing.code, connected: null, declined: null })
    expect(ok(run(['pair', 'status', first.pairing.id])).stdout).toContain(first.pairing.code)

    const { id, code } = first.pairing as { id: string; code: string }
    const r = ok(owner(['pair', 'allow', id, '--read-only']))
    expect(r.stdout).toContain(code)
    expect(grants()).toEqual([expect.objectContaining({ name: 'claude-code', agent: 'claude-code' })])
    expect(existsSync(join(sb.home, '.claude/skills/pneuma-base-claude-code/SKILL.md'))).toBe(true)
    expect(ok(run(['agent', 'list', '--library', lib, '--json'])).json().data.connections).toEqual([expect.objectContaining({ grant: 'claude-code', product: 'claude-code', way: 'skill', inPlace: true, readOnly: true })])
    const answer = status(id)
    expect(answer).toMatchObject({
      state: 'connected',
      connected: { grant: 'claude-code', way: 'skill', command: `${launcher()} @claude-code`, mcp: { url: null, stdio: `${launcher()} @claude-code mcp` }, read: join(lib, 'PNEUMA-BASE.md') },
    })
    expect(answer.connected.next).toContain(`${launcher()} @claude-code start`)
    expect(answer.text).toContain('claude-code')
    expect(ok(run(['@claude-code', 'start', '读论文'], { PNEUMA_BASE_SESSION: 'paired' })).code).toBe(0)

    // On a machine where claude-code already connects another library, the grant takes a number.
    fresh()
    const other = join(tempDir(), 'other')
    ok(run(['init', other]))
    ok(run(['agent', 'connect', 'claude-code', '--library', other]))
    const numbered = requested('claude-code')
    expect(asksOf(home().blocks)[0]?.command).toBe('agent connect claude-code --name claude-code-2 --via skill')
    ok(owner(['pair', 'allow', numbered.id]))
    expect(status(numbered.id)).toMatchObject({ state: 'connected', connected: { grant: 'claude-code-2' } })
  })

  it('refuses a folder that is no library and an id it does not have; keeps a pairing waiting when the connect is refused, and refuses it from another library and once expired; pair decline tells the agent, and a decided pairing takes no second decision', () => {
    fresh()
    const notLibrary = request('codex', WHY, tempDir())
    expect(notLibrary.code).toBe(2)
    expect(notLibrary.json()).toMatchObject({ outcome: 'refused', reason: 'not-a-library' })
    expect(ok(request('codex', '第一行\n第二行\t完')).json().pairing.why).toBe('第一行 第二行 完')
    const unknown = run(['pair', 'status', 'p-00000000', '--json'])
    expect(unknown.code).toBe(2)
    expect(unknown.json()).toMatchObject({ outcome: 'refused', reason: 'no-such-pairing' })

    // Cursor is not on this machine, so its connect is refused.
    const { id } = requested('cursor')
    const refused = owner(['pair', 'allow', id])
    expect(refused.code).toBe(2)
    expect(refused.stdout).toContain('not-found')
    expect(status(id).state).toBe('waiting')
    const other = join(tempDir(), 'other')
    ok(run(['init', other]))
    expect(run(['--library', other, 'pair', 'allow', id]).stdout).toContain('other-library')
    age(id)
    expect(status(id).state).toBe('expired')
    expect(owner(['pair', 'allow', id]).stdout).toContain('expired')

    const declined = requested('codex').id
    ok(owner(['pair', 'decline', declined, '不认识这个']))
    expect(status(declined)).toMatchObject({ state: 'declined', declined: { reason: '不认识这个' }, connected: null })
    expect(owner(['pair', 'decline', declined]).stdout).toContain('not-pending')
    expect(owner(['pair', 'allow', declined]).stdout).toContain('not-pending')
    expect(grants()).toEqual([])
  })

  it('pair list shows the waiting ones with their codes and commands, --all the settled ones too; a waiting pairing is the first ask on the home page, with the product’s mark, the code, the reason, where it writes, and allow and decline; settled or expired it leaves the home page, and the agents page lists every pairing with its state', () => {
    fresh()
    ok(run(['--library', lib, 'grant', 'create', 'claude', '--agent', 'claude']))
    ok(run(['@claude', 'ask', '要装版本插件', 'plugin', 'enable', 'version'], { PNEUMA_BASE_SESSION: 's' }))
    const claude = requested('claude-code')
    const [ask, second] = asksOf(home().blocks)
    expect(second?.key).toMatch(/^request:/)
    expect(ask).toMatchObject({ key: `pairing:${claude.id}`, by: { kind: 'agent', name: 'claude-code' }, code: claude.code, why: WHY, command: 'agent connect claude-code --name claude-code --via skill', about: null })
    expect(ask?.suggested).toBeUndefined()
    expect(ask?.text).toContain(claude.code)
    expect(ask?.text).toContain(WHY)
    expect(ask?.text).toContain('~/.claude/skills/pneuma-base-claude-code/SKILL.md')
    expect(ask?.actions.map((a) => [a.call.face === 'owner' ? a.call.command : '', a.inputs.map((i) => i.name)])).toEqual([
      ['pair allow', ['area', 'read-only']],
      ['pair decline', ['reason']],
    ])

    const declined = requested('codex')
    const expired = requested('my-agent')
    const waiting = requested('other-agent')
    ok(owner(['pair', 'decline', declined.id]))
    const text = ok(owner(['pair', 'list'])).stdout
    expect(text).toContain(claude.code)
    expect(text).toContain(`pair allow ${claude.id}`)
    expect(text).not.toContain(declined.code)
    expect(ok(owner(['pair', 'list', '--all'])).stdout).toContain(declined.code)

    ok(owner(['pair', 'allow', claude.id]))
    age(expired.id)
    expect(asksOf(home().blocks).filter((a) => a.key.startsWith('pairing:')).map((a) => a.key)).toEqual([`pairing:${waiting.id}`])
    const page = ok(owner(['show', 'agents', '--json'])).json() as { blocks: { kind: string; title: string; blocks: Block[] }[] }
    const section = page.blocks.find((b) => b.title === '配对')
    // The waiting one is asked as on the home page; a settled one says how it ended first in its line.
    const asked = section?.blocks.find((b) => b.kind === 'asks')
    expect(asked?.kind === 'asks' ? asked.asks.map((a) => [a.key, a.code, a.actions.map((x) => x.call.face === 'owner' && x.call.command)]) : []).toEqual([[`pairing:${waiting.id}`, waiting.code, ['pair allow', 'pair decline']]])
    const list = section?.blocks.find((b) => b.kind === 'list')
    const items = list?.kind === 'list' ? list.items : []
    expect(items.map((i) => [i.cell.actor?.name, i.note?.split(' · ')[0], i.actions.length])).toEqual([
      ['my-agent', '已过期', 0],
      ['codex', '已拒绝', 0],
      ['claude-code', '已连接', 0],
    ])
  })
})
