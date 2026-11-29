// C1, K2: with no plugin, each of the six verbs gives the answer in ARCHITECTURE "没有任何插件时的答复".
// What init --bare writes is description.test.ts's.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

// One library for the file; each test works on paths of its own.
describe('a library with no plugin', () => {
  let sb: Sandbox
  let lib: string
  let outside: string

  beforeAll(() => {
    sb = sandbox()
    lib = join(tempDir(), 'lib')
    outside = tempDir('pb-outside-')
    const init = sb.run(['init', lib, '--bare'])
    expect(init.code, init.stderr).toBe(0)
  })

  const agent = (args: string[], opts?: { input?: string; cwd?: string }) =>
    sb.run(['--library', lib, '--as', 'claude-code', ...args, '--json'], { cwd: opts?.cwd ?? outside, ...opts })

  /** The JSON answer of a call that exits 0. */
  const answer = (args: string[], opts?: { input?: string }) => {
    const r = agent(args, opts)
    expect(r.code, `${args.join(' ')}\n${r.stderr}`).toBe(0)
    return r.json()
  }

  it('each of the six verbs, and start, answers as ARCHITECTURE says with no plugin', () => {
    // put copies a file in, or takes the content from standard input, and accepts with no notes.
    writeFileSync(join(outside, 'stripe.html'), '<html>stripe</html>')
    expect(answer(['put', 'stripe.html', '--to', 'payments/sources/stripe.html', '--imported', '--source', 'https://stripe.com']), 'put').toMatchObject({ outcome: 'accepted', path: 'payments/sources/stripe.html', copied: true, notes: [], problems: [] })
    expect(readFileSync(join(lib, 'payments/sources/stripe.html'), 'utf8')).toBe('<html>stripe</html>')
    answer(['put', '-', '--to', 'notes/idea.md', '--generated'], { input: '# idea\n' })
    expect(readFileSync(join(lib, 'notes/idea.md'), 'utf8')).toBe('# idea\n')

    // find finds nothing: the kernel walks no folder to match names.
    agent(['put', '-', '--to', 'payments/comparison.md', '--generated'], { input: 'a' })
    expect(answer(['find', 'comparison']), 'find').toEqual({ hits: [], problems: [] })

    // inspect gives the facts of the file itself and no sections; the fingerprint only with the content.
    agent(['put', '-', '--to', 'a.md', '--generated'], { input: 'hello' })
    expect(answer(['inspect', 'a.md']), 'inspect').toMatchObject({
      file: { path: 'a.md', kind: 'file', size: 5, archived: false, fingerprint: null, token: expect.any(String) },
      sections: [],
      problems: [],
    })
    expect(answer(['inspect', 'a.md', '--content']).file.fingerprint, 'inspect --content').toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')

    // say is not heard, with the named reason, in the readable output too.
    expect(answer(['say', 'decision', '主人决定用 Paddle']), 'say').toMatchObject({ outcome: 'not-heard', reason: 'no-plugin-for-kind', note: expect.any(String), problems: [] })
    expect(sb.run(['--library', lib, 'say', 'note', 'x'], { cwd: outside }).code, 'say as text').toBe(0)

    // check reports no sections.
    const none = { sections: [], asks: [], requests: { ended: [], pending: 0 }, problems: [] }
    expect(answer(['check', '--since', 'last']), 'check').toEqual(none)

    // archive moves the file into _archive/ under the same relative path.
    agent(['put', '-', '--to', 'drafts/v1.md', '--generated'], { input: 'v1' })
    expect(answer(['archive', 'drafts/v1.md']), 'archive').toMatchObject({ outcome: 'accepted', from: 'drafts/v1.md', to: '_archive/drafts/v1.md', notes: [], problems: [] })
    expect(readFileSync(join(lib, '_archive/drafts/v1.md'), 'utf8')).toBe('v1')
    expect(existsSync(join(lib, 'drafts/v1.md'))).toBe(false)

    // start composes say, check and find and answers without error. Finding asks the plugins' records
    // (ARCHITECTURE.md「找、看、说、查、归档」), and a library with no plugin keeps none.
    const start = answer(['start', '对比 payments 方案'])
    expect(start.say, 'start').toMatchObject({ outcome: 'not-heard', reason: 'no-plugin-for-kind' })
    expect(start.check, 'start').toEqual(none)
    expect(start.find.hits, 'start').toEqual([])
    expect(answer(['find', 'payments']).hits, 'find').toEqual([])
  })
})
