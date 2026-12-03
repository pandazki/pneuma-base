// Put and archive with no plugin, through the real command line, plus the @grant form. Each cell of put
// and archive is the kernel's (packages/kernel/test/put-table.test.ts, archive-table.test.ts,
// bundle.test.ts, positions.test.ts); here is what only the command line shows: exit codes and text,
// how the words of put name a request, a path relative to the caller, a put killed midway, @grant.
// Its usage errors are params.test.ts's.
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

// One library with no plugin for the file; each test works on paths of its own.
let sb: Sandbox
let lib: string
let outside: string

beforeAll(() => {
  sb = sandbox()
  lib = join(tempDir(), 'lib')
  outside = tempDir('pb-outside-')
  expect(sb.run(['init', lib, '--bare']).code).toBe(0)
})

const agent = (args: string[], input?: string) => sb.run(['--library', lib, ...args], { cwd: outside, ...(input === undefined ? {} : { input }) })

function write(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
}

describe('put through the command line', () => {
  it('reads its words by where the paths are: a file next to the caller is copied in, a library path alone is registered from any directory, a library path with --to is moved; a different file at the same path is refused with exit 2 and the named reason, the target bytes stay', () => {
    writeFileSync(join(outside, 'next.md'), 'next to the caller')
    expect(agent(['put', 'next.md', '--to', 'words/next.md', '--generated', '--json']).json()).toMatchObject({ outcome: 'accepted', path: 'words/next.md', copied: true })
    writeFileSync(join(lib, 'words/dropped.md'), 'x')
    expect(agent(['put', 'words/dropped.md', '--imported', '--by', 'owner', '--json']).json()).toMatchObject({ outcome: 'accepted', path: 'words/dropped.md', copied: false })
    expect(agent(['put', 'words/next.md', '--to', 'words/dropped.md']).code).toBe(2)
    expect(agent(['put', 'words/next.md', '--to', 'words/moved.md', '--json']).json()).toMatchObject({ outcome: 'accepted', path: 'words/moved.md' })
    expect(existsSync(join(lib, 'words/next.md'))).toBe(false)
    expect(readFileSync(join(lib, 'words/dropped.md'), 'utf8')).toBe('x')

    agent(['put', '-', '--to', 'a.md', '--generated'], 'original bytes')
    writeFileSync(join(outside, 'new.md'), 'other bytes')
    const r = agent(['put', 'new.md', '--to', 'a.md', '--generated'])
    expect(r.code).toBe(2)
    expect(r.stdout).toContain('would-overwrite')
    expect(readFileSync(join(lib, 'a.md'), 'utf8')).toBe('original bytes')
  })

  it('a put killed midway leaves no half file at the target, and the library stays usable', async () => {
    const big = Buffer.alloc(40 * 1024 * 1024, 'x')
    // Delays sweep across the write: on the reference machine kills at about 55 to 75 ms land
    // while the scratch copy is half written.
    for (const delay of [10, 30, ...Array.from({ length: 16 }, (_, i) => 40 + i * 4), 200]) {
      const child = sb.start(['--library', lib, 'put', '-', '--to', `big-${delay}.bin`, '--generated'])
      const exited = new Promise((done) => child.on('exit', done))
      child.stdin.on('error', () => undefined)
      child.stdin.end(big)
      await new Promise((done) => setTimeout(done, delay))
      child.kill('SIGKILL')
      await exited
      const target = join(lib, `big-${delay}.bin`)
      if (existsSync(target)) expect(statSync(target).size).toBe(big.length)
    }
    const r = agent(['find', 'big', '--json'])
    expect(r.code).toBe(0)
    for (const hit of r.json().hits) expect(statSync(join(lib, hit.path)).size).toBe(big.length)
  })
})

describe('a directory item and the archive through the command line, no plugin', () => {
  it('places a directory next to the caller as one item, which inspect prints with its first level; archive keeps a file in _archive/, which inspect finds by either path; a path inside a bundle, and unarchive onto a path a file holds, are refused with exit 2 and the named reason', () => {
    write(join(outside, 'site-b'), { 'index.html': '<h1>a</h1>', 'css/site.css': 'body{}', 'img/logo.svg': '<svg/>', '.git/HEAD': 'ref: main' })
    expect(agent(['put', 'site-b', '--to', 'sites/b', '--imported'])).toMatchObject({ code: 0 })
    expect(existsSync(join(lib, 'sites/b/.pneuma-item'))).toBe(true)
    const shown = agent(['inspect', 'sites/b']).stdout.trimEnd().split('\n')
    expect(shown[0]).toMatch(/^sites\/b · /)
    expect(shown.slice(-3)).toEqual(['  css/', '  img/', '  index.html  10 字节'])
    const inside = agent(['archive', 'sites/b/index.html'])
    expect(inside.code).toBe(2)
    expect(inside.stdout).toContain('inside-bundle')

    agent(['put', '-', '--to', 'drafts/old-plan.md', '--generated'], 'old plan')
    expect(agent(['archive', 'drafts/old-plan.md']).code).toBe(0)
    expect(readFileSync(join(lib, '_archive/drafts/old-plan.md'), 'utf8')).toBe('old plan')
    expect(existsSync(join(lib, 'drafts/old-plan.md'))).toBe(false)
    for (const target of ['drafts/old-plan.md', '_archive/drafts/old-plan.md']) {
      expect(agent(['inspect', target, '--json']).json().file, target).toMatchObject({ path: '_archive/drafts/old-plan.md', archived: true })
    }
    agent(['put', '-', '--to', 'drafts/old-plan.md', '--generated'], 'a newer one')
    const r = agent(['unarchive', 'drafts/old-plan.md'])
    expect(r.code).toBe(2)
    expect(r.stdout).toContain('original-path-taken')
    expect(readFileSync(join(lib, 'drafts/old-plan.md'), 'utf8')).toBe('a newer one')
  })
})

