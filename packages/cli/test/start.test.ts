// The home page's 「快速开始」 through its states, as the command line prints it and as the page gets it:
// connect an agent, put the first thing in, have an agent work here. Every run has a temporary HOME
// with the product folders the test makes, and a PATH with no agent program on it.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { instant, recordEndpoint, type Block, type Step } from '@pneuma-base/kernel'
import { beforeEach, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string
let work: string

const run = (args: string[]) => {
  const r = sb.run(args, { env: { PATH: tempDir('pb-bin-') }, cwd: work })
  expect(r.code, `${args.join(' ')}\n${r.stdout}${r.stderr}`).toBe(0)
  return r
}

const home = () => (run(['--library', lib, 'show', 'home', '--json']).json() as { blocks: Block[] }).blocks

/** The steps of 「快速开始」, or null when the home page has no such part. */
function stepsOf(blocks: Block[]): Step[] | null {
  const start = blocks[0]
  if (start?.kind !== 'section' || start.title !== '快速开始') return null
  const [steps] = start.blocks
  if (steps?.kind !== 'steps') throw new Error('快速开始 holds no steps')
  return steps.steps
}

const states = (steps: Step[] | null) => steps?.map((s) => `${s.key}:${s.done ? 'done' : 'todo'}`) ?? null
const summaryOf = (steps: Step[] | null, key: string) => steps?.find((s) => s.key === key)?.summary

beforeEach(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  work = tempDir('pb-work-')
  mkdirSync(join(sb.home, '.claude'), { recursive: true })
})

describe('「快速开始」 on the home page', () => {
  it('opens a new library with the products found here to connect in one click, a drop area into inbox/ and a sentence to say; folds each step once it is done, a grant issued by hand counting as an agent connected, and is gone when all are; without the ledger has the kernel’s two steps; says where it looked when no product is found', () => {
    run(['init', lib])
    const blocks = home()
    expect(blocks.map((b) => (b.kind === 'section' ? b.title : b.kind)).slice(0, 2)).toEqual(['快速开始', '待处理'])
    const steps = stepsOf(blocks) as Step[]
    expect(states(steps)).toEqual(['connect:todo', 'first:todo', 'say:todo'])
    const [connect, first, say] = steps as [Step, Step, Step]
    expect(connect.blocks).toMatchObject([{ kind: 'list', items: [{ cell: { text: 'Claude Code', actor: { kind: 'agent', name: 'claude-code' } }, actions: [{ inputs: [], call: { face: 'owner', command: 'agent connect', args: { positional: ['claude-code'], flags: {} } } }] }] }])
    expect(first.blocks).toMatchObject([{ kind: 'drop', to: 'inbox', command: `pneuma-base put <文件或文件夹> --to inbox/<名称> --imported --by owner --library ${lib}`, action: { call: { face: 'agent', verb: 'put' } } }])
    expect(say.blocks).toMatchObject([{ kind: 'list', items: [{ cell: { text: expect.any(String), copy: true } }] }])

    run(['--library', lib, 'agent', 'connect', 'claude-code'])
    expect(states(stepsOf(home()))).toEqual(['connect:done', 'first:todo', 'say:todo'])
    expect(summaryOf(stepsOf(home()), 'connect')).toContain('Claude Code')
    expect(stepsOf(home())?.[0]?.blocks).toMatchObject([{ kind: 'list', items: [{ cell: { text: 'Claude Code' }, note: expect.stringContaining('claude-code'), actions: [] }] }])
    writeFileSync(join(work, 'paper.pdf'), '%PDF')
    run(['--library', lib, 'put', join(work, 'paper.pdf'), '--to', 'inbox/paper.pdf', '--imported', '--by', 'owner'])
    expect(states(stepsOf(home()))).toEqual(['connect:done', 'first:done', 'say:todo'])
    run(['@claude-code', 'start', '看看库里有什么'])
    expect(stepsOf(home())).toBeNull()

    // A grant issued by hand is an agent connected, as the agents page lists it.
    const byHand = join(tempDir(), 'by-hand')
    run(['init', byHand])
    run(['grant', 'create', 'grok', '--library', byHand, '--agent', 'grok-bot'])
    const handSteps = stepsOf((run(['--library', byHand, 'show', 'home', '--json']).json() as { blocks: Block[] }).blocks)
    expect(states(handSteps)).toEqual(['connect:done', 'first:todo', 'say:todo'])
    expect(summaryOf(handSteps, 'connect')).toContain('grok-bot')

    // Without the ledger, on a machine of its own: the kernel's two steps, and a hidden file put there by Finder is not the first thing.
    sb = sandbox()
    mkdirSync(join(sb.home, '.claude'), { recursive: true })
    const bare = join(tempDir(), 'bare')
    run(['init', bare, '--bare'])
    writeFileSync(join(bare, '.DS_Store'), '')
    const bareHome = () => stepsOf((run(['--library', bare, 'show', 'home', '--json']).json() as { blocks: Block[] }).blocks)
    expect(states(bareHome())).toEqual(['connect:todo', 'first:todo'])
    run(['--library', bare, 'agent', 'connect', 'claude-code'])
    writeFileSync(join(bare, 'a.md'), 'a')
    expect(bareHome()).toBeNull()

    // No product on this machine: the step says where it looked.
    const empty = sandbox()
    const unseen = join(tempDir(), 'unseen')
    expect(empty.run(['init', unseen]).code).toBe(0)
    const r = empty.run(['--library', unseen, 'show', 'home', '--json'], { env: { PATH: tempDir('pb-bin-') }, cwd: work })
    const [nothing] = stepsOf((r.json() as { blocks: Block[] }).blocks) as Step[]
    expect(nothing?.blocks).toMatchObject([{ kind: 'text', text: expect.stringContaining('~/.claude') }])
  })

  it('shows the sentence to say to any agent, to copy, only while an endpoint runs for this library, and so does the agents page; prints with show home each step, whether it is done, and its commands', async () => {
    run(['init', lib])
    const origin = 'http://127.0.0.1:7638'
    // The sentence carries this endpoint's guide.
    const sentence = `${origin}/guide`
    const connect = () => (stepsOf(home()) as Step[])[0] as Step
    const agents = () => (run(['--library', lib, 'show', 'agents', '--json']).json() as { blocks: { kind: string; title: string; blocks: Block[] }[] }).blocks
    const record = (library: string) => recordEndpoint(join(sb.home, '.pneuma-base'), { url: origin, port: 7638, pid: process.pid, library, at: instant(Date.now()) })
    await record(join(tempDir(), 'another'))
    expect(JSON.stringify(connect().blocks)).not.toContain(sentence)
    expect(agents().map((b) => b.title)).not.toContain('配对')

    await record(lib)
    const item = { kind: 'list', items: [{ cell: { text: expect.stringContaining(sentence), copy: true, icon: 'message-square-plus' }, note: expect.any(String), actions: [] }] }
    expect(connect().blocks).toEqual(expect.arrayContaining([item]))
    expect(agents().find((b) => b.title === '配对')?.blocks).toEqual([item])
    expect(run(['--library', lib, 'show', 'home']).stdout).toContain(sentence)

    run(['--library', lib, 'agent', 'connect', 'claude-code'])
    const text = run(['--library', lib, 'show', 'home']).stdout
    expect(text).toContain('\n1 / 3\n')
    expect(text).toMatch(/^\[✓\] .*Claude Code$/m)
    expect(text.match(/^\[ \] /gm)).toHaveLength(2)
    expect(text).toContain(`    $ pneuma-base put <文件或文件夹> --to inbox/<名称> --imported --by owner --library ${lib}\n`)
  })
})
