// A directory with the marker is one item (ARCHITECTURE.md「一个目录算一个条目」): its fingerprint,
// what is left out, and the put table's directory cells at the kernel's own interface: a path inside
// a bundle, a directory placed onto what is there, a target of another kind, a bundle moved whole.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentFace, BUNDLE_MARKER, type ArchiveResult, type PutResult } from '../src/index.js'
import { fixture, outsideFile, tempDir } from './support.js'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const imported = { kind: 'imported', source: null, by: null } as const

function tree(files: Record<string, string>): string {
  const dir = join(tempDir('pb-k-tree-'), 'site')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  return dir
}

const SITE = { 'index.html': 'home', 'css/site.css': 'body{}', 'z/é.txt': 'e', [BUNDLE_MARKER]: '{"format":1}\n' }
const JUNK = { '.git/HEAD': 'ref', 'node_modules/x/index.js': 'x', '.DS_Store': 'ds', 'css/.DS_Store': 'ds', 'sub/.git': 'gitdir: ..' }

/** The fingerprint inspect gives, content asked for, of the item at `path` in a fresh library holding `files` under `site/`. */
async function printOf(files: Record<string, string>, path = 'site'): Promise<string | null | undefined> {
  const f = await fixture()
  for (const [p, content] of Object.entries(files)) f.write(`site/${p}`, content)
  return (await agentFace.inspect({ target: path, content: { file: null } }, f.ctx)).file?.fingerprint
}

describe('the fingerprint of an item, when its content is asked for', () => {
  it('of a bundle is the sha256 of "<path>\\0<sha256 of content>\\n" per counted file, sorted by the UTF-8 bytes of the path, leaving out the marker, the noise at any depth and what its .gitignore excludes; of a single file the sha256 of its bytes', async () => {
    expect(await printOf(SITE)).toBe(sha(`css/site.css\0${sha('body{}')}\nindex.html\0${sha('home')}\nz/é.txt\0${sha('e')}\n`))
    expect(await printOf({ ...SITE, ...JUNK }), 'noise').toBe(await printOf(SITE))
    expect(await printOf({ ...SITE, '.gitignore': 'build/\n', 'build/out.js': 'o' }), '.gitignore').toBe(await printOf({ ...SITE, '.gitignore': 'build/\n' }))
    expect(await printOf({ 'a.txt': 'hello' }, 'site/a.txt'), 'a file').toBe(sha('hello'))
  })
})

describe('placing an outside directory', () => {
  it('leaves no half tree at the target when the copy fails partway', async () => {
    const f = await fixture()
    const source = tree({ 'a.html': 'a', 'b.html': 'b', 'z.html': 'z' })
    chmodSync(join(source, 'b.html'), 0o000)
    try {
      await expect(agentFace.put({ kind: 'place', from: { kind: 'directory', path: source }, to: 'sites/a', origin: imported }, f.ctx)).rejects.toThrow(/unreadable/)
    } finally {
      chmodSync(join(source, 'b.html'), 0o644)
    }
    // Storage writes all of it or none of it.
    expect(existsSync(join(f.root, 'sites', 'a'))).toBe(false)
  })

  it('copies the tree without the left-out names and writes the marker', async () => {
    const f = await fixture()
    const source = tree({ 'index.html': 'home', ...JUNK })
    const r = await agentFace.put({ kind: 'place', from: { kind: 'directory', path: source }, to: 'sites/a', origin: imported }, f.ctx)
    expect(r).toMatchObject({ outcome: 'accepted', path: 'sites/a', copied: true, fingerprint: sha(`index.html\0${sha('home')}\n`) })
    expect(f.read('sites/a/index.html')).toBe('home')
    expect(JSON.parse(f.read(`sites/a/${BUNDLE_MARKER}`))).toEqual({ format: 1 })
    for (const junk of Object.keys(JUNK)) expect(existsSync(join(f.root, 'sites/a', junk)), junk).toBe(false)
    expect(readFileSync(join(source, '.git/HEAD'), 'utf8')).toBe('ref')
  })
})

