// Every page of the management UI is a read-only command: `pneuma-base show` prints it in words, or
// with --json as the ViewResult the page gets. Which pages an agent is refused, and that showing one
// sends no event, are packages/kernel/test/viewer.test.ts's; that every page prints, pages.test.ts's.
import { join } from 'node:path'
import { quote } from '@pneuma-base/kernel'
import { startServer } from '@pneuma-base/viewer'
import { beforeAll, describe, expect, it } from 'vitest'
import { builtinPlugins } from '../dist/plugins.js'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
let work: string

const owner = (args: string[]) => sb.run(['--library', lib, ...args], { cwd: work })
const agent = (args: string[], input?: string) => sb.run(['@claude', ...args], { cwd: work, env: { PNEUMA_BASE_SESSION: 'agent-show' }, ...(input === undefined ? {} : { input }) })

beforeAll(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  work = tempDir('pb-work-')
  expect(sb.run(['init', lib]).code).toBe(0)
  expect(owner(['grant', 'create', 'claude', '--agent', 'claude-code']).code).toBe(0)
  expect(agent(['put', '-', '--to', 'notes/a.md', '--generated', '--note', '第一版'], '# 笔记\n').code).toBe(0)
  expect(agent(['put', '-', '--to', 'notes/old.md', '--generated'], 'old\n').code).toBe(0)
  expect(agent(['archive', 'notes/old.md']).code).toBe(0)
})

describe('pneuma-base show', () => {
  it('with no view lists the views of the library, each with its title and who gives it', () => {
    const r = owner(['show'])
    expect(r.code, r.stderr).toBe(0)
    expect(r.stdout).toMatch(/^ {2}ledger\.items +资料库 +ledger/m)
    expect(r.stdout).toMatch(/^ {2}settings +设置 +kernel +仅所有者$/m)
    expect(r.stdout).toMatch(/^ {2}item +条目 +kernel +从其他页面的链接打开$/m)
    // A view that shares a navigation entry says with which.
    expect(r.stdout).toMatch(/^ {2}ledger\.status +状态 +ledger +.*与 ledger\.items 共用入口$/m)
    expect(r.stdout).toMatch(/^ {2}archive +已归档 +kernel +与 files 共用入口$/m)
    const list = owner(['show', '--json']).json()
    expect(list.views.find((v: { id: string }) => v.id === 'ledger.scenes')).toMatchObject({ title: '场景', by: 'ledger', nav: true })
    expect(list.views.find((v: { id: string }) => v.id === 'settings')).toMatchObject({ by: 'kernel', ownerOnly: true })
  })

  it('gives with --json the ViewResult the page gets', async () => {
    const server = await startServer({ dir: lib, builtins: builtinPlugins, home: join(sb.home, '.pneuma-base'), env: {}, port: 0 })
    try {
      for (const [view, params] of [['ledger.items', {}], ['item', { path: 'notes/a.md' }], ['archive', {}]] as const) {
        const query = new URLSearchParams({ view, ...params })
        const page = await (await fetch(`http://127.0.0.1:${server.port}/api/view?${query}`, { headers: { 'x-pneuma-token': server.token } })).json()
        const flags = Object.entries(params).flatMap(([k, v]) => [`--${k}`, v])
        expect(owner(['show', view, ...flags, '--json']).json()).toEqual(page)
      }
    } finally {
      await server.close()
    }
  })
})

