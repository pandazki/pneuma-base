// What an agent reads. "Since last time" lists only news; working directories and scene ids are
// short in text and whole in --json; find puts the hits of one scene under one heading; inspect
// leads with provenance; start prints only the parts that have something. One library, one story.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

const SA = '3f9a2c7e-1111-4222-8333-444455556666'
const SA2 = '3f9a2c7e-2222-4222-8333-444455556666'
const SB = '9b1d4e2a-aaaa-4bbb-8ccc-ddddeeeeffff'
const TASK_A = '比较三家印刷厂的画册报价'
const TASK_B = '给选定的印刷厂写下单邮件'

let sb: Sandbox
let lib: string
let dirA: string
let dirB: string
let fresh: string

const ok = <R extends { code: number; stdout: string; stderr: string }>(r: R): R => {
  expect(r.code, `${r.stdout}\n${r.stderr}`).toBe(0)
  return r
}
const A = (args: string[], session = SA) => ok(sb.run(['@claude', ...args, '--session', session], { cwd: dirA }))
const B = (args: string[]) => ok(sb.run(['@codex', ...args, '--session', SB], { cwd: dirB }))
const lines = (text: string) => text.replace(/\n$/, '').split('\n')
const cut = (dir: string) => `…${dir.slice(-45)}`

beforeAll(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  dirA = join(sb.home, 'work', 'print-job') // under the home directory, so shown with ~
  dirB = join(tempDir(), 'a-directory-name-long-enough-to-be-cut-short', 'mail-draft')
  mkdirSync(dirA, { recursive: true })
  mkdirSync(dirB, { recursive: true })
  ok(sb.run(['init', lib]))
  ok(sb.run(['grant', 'create', 'claude', '--library', lib, '--agent', 'claude-code']))
  ok(sb.run(['grant', 'create', 'codex', '--library', lib, '--agent', 'codex']))
  ok(sb.run(['skill', 'install', 'codex', '--agent', 'codex', '--dir', join(dirB, '.agents', 'skills')]))

  writeFileSync(join(dirA, 'fast.txt'), '速印通印刷厂：5 个工作日，10500 元\n')
  writeFileSync(join(dirA, 'solid.txt'), '恒雅彩印印刷厂：7 个工作日，9900 元\n')
  writeFileSync(join(dirA, 'comparison.md'), '# 三家印刷厂的报价比较\n\n首选恒雅彩印。\n')
  A(['start', TASK_A])
  A(['put', 'fast.txt', '--to', 'print/quotes/fast.txt', '--imported', '--by', 'owner'])
  A(['put', 'solid.txt', '--to', 'print/quotes/solid.txt', '--imported', '--by', 'owner'])
  A(['put', 'comparison.md', '--to', 'print/comparison.md', '--generated', '--from', 'print/quotes/fast.txt', 'print/quotes/solid.txt'])

  // A second library, with nothing in it, for an agent that finds nothing related.
  fresh = join(tempDir(), 'fresh')
  ok(sb.run(['init', fresh]))
  ok(sb.run(['grant', 'create', 'helper', '--library', fresh, '--agent', 'codex']))
})