describe('a bundle in the put table', () => {
  const reason = (r: PutResult | ArchiveResult) => (r.outcome === 'refused' ? r.reason : 'accepted')
  /** A library holding the bundle sites/a. */
  async function withSite() {
    const f = await fixture()
    for (const [path, content] of Object.entries({ [BUNDLE_MARKER]: '{"format":1}\n', 'index.html': '<h1>a</h1>', 'css/site.css': 'body{}' })) f.write(`sites/a/${path}`, content)
    return f
  }

  it('refuses a path inside a bundle to every verb; with no plugin to keep the old, a directory placed onto anything there, even the same content, and a file onto a bundle; every put onto what is neither file nor directory; a directory source holding the library; each target untouched, and a made origin may name a file inside a bundle', async () => {
    const f = await withSite()
    f.write('plain/mine.md', 'mine')
    f.write('file', 'a file')
    mkdirSync(join(f.root, 'pipes'))
    execFileSync('mkfifo', [join(f.root, 'pipes/p')])
    const from = { kind: 'file', path: outsideFile('p') } as const
    const dir = (files: Record<string, string>) => ({ kind: 'directory', path: tree(files) }) as const
    const place = (source: { kind: 'directory' | 'file'; path: string }, to: string) => () => agentFace.put({ kind: 'place', from: source, to, origin: imported }, f.ctx)
    const cells: [cell: string, run: () => Promise<PutResult | ArchiveResult>, reason: string][] = [
      ['register inside a bundle', () => agentFace.put({ kind: 'register', path: 'sites/a/index.html', origin: imported }, f.ctx), 'inside-bundle'],
      ['place inside a bundle', place(from, 'sites/a/page.html'), 'inside-bundle'],
      ['move from inside a bundle', () => agentFace.put({ kind: 'move', from: 'sites/a/index.html', to: 'moved.html' }, f.ctx), 'inside-bundle'],
      ['archive inside a bundle', () => agentFace.archive({ kind: 'archive', path: 'sites/a/index.html' }, f.ctx), 'inside-bundle'],
      ['a directory onto a bundle, the same content', place(dir({ 'index.html': '<h1>a</h1>', 'css/site.css': 'body{}' }), 'sites/a'), 'would-overwrite'],
      ['a directory onto a bundle, other content', place(dir({ 'index.html': '<h1>new</h1>' }), 'sites/a'), 'would-overwrite'],
      ['a directory onto a folder without the marker', place(dir({ 'index.html': 'x' }), 'plain'), 'would-overwrite'],
      ['a directory onto a file', place(dir({ 'index.html': 'x' }), 'file'), 'would-overwrite'],
      ['a file onto a bundle', place({ kind: 'file', path: outsideFile('n') }, 'sites/a'), 'would-overwrite'],
      ['register a pipe', () => agentFace.put({ kind: 'register', path: 'pipes/p', origin: imported }, f.ctx), 'no-such-file'],
      ['a directory onto a pipe', place(dir({ 'index.html': 'x' }), 'pipes/p'), 'would-overwrite'],
      ['a file onto a pipe', place({ kind: 'file', path: outsideFile('n') }, 'pipes/p'), 'would-overwrite'],
      ['a directory holding the library', place({ kind: 'directory', path: dirname(f.root) }, 'copy'), 'outside-library'],
    ]
    for (const [cell, run, want] of cells) expect(reason(await run()), cell).toBe(want)
    expect(readdirSync(join(f.root, 'sites/a')).sort()).toEqual([BUNDLE_MARKER, 'css', 'index.html'])
    expect(f.read('sites/a/index.html')).toBe('<h1>a</h1>')
    expect(readdirSync(join(f.root, 'plain'))).toEqual(['mine.md'])
    expect(f.read('file')).toBe('a file')
    const generated = { kind: 'generated' as const, from: ['sites/a/index.html'], outside: [] }
    expect(reason(await agentFace.put({ kind: 'place', from, to: 'review.md', origin: generated }, f.ctx))).toBe('accepted')
  })

  it('a bundle moves whole, is refused a move onto anything already there, gives its fingerprint only when its content is asked for, and is not taken back while a plain folder holds its path', async () => {
    const f = await withSite()
    f.write(`sites/b/${BUNDLE_MARKER}`, '{"format":1}\n')
    f.write('sites/b/index.html', 'b')
    f.write('taken.md', 't')
    for (const to of ['sites/b', 'taken.md']) expect(reason(await agentFace.put({ kind: 'move', from: 'sites/a', to }, f.ctx)), to).toBe('would-overwrite')
    expect(reason(await agentFace.put({ kind: 'move', from: 'sites/a', to: 'old/a' }, f.ctx))).toBe('accepted')
    expect(f.read('old/a/css/site.css')).toBe('body{}')
    expect(existsSync(join(f.root, 'sites/a'))).toBe(false)
    expect((await agentFace.inspect({ target: 'old/a' }, f.ctx)).file).toMatchObject({ kind: 'bundle', fingerprint: null })
    expect((await agentFace.inspect({ target: 'old/a', content: { file: null } }, f.ctx)).file?.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(reason(await agentFace.archive({ kind: 'archive', path: 'old/a' }, f.ctx))).toBe('accepted')
    f.write('old/a/other.md', 'o')
    expect(reason(await agentFace.archive({ kind: 'unarchive', path: 'old/a' }, f.ctx))).toBe('original-path-taken')
  })
})
