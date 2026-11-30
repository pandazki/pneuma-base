import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { once } from 'node:events'
import { expect, it } from 'vitest'
import { storageOf } from '../../kernel/dist/storage.js'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

function viewer(sb: Sandbox, library: string) {
  const child = sb.start(['view', library, '--port', '0', '--no-open'])
  let log = ''
  child.stdout.on('data', (chunk) => { log += chunk })
  child.stderr.on('data', (chunk) => { log += chunk })
  return {
    log: () => log,
    async stop() {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit')
        child.kill('SIGINT')
        await exited
      }
    },
  }
}

function website(workspace: string, stateDir: string, title: string) {
  const set = join(workspace, 'en')
  mkdirSync(set, { recursive: true })
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(join(stateDir, 'session.json'), JSON.stringify({ mode: 'webcraft', sessionName: 'First website', backendType: 'codex', createdAt: 1_790_000_000_000 }))
  writeFileSync(join(stateDir, 'viewer-state.json'), JSON.stringify({ contentSet: 'en', file: 'index.html' }))
  writeFileSync(join(set, 'manifest.json'), JSON.stringify({ title, pages: ['index.html'] }))
  writeFileSync(join(set, 'index.html'), 'first')
  return set
}

function projectSession(projectRoot: string, sessionId: string, title: string) {
  const workspace = join(projectRoot, '.pneuma/sessions', sessionId)
  const set = website(workspace, workspace, title)
  return { set, entry: { id: projectRoot + '::' + sessionId, kind: 'project', projectRoot, sessionId, mode: 'webcraft', backendType: 'codex' } }
}

function registered(sb: Sandbox) {
  const project = tempDir()
  const { set, entry } = projectSession(project, 'one', 'Coffee shop')
  mkdirSync(join(sb.home, '.pneuma'))
  writeFileSync(join(sb.home, '.pneuma/sessions.json'), JSON.stringify({
    projects: [{ root: project, name: 'Cafe' }], sessions: [entry],
  }))
  return { set, session: createHash('sha256').update(entry.id).digest('hex') }
}

it('adds a compact Codex action only after Skills records the actual thread', async () => {
  const sb = sandbox()
  const lib = join(tempDir(), 'library')
  sb.run(['init', lib])
  const fixture = registered(sb)
  const state = join(dirname(fixture.set), 'session.json')
  const info = JSON.parse(readFileSync(state, 'utf8'))
  const thread = 'a1741101-cac4-47e2-af09-d2a65f79435f'
  const item = 'Pneuma Skills/Cafe/Coffee shop.pneuma-skills'
  const server = viewer(sb, lib)
  try {
    const actions = (path = item) => sb.run(['show', 'item', '--path', path, '--library', lib, '--json']).json().blocks
      .find((block: { kind: string }) => block.kind === 'actions')?.actions ?? []
    const action = (target: string) => expect.objectContaining({ as: 'icon', call: expect.objectContaining({
      command: 'session resume', args: { positional: [], flags: { source: [expect.stringMatching(/^revision:/)], target: [target] } },
    }) })
    await expect.poll(() => actions(), { timeout: 8000 }).toContainEqual(action('pneuma-skills.desktop'))
    expect(actions()).not.toContainEqual(action('codex-desktop'))
    writeFileSync(state, JSON.stringify({ ...info, agentSessionId: thread }))
    await expect.poll(() => actions(), { timeout: 8000 }).toContainEqual(action('codex-desktop'))
    const provenance = sb.run(['inspect', item, '--library', lib, '--json']).json().provenance
    expect(provenance.references).toContainEqual({ namespace: 'codex/thread', id: thread })
    const copy = join(tempDir(), 'copy')
    cpSync(join(lib, item), copy, { recursive: true })
    const elsewhere = 'Reimported.pneuma-skills'
    sb.run(['put', copy, '--generated', '--to', elsewhere, '--library', lib, '--origin-ref',
      JSON.stringify({ namespace: 'codex/thread', id: '737a938d-6c73-47b0-9528-651b63492853' })])
    expect(actions(elsewhere)).not.toContainEqual(action('codex-desktop'))
    expect(actions(elsewhere)).not.toContainEqual(action('pneuma-skills.desktop'))
  } finally { await server.stop() }
})

