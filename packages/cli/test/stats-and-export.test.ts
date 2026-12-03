// The statistics and the audit export through the real command line: `ledger stats` and the page
// 统计 say the same, an agent may read them, and `ledger export` writes the activity's rows to a file
// outside the library, as JSON Lines or CSV, quoted so commas, quotes and line breaks survive. The
// figures, each against facts built by hand, are packages/plugin-ledger/test/stats.test.ts's; how a
// chart prints is show.test.ts's.
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Block, FeedRow } from '@pneuma-base/kernel'
import { feedRowsIn, sandbox, tempDir, type Run, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
let work: string

function ok(r: Run): Run {
  expect(r.code, r.stdout + r.stderr).toBe(0)
  return r
}

const owner = (args: string[]) => sb.run(['--library', lib, ...args], { cwd: work })
const as = (grant: string, session: string) => (args: string[], input?: string) => sb.run([`@${grant}`, ...args], { cwd: work, env: { PNEUMA_BASE_SESSION: session }, ...(input === undefined ? {} : { input }) })
const NOTE = '税要另算，主人说 "先按 7%"\n下季度再看'

beforeAll(() => {
  sb = sandbox()
  work = tempDir('pb-work-')
  lib = join(tempDir(), 'lib')
  ok(sb.run(['init', lib]))
  ok(sb.run(['--library', lib, 'grant', 'create', 'claude', '--agent', 'claude-code']))
  ok(sb.run(['--library', lib, 'grant', 'create', 'codex', '--agent', 'codex']))
  // claude-code imports a source and generates a comparison from it; codex, in its own session, builds on that.
  const a = as('claude', 'session-a')
  writeFileSync(join(work, 'stripe.html'), '<html>Stripe 2.9%</html>')
  writeFileSync(join(work, 'comparison.md'), '# 比较')
  writeFileSync(join(work, 'integration.md'), '# 接入')
  ok(a(['start', '给小店选支付服务']))
  ok(a(['put', 'stripe.html', '--to', 'pay/stripe.html', '--imported', '--source', 'https://stripe.com/pricing']))
  ok(a(['put', 'comparison.md', '--to', 'pay/comparison.md', '--generated', '--from', 'pay/stripe.html']))
  ok(a(['say', 'decision', '用 Paddle']))
  ok(a(['say', 'note', NOTE]))
  ok(a(['ask', '要留住每一版', 'plugin', 'enable', 'version']))
  const b = as('codex', 'session-b')
  ok(b(['put', 'integration.md', '--to', 'pay/integration.md', '--generated', '--from', 'pay/comparison.md']))
  const id = /r-[0-9a-f]{8}/.exec(ok(owner(['request', 'list'])).stdout)?.[0] as string
  ok(owner(['request', 'decline', id, '先不装']))
})

/** The page's blocks, sections opened. */
const flat = (blocks: Block[]): Block[] => blocks.flatMap((b) => (b.kind === 'section' ? [b, ...flat(b.blocks)] : [b]))

describe('ledger stats', () => {
  it('answers the four questions: what was put, what built on earlier work across sessions and agents, who did what, what needs looking at; says what the page 统计 says, for each period: each sentence, each list row; and may be run by an agent, leaving no record, as the page leaves none when it is looked at', () => {
    const r = ok(owner(['ledger', 'stats', '--json']))
    expect(r.json().data).toMatchObject({
      period: '30d',
      put: { imported: 1, generated: 2 },
      sessions: { total: 2 },
      reuse: { generated: 2, fromLibrary: 2, otherSession: 1, otherAgent: 1, top: [{ path: 'pay/comparison.md', uses: 1, by: ['codex'] }, { path: 'pay/stripe.html', uses: 1, by: ['claude-code'] }] },
      agents: [
        { name: 'claude-code', sessions: 1, imported: 1, generated: 1, decisions: 1, notes: 1, asked: 1, declined: 1, pending: 0 },
        { name: 'codex', sessions: 1, generated: 1 },
      ],
      owner: { declined: 1 },
      order: { now: { stale: 0, changed: 0, unknown: 0, archived: 0 } },
    })

    for (const period of ['7d', 'all']) {
      const text = ok(owner(['ledger', 'stats', '--period', period])).stdout
      const page = ok(owner(['show', 'ledger.stats', '--period', period, '--json'])).json()
      const said = flat(page.blocks as Block[]).flatMap((b) =>
        b.kind === 'text' || b.kind === 'chart' ? [b.text] : b.kind === 'list' ? b.items.map((i) => `- ${i.cell.text}：${i.note}`) : b.kind === 'section' ? [b.title] : [],
      )
      expect(said.length, period).toBeGreaterThan(8)
      // The owner is 我 on the page and 所有者 in the command's text.
      for (const sentence of said.map((t) => t.replaceAll('我', '所有者'))) expect(text, `${period}: ${sentence}`).toContain(sentence)
    }

    // Read by an agent, then again: the same figures, and no row of the activity.
    const before = r.json().data
    ok(as('claude', 'session-a')(['ledger', 'stats']))
    expect(ok(owner(['ledger', 'stats', '--json'])).json().data).toEqual({ ...before, to: expect.any(String) })
    const rows = ok(owner(['show', 'ledger.activity', '--json'])).json().blocks.find((b: Block) => b.kind === 'feed').groups.flatMap((g: { rows: { text: string }[] }) => g.rows)
    expect(rows.filter((row: { text: string }) => row.text.includes('ledger stats'))).toEqual([])
  })
})

/** The rows of a CSV text: fields split at commas outside quotes, a doubled quote a quote, line breaks inside quotes kept. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string
    if (quoted && c === '"' && text[i + 1] === '"') {
      cell += '"'
      i++
    } else if (c === '"') quoted = !quoted
    else if (quoted || (c !== ',' && c !== '\r')) cell += c
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i++
    }
  }
  return rows
}

describe('ledger export', () => {
  const activity = () => {
    const page = ok(owner(['show', 'ledger.activity', '--json'])).json()
    const feed = (page.blocks as Block[]).find((b) => b.kind === 'feed') as Extract<Block, { kind: 'feed' }>
    return feedRowsIn(feed.groups) as FeedRow[]
  }

  it('writes one row per fact, newest first: the activity’s acts and what is no act there, with its sentence and whose act it was, as JSON Lines; and the same rows as CSV, quoting commas, quotes and line breaks, which a spreadsheet reads back whole', () => {
    const dir = tempDir('pb-out-')
    const to = join(dir, 'audit.jsonl')
    const shown = activity()
    ok(owner(['ledger', 'export', '--to', to]))
    const rows = readFileSync(to, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, string>)
    // The activity's acts, which it groups by scene, newest first as the log keeps them; the record also keeps what is no act there, such as a scene's task.
    const acts = rows.filter((x) => shown.some((s) => s.key === x.id))
    const newest = [...shown].sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key))
    expect(acts.map((x) => [x.id, x.at, x.whose])).toEqual(newest.map((x) => [x.key, x.at, x.whose]))
    expect(rows.filter((x) => !acts.includes(x)).map((x) => x.kind)).toEqual(expect.arrayContaining(['said']))
    // The same sentence as the activity's row, an item entered named by its origin's word; a command's is its answer, the row's the command as given.
    for (const x of acts.filter((x) => x.kind !== 'owner.op')) expect(x.text).toBe(shown.find((s) => s.key === x.id)?.text)
    expect(rows.filter((x) => x.kind === 'item.enter' && x.text?.startsWith('生成 ')).length).toBeGreaterThan(0)
    expect(Object.keys(rows[0] as object)).toEqual(['id', 'at', 'actor', 'actor_kind', 'grant', 'session', 'kind', 'path', 'text', 'whose', 'request'])
    const put = rows.find((x) => x.kind === 'item.enter' && x.path === 'pay/integration.md')
    expect(put).toMatchObject({ actor: 'codex', actor_kind: 'agent', grant: 'codex', session: 'session-b', whose: 'agent', request: '' })
    const decline = rows.find((x) => x.kind === 'owner.op' && x.text?.includes('request decline'))
    const asked = rows.find((x) => x.kind === 'request')
    expect(decline).toMatchObject({ actor: '所有者', actor_kind: 'owner', grant: '', whose: 'owner' })
    expect(decline?.request).toMatch(/^r-[0-9a-f]{8}$/)
    expect(asked?.request).toBe(decline?.request)

    ok(owner(['ledger', 'export', '--to', join(dir, 'audit.csv')]))
    ok(owner(['ledger', 'export', '--to', join(dir, 'audit.txt'), '--format', 'csv']))
    const raw = readFileSync(join(dir, 'audit.csv'), 'utf8')
    expect(raw.startsWith('\uFEFFid,at,actor,actor_kind,grant,session,kind,path,text,whose,request\r\n')).toBe(true)
    expect(raw).toContain('"备注：税要另算，主人说 ""先按 7%""\n下季度再看"')
    const [header, ...csvRows] = parseCsv(raw.slice(1))
    // Each export is itself a row of the activity, newest first: the CSV has the JSON Lines export's on top.
    const [jsonExport, ...before] = csvRows.map((r) => Object.fromEntries((header as string[]).map((h, i) => [h, r[i]])))
    expect(jsonExport).toMatchObject({ kind: 'owner.op', text: expect.stringContaining('ledger export') })
    expect(before).toEqual(rows)
    expect(parseCsv(readFileSync(join(dir, 'audit.txt'), 'utf8').slice(1)).slice(2)).toEqual(csvRows)
  })

  it('keeps to the moments asked, a day local, from its start or through its end; and refuses a file in the library, a file that is there, a moment it cannot read, and an agent', () => {
    const dir = tempDir('pb-out-')
    const day = (offset: number) => {
      const d = new Date()
      d.setDate(d.getDate() + offset)
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
    const count = (name: string, args: string[]) => {
      ok(owner(['ledger', 'export', '--to', join(dir, name), ...args]))
      return readFileSync(join(dir, name), 'utf8').split('\n').filter((l) => l !== '').length
    }
    const all = count('all.jsonl', [])
    // The export just made is the newest row.
    expect(count('today.jsonl', ['--since', day(0), '--until', day(0)])).toBe(all + 1)
    expect(count('later.jsonl', ['--since', day(1)])).toBe(0)
    expect(count('earlier.jsonl', ['--until', day(-1)])).toBe(0)
    expect(count('moment.jsonl', ['--since', new Date(Date.now() + 60_000).toISOString()])).toBe(0)

    const inside = owner(['ledger', 'export', '--to', join(lib, 'audit.csv'), '--json'])
    expect(inside.code).toBe(2)
    expect(inside.json()).toMatchObject({ outcome: 'refused', reason: 'inside-library' })
    expect(existsSync(join(lib, 'audit.csv'))).toBe(false)
    // In the library however the path reaches it: through a link to its folder, or a name that begins with two dots.
    symlinkSync(lib, join(dir, 'link'))
    for (const to of [join(dir, 'link', 'linked.csv'), join(lib, '..audit.csv')]) expect(owner(['ledger', 'export', '--to', to, '--json']).json()).toMatchObject({ outcome: 'refused', reason: 'inside-library' })
    expect([existsSync(join(lib, 'linked.csv')), existsSync(join(lib, '..audit.csv'))]).toEqual([false, false])
    writeFileSync(join(dir, 'taken.csv'), 'mine')
    const taken = owner(['ledger', 'export', '--to', join(dir, 'taken.csv')])
    expect(taken.code).toBe(2)
    expect(readFileSync(join(dir, 'taken.csv'), 'utf8')).toBe('mine')
    expect(owner(['ledger', 'export', '--to', join(dir, 'x.csv'), '--since', 'last tuesday', '--json']).json()).toMatchObject({ outcome: 'refused', reason: 'bad-moment' })
    const agent = as('claude', 'session-d')(['ledger', 'export', '--to', join(dir, 'agent.csv')])
    expect(agent.code).toBe(2)
    expect(existsSync(join(dir, 'agent.csv'))).toBe(false)
  })

  it('is one row of the activity naming what it took out, the period and the format, never where the file went: from the page that is a scratch file the page hands over', () => {
    const dir = tempDir('pb-out-')
    ok(owner(['ledger', 'export', '--to', join(dir, 'november.csv'), '--since', '2026-11-01', '--until', '2026-11-30']))
    ok(owner(['ledger', 'export', '--to', join(dir, 'all.jsonl')]))
    const rows = activity().filter((r) => r.text.includes('ledger export'))
    expect(rows.slice(0, 2).map((r) => r.path)).toEqual(['活动记录（全部，JSON Lines）', '活动记录（2026-11-01 至 2026-11-30，CSV）'])
    expect(rows.filter((r) => r.text.includes(dir))).toEqual([])
  })
})
