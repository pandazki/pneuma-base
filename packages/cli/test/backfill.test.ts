// A plugin enabled in a library already in use learns what was registered before it from the register,
// a page at a time, as a named act that says how far it got, stops when asked and goes on later.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox

const run = (lib: string, args: string[], input?: string) => {
  const r = sb.run(['--library', lib, '--as', 'claude-code', '--session', 's1', ...args], input === undefined ? {} : { input })
  expect(r.code, `${args.join(' ')}\n${r.stdout}\n${r.stderr}`).toBe(0)
  return r
}
const owner = (lib: string, args: string[]) => {
  const r = sb.run(['--library', lib, ...args])
  expect(r.code, `${args.join(' ')}\n${r.stdout}\n${r.stderr}`).toBe(0)
  return r
}

/** A library with only the ledger, holding `files` registered notes, each with its own word, and a directory item. */
function library(files: number): string {
  const lib = join(tempDir(), 'lib')
  expect(sb.run(['init', lib]).code).toBe(0)
  run(lib, ['put', '-', '--to', 'notes/opener.md', '--generated'], 'the opener\n')
  for (let i = 0; i < files - 1; i++) writeFileSync(join(lib, 'notes', `n${i}.md`), `note ${i} word${i}\n`)
  // A put of an open directory registers its loose files, a page at a time.
  for (let i = 0; i < Math.ceil(files / 200); i++) run(lib, ['put', 'notes', '--generated'])
  const site = join(tempDir(), 'site')
  mkdirSync(join(site, 'a/b'), { recursive: true })
  writeFileSync(join(site, 'index.html'), '<h1>site</h1>\n')
  writeFileSync(join(site, 'a/b/deep.txt'), 'deepword inside the site\n')
  run(lib, ['put', site, '--to', 'web/site', '--generated'])
  return lib
}

beforeAll(() => {
  sb = sandbox()
})

describe('a plugin added to a library already in use', () => {
  it('search learns what was put before it a page at a time, stops when asked, says how far it got in its answers, and goes on with plugin backfill; sync carries it all; a plugin that does not learn from the register is refused plugin backfill', async () => {
    const lib = library(2000)
    const child = sb.start(['--library', lib, 'plugin', 'enable', 'search'])
    let stderr = ''
    let stdout = ''
    child.stdout.on('data', (b: Buffer) => (stdout += b.toString()))
    await new Promise<void>((done) => {
      child.stderr.on('data', (b: Buffer) => {
        const first = stderr === ''
        stderr += b.toString()
        if (first && stderr.includes('正在补录启用前已登记的条目')) child.kill('SIGINT')
      })
      child.on('close', () => done())
    })
    const resume = 'pneuma-base plugin backfill search'
    expect(stdout).toMatch(/\d+ \/ 2001/)
    expect(stdout).toContain(resume)
    const found = run(lib, ['find', 'word1998']).stdout
    expect(found).toContain('2001')
    expect(found).toContain(resume)
    const page = run(lib, ['show', 'search.status']).stdout
    expect(page).toContain('2001')
    expect(page).toContain('plugin backfill search')

    expect(owner(lib, ['plugin', 'backfill', 'search']).stdout).toContain('2001')
    const after = run(lib, ['find', 'word1998']).stdout
    expect(after).toContain('notes/n1998.md')
    expect(after).not.toContain(resume)
    expect(run(lib, ['find', 'deepword']).stdout).toContain('web/site')
    // Backfilling again changes nothing it knows.
    owner(lib, ['plugin', 'backfill', 'search'])
    expect(run(lib, ['find', 'word1998']).stdout.match(/notes\/n1998\.md/g)).toHaveLength(1)

    owner(lib, ['plugin', 'enable', 'sync'])
    owner(lib, ['sync', 'target', 'set', '--kind', 'folder', '--to', tempDir()])
    expect(JSON.parse(owner(lib, ['sync', 'now', '--json']).stdout).data.counts.pushed).toBeGreaterThanOrEqual(2001)

    owner(lib, ['plugin', 'enable', 'version'])
    const r = sb.run(['--library', lib, 'plugin', 'backfill', 'version'])
    expect(r.code).toBe(2)
    expect(r.stdout + r.stderr).toContain('nothing-to-backfill')
  })
})
