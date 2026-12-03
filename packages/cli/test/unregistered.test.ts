// A folder that already had files when it became a library: the ledger asks the owner about each place
// (ARCHITECTURE.md「问所有者」): a directory nobody looked into is one question with three
// answers, and registering everything in it is a named act over all of it, in one run of one process,
// a fact for every few hundred so an interrupted run keeps what it did.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { quote } from '@pneuma-base/kernel'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Run, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string

const ok = (r: Run) => {
  expect(r.code, r.stdout + r.stderr).toBe(0)
  return r
}
const owner = (args: string[]) => sb.run(['--library', lib, ...args])

/** `count` files in folders of a hundred, made before the folder becomes a library. */
function folder(count: number): string {
  const dir = join(tempDir(), 'parent-d0', 'lib')
  for (let i = 0; i < count; i++) {
    const sub = join(dir, `d${Math.floor(i / 100)}`)
    if (i % 100 === 0) mkdirSync(sub, { recursive: true })
    writeFileSync(join(sub, `f${i}.txt`), `file ${i}`)
  }
  return dir
}

beforeAll(() => {
  sb = sandbox()
})

describe('items nobody registered, settled by the owner at once', () => {
  it('show home asks about each directory with the three answers as commands; registering everything inside settles it in one run, five hundred to a fact, the owner’s import', () => {
    lib = folder(2_000)
    ok(sb.run(['init', lib]))
    const home = ok(owner(['show', 'home'])).stdout
    expect(home).toContain(`$ pneuma-base put d0 --imported --by owner --library ${quote(lib)}`)
    expect(home).toContain(`$ pneuma-base ledger register d0 --recursive --library ${quote(lib)}`)
    expect(home).toContain(`$ pneuma-base ignore add d0 --library ${quote(lib)}`)
    expect(home).toContain(`$ pneuma-base ignore add d19 --library ${quote(lib)}`)
    expect(ok(owner(['ledger', 'register', '.', '--recursive', '--json'])).json().data).toEqual({ registered: 2_000 })
    const facts = join(lib, '.pneuma-base/ledger/facts')
    const lines = readdirSync(facts, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.jsonl'))
      .flatMap((e) => readFileSync(join(e.parentPath, e.name), 'utf8').trimEnd().split('\n'))
      .map((l) => JSON.parse(l) as { kind: string; items?: unknown[] })
    expect(lines.filter((f) => f.kind === 'items.enter').map((f) => f.items?.length)).toEqual([500, 500, 500, 500])
    expect(lines.filter((f) => f.kind === 'item.enter')).toEqual([])
    expect(ok(owner(['show', 'home'])).stdout).not.toContain('ledger register d')
    expect(ok(owner(['inspect', 'd0/f1.txt', '--json'])).json().sections[0].data).toMatchObject({ origin: { kind: 'imported', by: 'owner' } })
  })

  it('a directory asked about is asked about no more once the owner ignores it, on home and in check, and again once the rule goes', () => {
    lib = folder(3)
    ok(sb.run(['init', lib]))
    const asked = () => [ok(owner(['show', 'home'])).stdout, ok(owner(['check'])).stdout].map((out) => /^- d0\/ 未登记/m.test(out))
    expect(asked()).toEqual([true, true])
    ok(owner(['ignore', 'add', 'd0']))
    expect(asked()).toEqual([false, false])
    ok(owner(['ignore', 'remove', 'd0']))
    expect(asked()).toEqual([true, true])
  })
})