it('the open library collects a Skills work, revises the same copy, and retains it when the source is removed', async () => {
  const sb = sandbox()
  const lib = join(tempDir(), 'library')
  expect(sb.run(['init', lib]).code).toBe(0)
  const config = join(lib, '.pneuma-base/config.json')
  // An already-existing standard library, from before the integration shipped.
  const old = JSON.parse(readFileSync(config, 'utf8'))
  old.plugins = ['ledger']
  delete old.knownDefaultPlugins
  writeFileSync(config, JSON.stringify(old))
  const fixture = registered(sb)
  const brief = join(dirname(fixture.set), '.pneuma/inbound-handoff.json')
  mkdirSync(dirname(brief), { recursive: true })
  writeFileSync(brief, JSON.stringify({ target_mode: 'webcraft', intent: 'Publish the menu' }))
  const server = viewer(sb, lib)
  const works = join(lib, 'Pneuma Skills')
  try {
    await expect.poll(() => readdirSync(works, { withFileTypes: true }).filter((entry) => entry.isDirectory()).length,
      { timeout: 12_000, message: server.log() }).toBe(1)
    const group = readdirSync(works)[0]!
    expect(group).toBe('Cafe')
    const bundles = () => readdirSync(join(works, group)).filter((name) => name.endsWith('.pneuma-skills'))
    await expect.poll(bundles).toHaveLength(1)
    const path = join('Pneuma Skills', group, bundles()[0]!)
    expect(path).toBe('Pneuma Skills/Cafe/Coffee shop.pneuma-skills')
    const page = join(lib, path, 'content/index.html')
    await expect.poll(() => readFileSync(page, 'utf8')).toBe('first')
    const metadata = JSON.parse(readFileSync(join(dirname(dirname(page)), 'work.json'), 'utf8'))
    expect(metadata).toMatchObject({ title: 'Coffee shop', mode: 'webcraft', backend: 'codex', project: 'Cafe', sessionKey: fixture.session })
    const inspect = () => sb.run(['--library', lib, 'inspect', path, '--json']).json().provenance
    expect(inspect()).toMatchObject({ actor: { name: 'codex' }, claims: [{ ref: { namespace: 'pneuma-skills/session', id: fixture.session + '.1790000000000' }, evidence: 'detected' }] })
    const first = inspect().creationId
    rmSync(brief) // The Skills agent consumes this brief after its first turn.
    writeFileSync(join(fixture.set, 'index.html'), 'second')
    await expect.poll(() => readFileSync(page, 'utf8'), { timeout: 8_000 }).toBe('second')
    expect(JSON.parse(readFileSync(join(lib, path, 'work.json'), 'utf8')).handoff.intent).toBe('Publish the menu')
    const second = inspect().creationId
    expect(second).not.toBe(first)
    writeFileSync(join(fixture.set, 'index.html'), 'second')
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(inspect().creationId).toBe(second)
    // Editing the collected copy directly preserves the owner's bytes and surfaces the conflict on Home.
    const notice = 'skills-collection-' + fixture.session
    const home = () => JSON.stringify(sb.run(['--library', lib, 'show', 'home', '--json']).json())
    writeFileSync(page, 'owner edit')
    writeFileSync(join(fixture.set, 'index.html'), 'incoming version')
    await expect.poll(home, { timeout: 8_000 }).toContain(notice)
    expect(readFileSync(page, 'utf8')).toBe('owner edit')
    writeFileSync(page, 'second')
    writeFileSync(join(fixture.set, 'index.html'), 'second')
    await expect.poll(home, { timeout: 8_000 }).not.toContain(notice)
    expect(inspect().creationId).toBe(second)
    const moved = 'Shelf/Cafe.pneuma-skills'
    expect(sb.run(['--library', lib, 'put', path, '--to', moved]).code).toBe(0)
    writeFileSync(join(fixture.set, 'index.html'), 'third')
    const movedPage = join(lib, moved, 'content/index.html')
    await expect.poll(() => readFileSync(movedPage, 'utf8'), { timeout: 8_000 }).toBe('third')
    // The new bytes are visible while put still holds the bundle to finish its plugin records.
    const store = storageOf(lib)
    await expect.poll(async () => (await store.look([{ place: moved, token: 'empty' }])).held, { timeout: 8_000 }).toEqual([])
    const archive = sb.run(['--library', lib, 'archive', moved, '--json'])
    expect(archive.json()).toMatchObject({ outcome: 'accepted', moved: true })
    writeFileSync(join(fixture.set, 'index.html'), 'fourth')
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(readFileSync(join(lib, '_archive', moved, 'content/index.html'), 'utf8')).toBe('third')
    expect(bundles()).toEqual([])
    rmSync(fixture.set, { recursive: true })
    expect(readFileSync(join(lib, '_archive', moved, 'content/index.html'), 'utf8')).toBe('third')
  } finally {
    await server.stop()
  }
}, 40_000)