describe('@grant', () => {
  it('binds the library and the agent from any directory and refuses writes outside its area; the same grant issued again keeps its id; an unknown, a revoked and a clashing grant are refused with exit 2', () => {
    const created = sb.run(['grant', 'create', 'claude', '--library', lib, '--agent', 'claude-code', '--area', 'work', '--json'])
    expect(created.code, created.stderr).toBe(0)
    const localCopy = join(sb.home, '.pneuma-base', 'grants', 'claude.json')
    const file = JSON.parse(readFileSync(localCopy, 'utf8'))
    expect(file).toMatchObject({ name: 'claude', library: lib })
    const grants = () => JSON.parse(readFileSync(join(lib, '.pneuma-base', 'config.json'), 'utf8')).grants as { name: string }[]
    expect(grants()).toEqual([{ id: file.grant, name: 'claude', agent: 'claude-code', area: 'work', readOnly: false }])

    const inside = sb.run(['@claude', 'put', '-', '--to', 'work/a.md', '--generated', '--json'], { cwd: outside, input: 'a' })
    expect(inside.code, inside.stderr).toBe(0)
    const outsideArea = sb.run(['@claude', 'put', '-', '--to', 'other/a.md', '--generated'], { cwd: outside, input: 'a' })
    expect(outsideArea.code).toBe(2)
    expect(outsideArea.stdout).toContain('outside-grant')
    expect(existsSync(join(lib, 'other/a.md'))).toBe(false)

    const unknown = sb.run(['@nobody', 'find', 'x'])
    expect(unknown.code).toBe(2)
    expect(unknown.stdout).toContain('no-such-grant')

    const first = sb.run(['grant', 'create', 'codex', '--library', lib, '--agent', 'codex', '--json']).json()
    const again = sb.run(['grant', 'create', 'codex', '--library', lib, '--agent', 'codex', '--json']).json()
    expect(again.data.grant.id).toBe(first.data.grant.id)
    expect(sb.run(['grant', 'create', 'codex', '--library', lib, '--agent', 'claude-code']).code).toBe(2)

    // grant revoke takes the grant and its local copy away; a copy kept past the revocation is refused.
    expect(sb.run(['grant', 'revoke', 'nobody', '--library', lib]).code).toBe(2)
    const copy = readFileSync(localCopy, 'utf8')
    const revoked = sb.run(['grant', 'revoke', 'claude', '--library', lib])
    expect(revoked.code, revoked.stderr).toBe(0)
    expect(existsSync(localCopy)).toBe(false)
    expect(grants().map((g) => g.name)).toEqual(['codex'])
    expect(sb.run(['@claude', 'find']).stdout).toContain('no-such-grant')
    writeFileSync(localCopy, copy)
    const stale = sb.run(['@claude', 'find'])
    expect(stale.code).toBe(2)
    expect(stale.stdout).toContain('grant-revoked')
  })

  it.runIf(process.platform === 'darwin')('takes a source written as another path to the library’s folder as the library path it is: a grant limited to an area copies in neither a file outside its area nor a folder that holds the library', () => {
    sb.run(['grant', 'create', 'zoned', '--library', lib, '--agent', 'claude-code', '--area', 'zoned'])
    write(lib, { 'apart/secret.md': 'not for the zone' })
    // The data volume's own path to the same folder, which the system does not resolve as a link.
    const spelled = (path: string) => join('/System/Volumes/Data', path)
    // A library path with --to is a move, which the grant refuses for a path outside its area.
    const file = sb.run(['@zoned', 'put', spelled(join(lib, 'apart/secret.md')), '--to', 'zoned/copy.md', '--json'], { cwd: outside })
    expect(file.json()).toMatchObject({ outcome: 'refused', reason: 'outside-grant' })
    const holder = sb.run(['@zoned', 'put', spelled(dirname(lib)), '--to', 'zoned/all', '--imported', '--json'], { cwd: outside })
    expect(holder.json()).toMatchObject({ outcome: 'refused', reason: 'outside-library' })
    expect([existsSync(join(lib, 'zoned/copy.md')), existsSync(join(lib, 'zoned/all'))]).toEqual([false, false])
  })
})

describe('this machine’s state directory', () => {
  it('is no source of a put, for the owner and an agent alike: neither the folder, nor a file in it, nor a link to it', () => {
    const state = join(sb.home, '.pneuma-base')
    writeFileSync(join(state, 'probe.txt'), 'machine state')
    symlinkSync(state, join(outside, 'state-link'))
    for (const what of [state, join(state, 'probe.txt'), join(outside, 'state-link', 'probe.txt')]) {
      expect(agent(['put', what, '--to', 'state/x', '--imported', '--json']).json()).toMatchObject({ outcome: 'refused', reason: 'machine-state' })
      expect(agent(['--as', 'claude-code', 'put', what, '--to', 'state/x', '--imported', '--json']).json()).toMatchObject({ outcome: 'refused', reason: 'machine-state' })
    }
    expect(existsSync(join(lib, 'state'))).toBe(false)
  })
})
