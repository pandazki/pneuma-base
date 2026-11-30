import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { stageSkillsSession } from '../src/source.js'
import { listSkillsSessions } from '../src/catalog.js'

const roots: string[] = []
afterEach(async () => { for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true }) })
async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'base-skills-'))
  roots.push(home)
  const workspace = join(home, 'works')
  await mkdir(join(home, '.pneuma'))
  await mkdir(join(workspace, '.pneuma'), { recursive: true })
  return { home, workspace, stage: () => mkdtemp(join(home, 'stage-')) }
}
const json = (path: string, data: unknown) => writeFile(path, JSON.stringify(data))

// Skills persists assistant.message.content in history.json. Writes carry fileRef and
// image paths observed in tool results carry fileRefs. A read is context, not an output.
function assistant(...content: object[]) {
  return { type: 'assistant', message: { id: 'msg', role: 'assistant', content }, parent_tool_use_id: null }
}

function tool(kind: 'read' | 'write' | 'edit', path: string) {
  return { type: 'tool_use', id: 'call-' + path, name: { read: 'Read', write: 'Write', edit: 'Edit' }[kind],
    input: { file_path: path }, fileRef: { path, kind } }
}

function shadowGit(workspace: string) {
  const repo = join(workspace, '.pneuma/shadow.git')
  execFileSync('git', ['init', '--bare', '--quiet', repo])
  return (...args: string[]) => execFileSync('git', ['--git-dir=' + repo, '--work-tree=' + workspace,
    '-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd: workspace })
}

it('opens the exact registered session, separates its decks, copies their bytes and captures the supplied context', async () => {
  const { home, workspace, stage } = await fixture()
  const id = workspace + '::slide'
  await json(join(home, '.pneuma/sessions.json'), [{ id, workspace, mode: 'slide', sessionName: '演示' }])
  await json(join(workspace, '.pneuma/session.json'), { mode: 'slide', backendType: 'codex', description: 'Release', createdAt: 1000 })
  await json(join(workspace, '.pneuma/inbound-handoff.json'), { target_mode: 'slide', intent: 'Show progress', key_decisions: ['Two pages'] })
  await json(join(workspace, '.pneuma/viewer-state.json'), { contentSet: 'summer', file: 'slides/one.html' })
  await json(join(workspace, '.pneuma/history.json'), [assistant(tool('write', join(workspace, 'winter/manifest.json')))])
  for (const set of ['summer', 'winter', 'decoy']) {
    await mkdir(join(workspace, set, 'slides'), { recursive: true })
    await json(join(workspace, set, 'manifest.json'), { title: set, slides: [{ file: 'slides/one.html' }] })
    await writeFile(join(workspace, set, 'slides/one.html'), 'original')
    await symlink(home, join(workspace, set, 'linked'))
    await writeFile(join(workspace, set, '.env'), 'private')
  }
  await mkdir(join(workspace, 'unrelated'))
  await writeFile(join(workspace, 'unrelated/payroll.csv'), 'private')
  const [s] = await listSkillsSessions(home, null)
  expect(s!.sessionKey).toBe(createHash('sha256').update(id).digest('hex'))
  const works = await stageSkillsSession(s!, await stage())
  expect(works).toHaveLength(2)
  const [a, b] = works
  expect([a?.metadata.title, b?.metadata.title]).toEqual(['summer', 'winter'])
  expect(a?.metadata).toMatchObject({ sessionTitle: '演示', mode: 'slide', backend: 'codex', description: 'Release', handoff: { intent: 'Show progress', keyDecisions: ['Two pages'] }, files: ['manifest.json', 'slides/one.html'] })
  const again = await stageSkillsSession(s!, await stage())
  expect(again[0]!.fingerprint).toBe(a!.fingerprint)
  await writeFile(join(workspace, 'summer/slides/one.html'), 'revision')
  const changed = await stageSkillsSession(s!, await stage())
  expect(changed[0]!.key).toBe(a!.key)
  expect(changed[0]!.fingerprint).not.toBe(a!.fingerprint)
  expect(changed[1]!.fingerprint).toBe(b!.fingerprint)
  await json(join(workspace, '.pneuma/session.json'), { mode: 'slide', createdAt: 2000 })
  const recreated = await stageSkillsSession(s!, await stage())
  expect(recreated[0]!.key).not.toBe(a!.key)
  await rm(workspace, { recursive: true })
  expect(await readFile(join(a!.source, 'content/slides/one.html'), 'utf8')).toBe('original')
})

it('reads flat project sessions, retains custom output types, and never imports project state or the destination', async () => {
  const { home, workspace: projectRoot, stage } = await fixture()
  const sessionId = 'abc'
  const room = join(projectRoot, '.pneuma/sessions', sessionId)
  await mkdir(room, { recursive: true })
  await json(join(home, '.pneuma/sessions.json'), { projects: [{ root: projectRoot, displayName: 'Studio' }], sessions: [
    { kind: 'project', id: projectRoot + '::abc', projectRoot, sessionId, mode: 'custom' },
    { kind: 'project', id: 'invalid', projectRoot, sessionId: '../unrelated', mode: 'custom' },
  ] })
  await json(join(room, 'session.json'), { mode: 'custom' })
  await writeFile(join(room, 'mesh.custom'), 'data')
  await writeFile(join(room, 'render.png'), 'image')
  await writeFile(join(room, 'notes.private'), 'context only')
  const image = join(room, 'render.png')
  await json(join(room, 'history.json'), [
    { type: 'user_message', content: 'Build a mesh', timestamp: 1 },
    assistant(tool('write', join(room, 'mesh.custom')), tool('read', join(room, 'notes.private')),
      tool('write', join(room, 'my-library/elsewhere.txt')), tool('write', join(room, 'history.json')),
      { type: 'tool_result', tool_use_id: 'render', content: image, fileRefs: [{ path: image, kind: 'output' }] }),
  ])
  const destination = join(room, 'my-library')
  await mkdir(destination)
  await writeFile(join(destination, 'elsewhere.txt'), 'private')
  const sessions = await listSkillsSessions(home, projectRoot)
  expect(sessions).toHaveLength(1)
  const [work] = await stageSkillsSession(sessions[0]!, await stage(), { excludeRoot: destination })
  expect(work!.metadata).toMatchObject({ project: 'Studio', files: ['mesh.custom', 'render.png'] })
})

it('recovers custom-mode outputs in a shared quick workspace from checkpoint changes only', async () => {
  const { home, workspace, stage } = await fixture()
  await json(join(home, '.pneuma/sessions.json'), [{ id: workspace + '::custom', workspace, mode: 'custom' }])
  await json(join(workspace, '.pneuma/session.json'), { mode: 'custom' })
  const git = shadowGit(workspace)
  await writeFile(join(workspace, 'unrelated.private'), 'baseline')
  git('add', 'unrelated.private')
  git('commit', '-qm', 'initial')
  await writeFile(join(workspace, 'thing.custom'), 'created')
  git('add', 'thing.custom')
  git('commit', '-qm', 'turn-1')
  const [s] = await listSkillsSessions(home, null)
  const [work] = await stageSkillsSession(s!, await stage())
  expect(work!.metadata.files).toEqual(['thing.custom'])
})

it('recovers a project session that has fallen out of Recent Sessions, preserving each document and its local figures', async () => {
  const { home, workspace: physicalRoot, stage } = await fixture()
  // A registry and its history may use different spellings of one path (e.g. /var and /private/var on macOS).
  const projectRoot = join(home, 'studio')
  await symlink(physicalRoot, projectRoot, 'dir')
  const workspace = join(projectRoot, '.pneuma/sessions/older')
  await mkdir(join(workspace, 'notes/figures'), { recursive: true })
  await json(join(home, '.pneuma/sessions.json'), { projects: [{ root: projectRoot }], sessions: [] })
  await json(join(workspace, 'session.json'), { mode: 'doc' })
  await json(join(workspace, 'history.json'), [
    { type: 'user_message', content: '<pneuma:env/>', timestamp: 1 },
    { type: 'user_message', content: '<viewer-context>hidden</viewer-context>Make a spec', timestamp: 2 },
    assistant(tool('write', join(workspace, 'notes/spec.md')), tool('edit', join(await realpath(workspace), 'notes/second.md'))),
  ])
  await mkdir(join(workspace, 'other-library/.pneuma-base'), { recursive: true })
  await writeFile(join(workspace, 'other-library/private.md'), 'private')
  await writeFile(join(workspace, 'notes/spec.md'), '![figure](figures/hello%20world.png) [runtime](../history.json) [other library](../other-library/private.md)')
  await writeFile(join(workspace, 'notes/second.md'), '# second')
  await writeFile(join(workspace, 'notes/unrelated.md'), 'not identified by Skills')
  await writeFile(join(workspace, 'notes/figures/hello world.png'), 'figure')
  const [s] = await listSkillsSessions(home, projectRoot)
  expect(s!.sessionKey).toBe(createHash('sha256').update(projectRoot + '::older').digest('hex'))
  const works = await stageSkillsSession(s!, await stage())
  expect(works.map(w => w.metadata.entryFile)).toEqual(['notes/second.md', 'notes/spec.md'])
  expect(works[1]!.metadata).toMatchObject({ description: 'Make a spec', files: ['notes/figures/hello world.png', 'notes/spec.md'] })
})

it('retains all 5,001 animation frames as a standard archive while its preview stays directly playable', async () => {
  const { home, workspace, stage } = await fixture()
  await json(join(home, '.pneuma/sessions.json'), [{ id: workspace + '::sprite', workspace, mode: 'sprite' }])
  await json(join(workspace, '.pneuma/session.json'), { mode: 'sprite' })
  const assets = Array.from({ length: 5001 }, (_, i) => ({ id: 'frame-' + i, type: 'image', uri: 'motions/walk/frames/' + i + '.png' }))
  await json(join(workspace, 'project.json'), {
    $schema: 'pneuma-craft/project/v1', title: 'Walk',
    assets: [...assets, { id: 'preview', type: 'image', uri: 'motions/walk/preview.gif' }],
  })
  await json(join(workspace, '.pneuma/history.json'), [assistant(tool('edit', join(workspace, 'project.json')))])
  const frames = join(workspace, 'motions/walk/frames')
  await mkdir(frames, { recursive: true })
  await writeFile(join(workspace, 'motions/walk/preview.gif'), 'export')
  for (let from = 0; from < 5001; from += 100) {
    await Promise.all(Array.from({ length: Math.min(100, 5001 - from) }, (_, j) =>
      writeFile(join(frames, String(from + j) + '.png'), 'frame-' + (from + j))))
  }
  const [session] = await listSkillsSessions(home, null)
  const [work] = await stageSkillsSession(session!, await stage())
  expect(work!.metadata.archive).toEqual({ file: 'originals.tar', files: 5003 })
  expect(work!.metadata.files).toEqual(['motions/walk/preview.gif', 'project.json'])
  expect(execFileSync('tar', ['-xOf', join(work!.source, 'originals.tar'), './motions/walk/frames/5000.png'], { encoding: 'utf8' })).toBe('frame-5000')
  const [again] = await stageSkillsSession(session!, await stage())
  expect(again!.fingerprint).toBe(work!.fingerprint)
})

it('keeps the diagram source and its rendered companion in the same quick-session item', async () => {
  const { home, workspace, stage } = await fixture()
  await json(join(home, '.pneuma/sessions.json'), [{ id: workspace + '::draw', workspace, mode: 'draw' }])
  await json(join(workspace, '.pneuma/session.json'), { mode: 'draw' })
  await json(join(workspace, '.pneuma/viewer-state.json'), { file: 'map.excalidraw' })
  await json(join(workspace, 'map.excalidraw'), {})
  await writeFile(join(workspace, 'map.svg'), '<svg/>')
  const [session] = await listSkillsSessions(home, null)
  const [work] = await stageSkillsSession(session!, await stage())
  expect(work!.metadata).toMatchObject({ entryFile: 'map.excalidraw', files: ['map.excalidraw', 'map.svg'] })
})

it('leaves an initial seed alone and collects a direct edit to a recorded file before the next checkpoint', async () => {
  const { home, workspace, stage } = await fixture()
  await json(join(home, '.pneuma/sessions.json'), [{ id: workspace + '::doc', workspace, mode: 'doc' }])
  await json(join(workspace, '.pneuma/session.json'), { mode: 'doc' })
  await json(join(workspace, '.pneuma/viewer-state.json'), { file: 'draft.md' })
  await writeFile(join(workspace, 'draft.md'), '# Seed')
  await writeFile(join(workspace, 'unused.md'), '# Another seed')
  const git = shadowGit(workspace)
  const image = join(workspace, 'sample.png')
  await writeFile(image, 'initial image')
  git('add', 'draft.md', 'unused.md', 'sample.png')
  git('commit', '-qm', 'initial')
  // A tool can surface an existing image in its output without changing that file.
  await json(join(workspace, '.pneuma/history.json'), [assistant(tool('read', join(workspace, 'draft.md')),
    { type: 'tool_result', tool_use_id: 'preview-seed', content: image, fileRefs: [{ path: image, kind: 'output' }] })])
  await writeFile(join(workspace, 'unrecorded.md'), 'pre-existing, outside the recorded work')
  const [session] = await listSkillsSessions(home, null)
  expect(await stageSkillsSession(session!, await stage())).toEqual([])
  await writeFile(join(workspace, 'draft.md'), '# First human edit')
  const works = await stageSkillsSession(session!, await stage())
  expect(works.map(work => work.metadata.files)).toEqual([['draft.md']])
  expect(await readFile(join(works[0]!.source, 'content/draft.md'), 'utf8')).toBe('# First human edit')
})

it('skips internal modes, hidden and borrowed sessions, and an empty deck beside a populated decoy', async () => {
  const { home, workspace, stage } = await fixture()
  const cases = [
    { name: 'internal', mode: 'slide', internal: true },
    { name: 'borrow', mode: 'slide', borrow: { borrowId: 'brw-1', hostSessionId: 'host', role: 'borrow-target' } },
    { name: 'evolution', mode: 'evolve' }, { name: 'project evolution', mode: 'project-evolve' },
    { name: 'tidy', mode: 'project-tidy' }, { name: 'onboard', mode: 'project-onboard' },
    { name: 'empty', mode: 'slide' }, { name: 'zero bytes', mode: 'slide' },
  ]
  const sessions = []
  for (const item of cases) {
    const room = join(workspace, item.name)
    const state = join(room, '.pneuma')
    await mkdir(state, { recursive: true })
    await json(join(state, 'session.json'), item)
    await mkdir(join(room, 'deck'))
    const slides = item.name === 'zero bytes' ? [{ file: 'page.html' }] : []
    await json(join(room, 'deck/manifest.json'), { title: 'Draft', slides })
    if (slides.length) await writeFile(join(room, 'deck/page.html'), '')
    await json(join(state, 'viewer-state.json'), { contentSet: 'deck', file: slides[0]?.file ?? 'manifest.json' })
    await mkdir(join(room, 'unrelated'))
    await json(join(room, 'unrelated/manifest.json'), { title: 'Another deck', slides: [{ file: 'page.html' }] })
    await writeFile(join(room, 'unrelated/page.html'), '<h1>Private</h1>')
    // Even an explicitly recorded output of an internal or borrowed session stays out of Base.
    if (item.name !== 'empty' && item.name !== 'zero bytes') await json(join(state, 'history.json'), [assistant(tool('edit', join(room, 'unrelated/page.html')))])
    sessions.push({ kind: 'quick', id: room + '::' + item.mode, workspace: room, mode: item.mode })
  }
  await json(join(home, '.pneuma/sessions.json'), { projects: [], sessions })
  const listed = await listSkillsSessions(home, null)
  expect(listed.some(session => session.workspace === join(workspace, 'empty'))).toBe(true)
  expect(listed.every(session => session.mode === 'slide')).toBe(true)
  const works = []
  for (const session of listed) works.push(...await stageSkillsSession(session, await stage()))
  expect(works).toEqual([])
})

it('collects a large export named by the Skills size-cap block and skips ordinary Git exclusions', async () => {
  const { home, workspace, stage } = await fixture()
  await json(join(home, '.pneuma/sessions.json'), [{ id: workspace + '::custom', workspace, mode: 'custom' }])
  await json(join(workspace, '.pneuma/session.json'), { mode: 'custom' })
  const git = shadowGit(workspace)
  await writeFile(join(workspace, 'seed.txt'), 'initial')
  git('add', 'seed.txt')
  git('commit', '-qm', 'initial')
  await writeFile(join(workspace, 'render.mp4'), 'video bytes')
  await writeFile(join(workspace, 'ignored.mp4'), 'other bytes')
  await writeFile(join(workspace, '.pneuma/shadow.git/info/exclude'),
    '/ignored.mp4\n# >>> pneuma:oversized\n/render.mp4\n# <<< pneuma:oversized\n')
  const [session] = await listSkillsSessions(home, null)
  const works = await stageSkillsSession(session!, await stage())
  expect(works.map(work => work.metadata.files)).toEqual([['render.mp4']])
  expect(await readFile(join(works[0]!.source, 'content/render.mp4'), 'utf8')).toBe('video bytes')
})

it('keeps a first-turn slide design outline before there are any slides', async () => {
  const { home, workspace, stage } = await fixture()
  await json(join(home, '.pneuma/sessions.json'), [{ id: workspace + '::slide', workspace, mode: 'slide' }])
  await json(join(workspace, '.pneuma/session.json'), { mode: 'slide' })
  await writeFile(join(workspace, 'design_outline.md'), '# Three-slide pitch')
  await json(join(workspace, '.pneuma/history.json'), [assistant(tool('write', join(workspace, 'design_outline.md')))])
  const [session] = await listSkillsSessions(home, null)
  const works = await stageSkillsSession(session!, await stage())
  expect(works.map(work => work.metadata.files)).toEqual([['design_outline.md']])
})

it('retains cross-set URLs for a Kami page and its shared stylesheet without importing its sibling directory', async () => {
  const { home, workspace, stage } = await fixture()
  await json(join(home, '.pneuma/sessions.json'), [{ id: workspace + '::kami', workspace, mode: 'kami' }])
  await json(join(workspace, '.pneuma/session.json'), { mode: 'kami' })
  await json(join(workspace, '.pneuma/viewer-state.json'), { contentSet: 'spring', file: 'index.html' })
  await mkdir(join(workspace, 'spring'))
  await mkdir(join(workspace, '_shared'))
  await json(join(workspace, 'spring/manifest.json'), { title: 'Spring', pages: [{ file: 'index.html' }] })
  const html = '<link rel="stylesheet" href="../_shared/styles.css"><h1>Spring</h1>'
  await writeFile(join(workspace, 'spring/index.html'), html)
  await writeFile(join(workspace, '_shared/styles.css'), 'h1 { color: green }')
  await writeFile(join(workspace, '_shared/unreferenced.css'), 'private')
  const [session] = await listSkillsSessions(home, null)
  const works = await stageSkillsSession(session!, await stage())
  expect(works).toHaveLength(1)
  const work = works[0]!
  expect(work.metadata).toMatchObject({ title: 'Spring', contentSet: 'spring', contentRoot: 'spring', files: ['_shared/styles.css', 'spring/index.html', 'spring/manifest.json'] })
  expect(await readFile(join(work.source, 'content/spring/index.html'), 'utf8')).toBe(html)
  expect(await readFile(join(work.source, 'content/spring', '../_shared/styles.css'), 'utf8')).toBe('h1 { color: green }')
})

it.each(['webcraft', 'kami'])('attaches recorded product and design briefs to authored %s sites', async mode => {
  const { home, workspace, stage } = await fixture()
  await json(join(home, '.pneuma/sessions.json'), [{ id: workspace + '::' + mode, workspace, mode }])
  await json(join(workspace, '.pneuma/session.json'), { mode })
  await mkdir(join(workspace, 'sample'))
  await writeFile(join(workspace, 'sample/index.html'), '<h1>Untouched seed</h1>')
  const git = shadowGit(workspace)
  await json(join(workspace, 'manifest.json'), { title: 'Workspace', pages: [] })
  git('add', 'sample/index.html', 'manifest.json')
  git('commit', '-qm', 'initial')

  await writeFile(join(workspace, 'PRODUCT.md'), 'A gallery for graduates')
  await writeFile(join(workspace, 'DESIGN.md'), 'Unrecorded notes')
  git('add', 'PRODUCT.md')
  git('commit', '-qm', 'brief')
  const [session] = await listSkillsSessions(home, null)
  const capture = async () => stageSkillsSession(session!, await stage())
  await writeFile(join(workspace, '.pneuma/thumbnail.png'), 'native-cover')
  const before = await capture()
  expect(before[0]!.metadata.thumbnail).toBe('thumbnail.png')
  expect(await readFile(join(before[0]!.source, 'thumbnail.png'), 'utf8')).toBe('native-cover')
  expect(before.map(work => work.metadata.files)).toEqual([['PRODUCT.md', 'manifest.json']])

  const sites = ['catalog', 'exhibition-site']
  for (const site of sites) {
    await mkdir(join(workspace, site))
    await json(join(workspace, site, 'manifest.json'), { title: site, pages: [{ file: 'gallery.html' }] })
    await writeFile(join(workspace, site, 'gallery.html'), '<h1>' + site + '</h1>')
  }
  git('add', ...sites)
  git('commit', '-qm', 'pages')
  const works = await capture()
  expect(works.map(work => work.metadata.contentSet)).toEqual(sites)
  for (const work of works) {
    const site = work.metadata.contentSet!
    expect(work.metadata).toMatchObject({ title: site, contentRoot: site, files: ['PRODUCT.md', site + '/gallery.html', site + '/manifest.json'] })
    expect(await readFile(join(work.source, 'content/PRODUCT.md'), 'utf8')).toBe('A gallery for graduates')
    expect(await readFile(join(work.source, 'content', site, 'gallery.html'), 'utf8')).toBe('<h1>' + site + '</h1>')
  }

  await writeFile(join(workspace, 'DESIGN.md'), 'Use an editorial grid')
  await writeFile(join(workspace, 'press-release.pdf'), 'Independent deliverable')
  await json(join(workspace, '.pneuma/history.json'), [assistant(tool('write', 'DESIGN.md'), tool('write', 'press-release.pdf'))])
  const revised = await capture()
  const named = revised.filter(work => work.metadata.contentSet)
  expect(named.map(work => work.key)).toEqual(works.map(work => work.key))
  for (const work of named) {
    expect(work.metadata.files).toContain('PRODUCT.md')
    expect(await readFile(join(work.source, 'content/DESIGN.md'), 'utf8')).toBe('Use an editorial grid')
  }
  const independent = revised.filter(work => !work.metadata.contentSet)
  expect(independent.map(work => work.metadata.files)).toEqual([['manifest.json', 'press-release.pdf']])
})