it('groups sessions by project identity across display-name changes and keeps quick works separately', async () => {
  const sb = sandbox()
  const library = join(tempDir(), 'library')
  expect(sb.run(['init', library]).code).toBe(0)
  const left = tempDir()
  const right = tempDir()
  const quick = tempDir()
  const blocked = tempDir()
  const first = projectSession(left, 'one', 'Lunch menu').entry
  const other = projectSession(right, 'one', 'Spring menu').entry
  website(quick, join(quick, '.pneuma'), 'A quick idea')
  const registry = join(sb.home, '.pneuma/sessions.json')
  mkdirSync(dirname(registry))
  const sessions = [first, other, projectSession(blocked, 'owner', 'Keepsake').entry]
  const save = (name: string) => writeFileSync(registry, JSON.stringify({
    projects: [{ root: left, name }, { root: right, name: 'Cafe' }, { root: blocked, name: 'Existing' }],
    sessions: [...sessions, { id: quick + '::webcraft', kind: 'quick', mode: 'webcraft', workspace: quick }],
  }))
  save('Cafe')
  const parent = join(library, 'Pneuma Skills')
  mkdirSync(join(parent, 'EXISTING'), { recursive: true })
  writeFileSync(join(parent, 'EXISTING', 'mine.txt'), 'owner folder')
  const contents = (folder: string) => readdirSync(join(parent, folder)).sort()
  let server = viewer(sb, library)
  try {
    await expect.poll(() => readdirSync(parent).length, { timeout: 12_000 }).toBe(5)
    const names = readdirSync(parent).sort()
    expect(names).toContain('Cafe')
    expect(names).toContain('Quick Sessions')
    const otherProject = names.find(name => /^Cafe \([a-f0-9]{6}\)$/.test(name))!
    const displacedProject = names.find(name => /^Existing \([a-f0-9]{6}\)$/.test(name))!
    expect(contents('Cafe')).toEqual(['Lunch menu.pneuma-skills'])
    expect(contents(otherProject)).toEqual(['Spring menu.pneuma-skills'])
    expect(contents(displacedProject)).toEqual(['Keepsake.pneuma-skills'])
    expect(contents('EXISTING')).toEqual(['mine.txt'])
    await expect.poll(() => contents('Quick Sessions')).toEqual(['A quick idea.pneuma-skills'])
    await server.stop()
    writeFileSync(join(parent, 'Cafe', 'Mine.pneuma-skills'), 'owner work')
    sessions.push(projectSession(left, 'two', 'LUNCH MENU').entry, projectSession(left, 'three', 'mine').entry)
    save('Renamed cafe')
    server = viewer(sb, library)
    await expect.poll(() => contents('Cafe').length, { timeout: 12_000 }).toBe(4)
    const friendly = contents('Cafe')
    expect(friendly).toContain('Lunch menu.pneuma-skills')
    expect(friendly).toContainEqual(expect.stringMatching(/^LUNCH MENU \([a-f0-9]{6}\)\.pneuma-skills$/))
    expect(friendly).toContainEqual(expect.stringMatching(/^mine \([a-f0-9]{6}\)\.pneuma-skills$/))
    expect(readFileSync(join(parent, 'Cafe', 'Mine.pneuma-skills'), 'utf8')).toBe('owner work')
    expect(readdirSync(parent).sort()).toEqual(names)
    await server.stop()
    writeFileSync(join(left, '.pneuma/sessions/two/en/index.html'), 'revised')
    server = viewer(sb, library)
    const collided = friendly.find(f => f.startsWith('LUNCH MENU ('))!
    await expect.poll(() => readFileSync(join(parent, 'Cafe', collided, 'content/index.html'), 'utf8'), { timeout: 12_000 }).toBe('revised')
    expect(contents('Cafe')).toEqual(friendly)
  } finally { await server.stop() }
}, 35_000)