describe('the words of each kind of block', () => {
  it('prints each kind of block: a section with its note and count, a table with its header and tags and what can be done with each item in it, fields, a list with a switch and its whole text, a timeline in UTC, a preview, an empty state, a plugin’s own block by its text; a feed by its groups and rows, stats, a tree with its parameter, asks with their commands, a chart as its sentence and its numbers, counted filter options', () => {
    // Under a folder’s table, once, what can be done with each item in it, as commands taking its path; and the folder above it.
    const folder = agent(['show', 'files', '--dir', 'notes'])
    expect(folder.code, folder.stderr).toBe(0)
    const lines = folder.stdout.trimEnd().split('\n')
    expect(lines.slice(0, 3)).toEqual(['# 文件', 'notes', '.. → show files'])
    expect(lines.slice(-3)).toEqual(['其中每个条目：', '  $ pneuma-base @claude archive <库内路径>  # 归档', '  $ pneuma-base @claude put <库内路径> --to <新路径>  # 移动'])

    const home = tempDir('pb-show-')
    const lib2 = join(home, 'lib')
    const run = (args: string[]) => sb.runWithTestPlugins(args, { cwd: home })
    const cmd = (command: string) => `pneuma-base ${command} --library ${quote(lib2)}`
    expect(run(['init', lib2, '--bare']).code).toBe(0)
    expect(run(['plugin', 'enable', 'pager', '--library', lib2]).code).toBe(0)
    const blocks = run(['show', 'pager.blocks', '--library', lib2])
    expect(blocks.code).toBe(3)
    expect(blocks.stdout.trimEnd().split('\n')).toEqual([
      '# 块的样例',
      '测试插件 pager 的一页',
      '这是一段说明文字。',
      '',
      '## 一节（2）',
      '节下的说明',
      `$ ${cmd('pager ping')}  # 打个招呼`,
      '名字        状态  何时               打开',
      '表的第一行  [好]  2026-11-25 11:11Z  → show item --path pager.md',
      '字段：字段的值',
      '',
      '- 列表的一项',
      '  一项的说明',
      '- 一个开关',
      '  开着的设置',
      '  （拨它就打个招呼。）',
      `  已启用  $ ${cmd('pager ping')}  # 关上`,
      '- 2026-11-25 01:00Z  时间线的一条  [标签]',
      '  一条的说明',
      '预览：pager.md',
      `$ ${cmd('pager ping')}  # 再打个招呼`,
      '空状态的标题',
      '空状态的提示',
      '错误：插件 pager 的一个区块无法显示：blocks[7] 是未知的区块类型：sparkle',
      '  插件 pager 出错：一个区块无法显示：blocks[7] 是未知的区块类型：sparkle',
    ])
    const fresh = run(['show', 'pager.new', '--library', lib2])
    expect(fresh.code, fresh.stderr).toBe(0)
    expect(fresh.stdout).toContain('嵌入页面「站点预览」：http://127.0.0.1:9/')
    expect(fresh.stdout).toMatch(/^长地址 +http:\/\/127\.0\.0\.1:18080\/apps\/a-rather-long-application-name-for-the-demo-site\/index\.html$/m)
    expect(fresh.stdout).toContain(`  $ ${cmd('pager restore --release 1')}  # 放回这一版；需确认：把线上换回第 1 版？`)
    expect(fresh.stdout).toContain(`$ ${cmd('pager prefix [<前缀>]')}  # 设前缀`)
    expect(fresh.stdout).toContain(`计数：{"count":0,"note":"插件自己画的一页"}\n$ ${cmd('pager bump')}  # 加一；需确认：把计数加一？`)
    const marks = run(['show', 'pager.marks', '--library', lib2])
    expect(marks.code, marks.stderr).toBe(0)
    expect(marks.stdout).toContain('\n- shop  https://space.example.com/apps/pb-shop-with-a-rather-long-application-name/\n  sites\n')
    expect(marks.stdout).toContain('\n- blog [读不到（连不上 space.example.com）]  https://space.example.com/apps/pb-blog/\n')

    // A feed by its groups and rows, each row with who, what, whose, its meta and what it opens or does; asks, the suggested marked.
    expect(run(['plugin', 'enable', 'asker', '--library', lib2]).code).toBe(0)
    const story = run(['show', 'asker.story', '--library', lib2])
    expect(story.code, story.stderr).toBe(0)
    const at = (iso: string) => {
      const d = new Date(iso)
      return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}Z`
    }
    expect(story.stdout.trimEnd().split('\n')).toEqual([
      '# 新的块',
      '谁做的（--who）：*全部 12 · agent 做的 8',
      '放入：4（带进来 2 样）',
      '决定：1',
      '文件夹（--dir）：',
      "  * 全部文件夹（3）  → show asker.story --dir ''",
      '      notes（2）  → show asker.story --dir notes',
      '        old（1）  → show asker.story --dir notes/old',
      '今天（2）  → show ledger.scene --scene s1',
      `  - ${at('2026-11-25T11:11:00.000Z')}  claude-code  归档 notes/old.md  [Agent 执行]  整理笔记 · 凭授权 claude  → show item --path _archive/old.md`,
      `      $ ${cmd('unarchive _archive/old.md')}  # 取回`,
      `  - ${at('2026-11-25T11:12:00.000Z')}  主人  主人面的操作 plugin enable  [所有者执行]  [已定]`,
      '空的一串。',
      '- 要上线吗？（claude-code）  关于 site → show item --path site',
      `    $ ${cmd('asker yes')}  # 上线（仅所有者）（推荐）`,
      `    $ ${cmd('asker no')}  # 不上线（仅所有者）`,
      '没有要你决定的事。',
      '这 3 天放进 9 样东西：带进来 5 样，做出来 4 样。',
      '            带进来的（样）  做出来的（样）',
      '  11月24日  2               1',
      '  11月25日  0               2',
      '  11月26日  3               1',
    ])
  })

  it('check tells an agent what only the owner can settle, with the owner’s command for each answer and what to do with them', () => {
    const home = tempDir('pb-show-')
    const lib2 = join(home, 'lib')
    const run = (args: string[]) => sb.runWithTestPlugins(args, { cwd: home })
    expect(run(['init', lib2, '--bare']).code).toBe(0)
    expect(run(['plugin', 'enable', 'asker', '--library', lib2]).code).toBe(0)
    expect(run(['grant', 'create', 'helper', '--agent', 'codex', '--library', lib2]).code).toBe(0)
    const check = run(['@helper', 'check'])
    expect(check.code, check.stderr).toBe(0)
    expect(check.stdout.trimEnd().split('\n')).toEqual([
      '## 需所有者处理',
      '- site 可以上线了，要上线吗？（asker）',
      `  pneuma-base asker yes --library ${lib2}  # 上线（推荐）`,
      `  pneuma-base asker no --library ${lib2}  # 不上线`,
      '以上事项仅所有者可决定：告知所有者，由所有者在自己的终端中运行上述命令，或在管理界面首页操作。',
    ])
    expect(run(['@helper', 'check', '--json']).json().asks).toMatchObject([{ key: 'asker:site', by: 'asker', about: 'site', suggested: 0 }])
    expect(run(['asker', 'yes', '--library', lib2]).code).toBe(0)
    expect(run(['@helper', 'check']).stdout).not.toContain('需所有者处理')
  })
})