describe('start, find and inspect, for the agent that comes next', () => {
  it('print short scene ids and directories in text, whole in --json; start only the parts that have something; find the hits of one scene under one heading, without the caller’s own; inspect provenance first, a scene by a unique prefix', () => {
    // start: its three parts, only news since, with short scene ids and directories.
    const text = B(['start', TASK_B]).stdout
    expect(text.match(/^【.+】$/gm)).toHaveLength(3)
    expect(text).toContain('场景 3f9a2c7e · claude-code · 位置 ~/work/print-job')
    expect(text).not.toContain(SA)
    expect(text).not.toMatch(/pneuma-base (init|grant create|skill install)/) // init, grant create and skill install change neither content nor capabilities
    // start was a look, so this check asks from before anything happened.
    const since = B(['check', '--json', '--since', '2000-01-01T00:00:00Z']).json().sections.find((s: any) => s.title === '最近动态')
    expect(since.data.scenes).toMatchObject([{ scene: SA, cwds: [dirA] }])
    // Nothing related, nothing new: a part that has nothing prints no heading.
    const alone = ok(sb.run(['@helper', 'start', '整理会议纪要'], { cwd: dirB }))
    expect(alone.stdout.match(/^【.+】$/gm)).toHaveLength(2)
    expect(alone.stdout).toContain('任务：整理会议纪要')
    expect(ok(sb.run(['@helper', 'check', '--json'], { cwd: dirB })).json().sections).toEqual([])

    // find: one heading per scene, each hit one short line.
    const out = lines(B(['find', 'print']).stdout)
    expect(out[0]).toMatch(new RegExp(`^场景 3f9a2c7e · claude-code · \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\dZ · 任务：${TASK_A}$`))
    expect(out.slice(1).sort()).toEqual(['  print/comparison.md  生成', '  print/quotes/fast.txt  导入（所有者提供）', '  print/quotes/solid.txt  导入（所有者提供）'])
    const hits = B(['find', 'print', '--json']).json().hits
    expect(hits.filter((h: any) => h.by === 'ledger').map((h: any) => h.group)).toEqual([out[0], out[0], out[0]])
    expect(hits.filter((h: any) => h.by === 'kernel').every((h: any) => h.group === null)).toBe(true)
    writeFileSync(join(dirB, 'draft.md'), '下单邮件草稿：恒雅彩印\n')
    B(['put', 'draft.md', '--to', 'print/order-mail.md', '--generated', '--from', 'print/comparison.md'])
    const found = B(['find', '下单邮件']).stdout
    expect(found).toMatch(/^场景 9b1d4e2a · codex · /m)
    expect(found).toContain('  print/order-mail.md  生成')
    // find gives what the caller's own session did; start leaves it out.
    const related = B(['start', '下单邮件', '--json']).json().find.hits
    expect(related.map((h: any) => h.title)).not.toContain(`场景 ${SB}`)
    expect(related.map((h: any) => h.path)).not.toContain('print/order-mail.md')

    // inspect: provenance first, the file facts last; the fingerprint comes with the content.
    const facts = lines(B(['inspect', 'print/comparison.md']).stdout)
    expect(facts[0]).toMatch(/^## .*（ledger）$/)
    expect(facts[1]).toContain('位置 ~/work/print-job · 场景 3f9a2c7e')
    expect(facts.join('\n')).not.toContain(SA)
    expect(facts.at(-1)).toMatch(/^print\/comparison\.md · \d+ 字节，修改时间 \d{4}-\d\d-\d\d \d\d:\d\dZ$/)
    const json = B(['inspect', 'print/comparison.md', '--json']).json()
    expect(json.file.fingerprint).toBeNull()
    expect(json.sections[0].data.entered).toMatchObject({ scene: SA, where: { cwd: dirA } })
    expect(B(['inspect', 'print/comparison.md', '--content']).stdout).toMatch(/^print\/comparison\.md · \d+ 字节，修改时间 \d{4}-\d\d-\d\d \d\d:\d\dZ · 内容哈希 [0-9a-f]{12}…$/m)
    // A working directory outside the home folder is cut to its last part in text.
    expect(dirB.length).toBeGreaterThan(48)
    const mail = B(['inspect', 'print/order-mail.md']).stdout
    expect(mail).toContain(`位置 ${cut(dirB)} · 场景 9b1d4e2a`)
    expect(mail).not.toContain(dirB)
    expect(B(['inspect', 'print/order-mail.md', '--json']).json().sections[0].data.entered.where.cwd).toBe(dirB)

    // A scene by a unique id prefix of six characters or more; an ambiguous one lists the candidates.
    expect(B(['inspect', '3f9a2c']).stdout).toContain(`场景 3f9a2c7e\nclaude-code · `)
    expect(sb.run(['@codex', 'inspect', '3f9a2', '--json'], { cwd: dirB }).json()).toEqual({ file: null, sections: [], problems: [] })
    A(['say', 'note', '另一次会话'], SA2)
    const ambiguous = B(['inspect', '3f9a2c7e']).stdout
    for (const id of [SA, SA2]) expect(ambiguous).toContain(id)
    expect(B(['inspect', '3f9a2c7e-1']).stdout).toContain(TASK_A)
  })

  it('an item an agent imported with its original source does not say its origin is unknown, in inspect or on its panel', () => {
    writeFileSync(join(dirA, 'rates.txt'), '纸价表\n')
    A(['put', 'rates.txt', '--to', 'print/rates.txt', '--imported', '--source', 'https://example.com/rates'])
    const inspected = B(['inspect', 'print/rates.txt']).stdout
    expect(inspected).toContain('https://example.com/rates')
    expect(inspected).not.toContain('来源待考')
    expect(B(['show', 'item', '--path', 'print/rates.txt']).stdout).not.toContain('来源待考')
  })
})