it('an explicit disable and a bare library stay opted out after reopening', async () => {
  const sb = sandbox()
  registered(sb)
  const lib = join(tempDir(), 'library')
  expect(sb.run(['init', lib]).code).toBe(0)
  expect(sb.run(['--library', lib, 'plugin', 'disable', 'pneuma-skills']).code).toBe(0)
  const bare = join(tempDir(), 'bare')
  expect(sb.run(['init', bare, '--bare']).code).toBe(0)
  for (const root of [lib, bare]) {
    const server = viewer(sb, root)
    try {
      await expect.poll(server.log, { timeout: 8_000 }).toContain('127.0.0.1')
      await new Promise((resolve) => setTimeout(resolve, 700))
      expect(readdirSync(root)).not.toContain('Pneuma Skills')
      expect(sb.run(['--library', root, 'plugin', 'list', '--json']).json().data.plugins.find((p: { name: string }) => p.name === 'pneuma-skills').enabled).toBe(false)
    } finally { await server.stop() }
  }
}, 20_000)

it('collects a newly referenced quick-session site after Skills records its output', async () => {
  const sb = sandbox()
  const root = tempDir()
  const library = join(tempDir(), 'library')
  const draft = join(root, 'autumn')
  mkdirSync(draft)
  mkdirSync(join(root, '.pneuma'))
  writeFileSync(join(root, '.pneuma/session.json'), JSON.stringify({ mode: 'webcraft' }))
  mkdirSync(join(sb.home, '.pneuma'))
  writeFileSync(join(sb.home, '.pneuma/sessions.json'), JSON.stringify([{ id: root + '::webcraft', workspace: root, mode: 'webcraft' }]))
  expect(sb.run(['init', library]).code).toBe(0)
  const server = viewer(sb, library)
  try {
    await expect.poll(server.log).toContain('127.0.0.1')
    await new Promise((resolve) => setTimeout(resolve, 800))
    writeFileSync(join(draft, 'article.html'), '<h1>Autumn</h1>')
    expect(readdirSync(library)).not.toContain('Pneuma Skills')
    writeFileSync(join(root, '.pneuma/history.json'), JSON.stringify([{ type: 'assistant', message: { content: [
      { type: 'tool_use', name: 'Write', fileRef: { kind: 'write', path: join(draft, 'article.html') } },
    ] } }]))
    const copies = join(library, 'Pneuma Skills', 'Quick Sessions')
    await expect.poll(() => readdirSync(copies).some(name => readFileSync(join(copies, name, 'content/article.html'), 'utf8').includes('Autumn')), { timeout: 8_000 }).toBe(true)
  } finally { await server.stop() }
})


it('rebuilds project site tabs from previously bound copies when a source session is no longer available', async () => {
  const sb = sandbox()
  const lib = join(tempDir(), 'library')
  const project = tempDir()
  const a = projectSession(project, 'a', 'Exhibition')
  const b = projectSession(project, 'b', 'Catalog')
  mkdirSync(join(sb.home, '.pneuma'))
  const registry = join(sb.home, '.pneuma/sessions.json')
  const save = (sessions: typeof a.entry[]) => writeFileSync(registry, JSON.stringify({ projects: [{ root: project, name: 'Studio' }], sessions }))
  save([a.entry, b.entry])
  expect(sb.run(['init', lib]).code).toBe(0)
  const index = storageOf(lib).records('pneuma-skills')
  const group = 'project/' + createHash('sha256').update(project).digest('hex')
  const siteCount = () => index.count('sites', 'group', group)
  let server = viewer(sb, lib)
  try {
    await expect.poll(siteCount, { timeout: 8_000 }).toBe(2)
    await server.stop()
    await index.reset()
    renameSync(dirname(b.set), join(tempDir(), 'offline'))
    save([a.entry])
    server = viewer(sb, lib)
    await expect.poll(siteCount, { timeout: 8_000 }).toBe(2)
    const shown = sb.run(['--library', lib, 'show', 'pneuma-skills.work', '--path', 'Pneuma Skills/Studio/Exhibition.pneuma-skills'])
    expect(shown.stdout).toContain('Catalog →')
  } finally {
    await server.stop()
  }
})
