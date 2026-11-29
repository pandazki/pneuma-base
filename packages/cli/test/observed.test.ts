// What was seen can be corrected by what is said. The app registers a file the owner copied in as
// observed: imported by the owner, registered automatically. That can be wrong, so a later explicit
// origin replaces it, keeping both in the history. The same for a direct change seen by the app and a
// later say revised. Which one replaces which is the fold's (packages/plugin-ledger/test/fold.test.ts,
// "what was seen and what was said"), and how the pages word it the ledger's; here, the refusal in an
// agent's session and one case end to end per verb. Its usage errors are params.test.ts's.
// One library for the file.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Run, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string

beforeAll(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  expect(sb.run(['init', lib]).code).toBe(0)
})

const ok = (r: Run): Run => {
  expect(r.code, `${r.stdout}\n${r.stderr}`).toBe(0)
  return r
}
/** The app: the owner, in a session of its own. */
const app = (args: string[]) => sb.run(['--library', lib, '--session', 'app', ...args])
const claude = (args: string[], input?: string) => sb.run(['--library', lib, '--as', 'claude-code', '--session', 's1', ...args], input === undefined ? {} : { input })
const codex = (args: string[]) => sb.run(['--library', lib, '--as', 'codex', '--session', 's2', ...args])
const copiedIn = (path: string, content: string) => writeFileSync(join(lib, path), content)
const ledger = (path: string) => ok(codex(['inspect', path, '--json'])).json().sections[0].data

describe('--observed', () => {
  it('is the owner’s, refused in an agent’s session; put and say revised record what the app saw, and what is said later replaces it, keeping both', () => {
    copiedIn('page.html', '<p>written by an agent with its own tools</p>')
    expect(ok(app(['put', 'page.html', '--imported', '--by', 'owner', '--observed', '--json'])).json()).toMatchObject({ outcome: 'accepted' })
    expect(ledger('page.html')).toMatchObject({ origin: { kind: 'imported', by: 'owner' } })
    ok(claude(['put', 'page.html', '--generated', '--from-external', '主人在对话里要的']))
    expect(ledger('page.html')).toMatchObject({ origin: { kind: 'generated' }, earlier: [{ how: 'observed' }] })

    copiedIn('a.txt', 'a')
    const refused = claude(['put', 'a.txt', '--imported', '--by', 'owner', '--observed'])
    expect(refused.code).toBe(2)
    expect(refused.stdout).toContain('agent-session')
    expect(sb.run(['--library', lib, 'put', 'a.txt', '--imported', '--by', 'owner', '--observed'], { env: { CLAUDECODE: '1' } }).code).toBe(2)

    ok(claude(['put', '-', '--to', 'draft.md', '--generated'], 'first'))
    copiedIn('draft.md', 'changed in place')
    expect(claude(['say', 'revised', 'draft.md', '--observed', '--json']).json()).toMatchObject({ outcome: 'not-heard', reason: 'refused' })
    expect(ok(app(['say', 'revised', 'draft.md', '--observed', '--json'])).json()).toMatchObject({ outcome: 'heard', by: 'ledger' })
    expect(ok(codex(['check', '--json'])).json().sections.find((s: any) => s.title === '外部修改')).toBeUndefined()
    expect(ledger('draft.md').versions.at(-1)).toMatchObject({ how: 'observed' })
    expect(ok(claude(['say', 'revised', 'draft.md', '--json'])).json()).toMatchObject({ outcome: 'heard', by: 'ledger' })
    expect(ledger('draft.md').versions).toHaveLength(2)
    expect(ledger('draft.md').versions.at(-1)).toMatchObject({ how: 'reported', seen: { actor: { kind: 'owner' } } })
  })
})
