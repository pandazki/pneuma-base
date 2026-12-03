// K1, K9: the archive totalization table (ARCHITECTURE.md「归档」), one row per cell.
// The kernel distinguishes four states of a path: in neither area, only in the main area, only in
// _archive/, and in both. "已在归档区" in the architecture table splits into the last two.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentActor, agentFace, ownerFace, type ArchiveResult, type GrantId } from '../src/index.js'
import { fixture, type Fixture } from './support.js'

const fp8 = { new: '11507a0e', site: '6854e191' } // sha256('new'); the bundle holding only index.html 'same'
const MARKER = '{"format":1}\n'

function outcome(r: ArchiveResult) {
  return r.outcome === 'refused' ? r.reason : { from: r.from, to: r.to, moved: r.moved }
}

/** Reopens the fixture as an agent holding a grant on `area`. */
async function asGrantee(f: Fixture, area: string) {
  const r = await ownerFace.dispatch({ ctx: f.ctx, table: new Map(), env: {}, viaGrant: false, confirm: async () => false }, 'grant create', { positional: ['claude'], flags: { agent: ['claude-code'], area: [area] } })
  if (r.outcome !== 'done') throw new Error(r.text)
  await f.reopen(agentActor('claude-code', (r.data as { grant: { id: GrantId } }).grant.id))
}

/** A cell: the files before, the path asked about, the answer, and what each named path then holds (null: nothing there). */
type Cell = { cell: string; files: Record<string, string>; path: string; grant?: string; answer: string | { from: string; to: string; moved: boolean }; after?: Record<string, string | null> }

async function walk(kind: 'archive' | 'unarchive', cells: Cell[]) {
  for (const c of cells) {
    const f = await fixture()
    for (const [path, content] of Object.entries(c.files)) f.write(path, content)
    if (c.grant !== undefined) await asGrantee(f, c.grant)
    expect(outcome(await agentFace.archive({ kind, path: c.path }, f.ctx)), c.cell).toEqual(c.answer)
    for (const [path, content] of Object.entries(c.after ?? {})) {
      if (content === null) expect(existsSync(join(f.root, path)), `${c.cell}: ${path}`).toBe(false)
      else expect(f.read(path), `${c.cell}: ${path}`).toBe(content)
    }
  }
}

describe('archive', () => {
  it('answers each cell as the table says', async () => {
    await walk('archive', [
      { cell: 'path in neither area: refused, no such file', files: {}, path: 'a.md', answer: 'no-such-file' },
      { cell: 'path in the main area: moved into _archive/ under the same relative path', files: { 'd/a.md': 'a' }, path: 'd/a.md', answer: { from: 'd/a.md', to: '_archive/d/a.md', moved: true }, after: { '_archive/d/a.md': 'a', 'd/a.md': null } },
      {
        cell: 'archive already holds different content at that path: the newcomer gets the first eight of its fingerprint',
        files: { '_archive/a.md': 'old', 'a.md': 'new' },
        path: 'a.md',
        answer: { from: 'a.md', to: `_archive/a.${fp8.new}.md`, moved: true },
        after: { '_archive/a.md': 'old', [`_archive/a.${fp8.new}.md`]: 'new' },
      },
      { cell: 'archive already holds the same content at that path: moved, nothing lost', files: { '_archive/a.md': 'same', 'a.md': 'same' }, path: 'a.md', answer: { from: 'a.md', to: '_archive/a.md', moved: true }, after: { '_archive/a.md': 'same' } },
      {
        cell: 'archive already holds a directory item with the same content: the newcomer gets the first eight of its fingerprint, and each keeps what it does not count',
        files: { '_archive/site/.pneuma-item': MARKER, '_archive/site/index.html': 'same', '_archive/site/.git/HEAD': 'archived', 'site/.pneuma-item': MARKER, 'site/index.html': 'same', 'site/.git/HEAD': 'main' },
        path: 'site',
        answer: { from: 'site', to: `_archive/site.${fp8.site}`, moved: true },
        after: { '_archive/site/.git/HEAD': 'archived', '_archive/site/index.html': 'same', [`_archive/site.${fp8.site}/.git/HEAD`]: 'main', [`_archive/site.${fp8.site}/index.html`]: 'same' },
      },
      { cell: 'path only in _archive/: accepted, nothing moves', files: { '_archive/a.md': 'a' }, path: 'a.md', answer: { from: 'a.md', to: '_archive/a.md', moved: false }, after: { '_archive/a.md': 'a' } },
      { cell: 'path only in _archive/, asked by its archived path: the same', files: { '_archive/a.md': 'a' }, path: '_archive/a.md', answer: { from: 'a.md', to: '_archive/a.md', moved: false }, after: { '_archive/a.md': 'a' } },
      { cell: 'outside the library: refused', files: { 'a.md': 'a' }, path: '../a.md', answer: 'outside-library' },
      { cell: 'the description, a kernel file: refused', files: { 'a.md': 'a' }, path: 'PNEUMA-BASE.md', answer: 'outside-library' },
      { cell: 'the record area: refused', files: { 'a.md': 'a' }, path: '.pneuma-base/config.json', answer: 'outside-library' },
      { cell: 'outside the grant: refused', files: { 'a.md': 'a' }, path: 'a.md', grant: 'work', answer: 'outside-grant' },
    ])
  })
})

describe('unarchive', () => {
  it('answers each cell as the table says, and drops the folders it emptied in _archive/, only those', async () => {
    await walk('unarchive', [
      { cell: 'path in neither area: refused, no such file', files: {}, path: 'a.md', answer: 'no-such-file' },
      { cell: 'path only in the main area: accepted, nothing moves', files: { 'a.md': 'a' }, path: 'a.md', answer: { from: 'a.md', to: 'a.md', moved: false }, after: { 'a.md': 'a' } },
      { cell: 'path only in _archive/, original free: moved back', files: { '_archive/d/a.md': 'a' }, path: 'd/a.md', answer: { from: '_archive/d/a.md', to: 'd/a.md', moved: true }, after: { 'd/a.md': 'a', '_archive/d/a.md': null } },
      { cell: 'the archived path itself: accepted', files: { '_archive/a.md': 'a' }, path: '_archive/a.md', answer: { from: '_archive/a.md', to: 'a.md', moved: true } },
      { cell: 'path in both areas, original taken: refused, both untouched', files: { '_archive/a.md': 'old', 'a.md': 'current' }, path: 'a.md', answer: 'original-path-taken', after: { '_archive/a.md': 'old', 'a.md': 'current' } },
    ])

    const f = await fixture()
    f.write('_archive/x/y/a.md', 'a')
    f.write('_archive/x/b.md', 'b')
    expect(outcome(await agentFace.archive({ kind: 'unarchive', path: 'x/y/a.md' }, f.ctx))).toMatchObject({ moved: true })
    expect(existsSync(join(f.root, '_archive/x/y'))).toBe(false)
    expect(f.read('_archive/x/b.md')).toBe('b')
    expect(outcome(await agentFace.archive({ kind: 'unarchive', path: 'x/b.md' }, f.ctx))).toMatchObject({ moved: true })
    expect(existsSync(join(f.root, '_archive/x'))).toBe(false)
    expect(existsSync(join(f.root, '_archive'))).toBe(true)
  })
})
