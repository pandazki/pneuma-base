import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { once } from 'node:events'
import type { Block, ListItem } from '@pneuma-base/sdk'
import { expect, it, vi } from 'vitest'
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

function setSource(sb: Sandbox, library: string, kind: 'project' | 'session' | 'future', enabled: boolean, id?: string) {
  const args = ['pneuma-skills', 'source', 'set', '--kind', kind, '--enabled', enabled ? 'on' : 'off']
  if (id) args.push('--id', id)
  const result = sb.run(['--library', library, ...args, '--json'])
  expect(result.code, result.stdout + result.stderr).toBe(0)
}

function sourceRows(sb: Sandbox, library: string, ...params: string[]) {
  const result = sb.run(['--library', library, 'show', 'pneuma-skills.sources', ...params, '--json'])
  expect(result.code, result.stdout + result.stderr).toBe(0)
  const lists = (blocks: Block[]): ListItem[] => blocks.flatMap(block =>
    block.kind === 'list' ? block.items : block.kind === 'section' ? lists(block.blocks) : [])
  return lists(result.json().blocks)
}

function sessionChoices(sb: Sandbox, library: string, ...params: string[]) {
  return sourceRows(sb, library, ...params).flatMap(row => {
    const call = row.toggle?.action.call
    if (call?.face !== 'owner') return []
    const { kind, id } = call.args.flags
    return Array.isArray(kind) && kind[0] === 'session' && Array.isArray(id) && id[0] ? [{ name: row.cell.text, id: id[0] }] : []
  })
}

function website(workspace: string, stateDir: string, title: string, createdAt = 1_790_000_000_000) {
  const set = join(workspace, 'en')
  mkdirSync(set, { recursive: true })
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(join(stateDir, 'session.json'), JSON.stringify({ mode: 'webcraft', sessionName: 'First website', backendType: 'codex', createdAt }))
  writeFileSync(join(stateDir, 'viewer-state.json'), JSON.stringify({ contentSet: 'en', file: 'index.html' }))
  writeFileSync(join(set, 'manifest.json'), JSON.stringify({ title, pages: ['index.html'] }))
  writeFileSync(join(set, 'index.html'), 'first')
  return set
}

function projectSession(projectRoot: string, sessionId: string, title: string, createdAt?: number) {
  const workspace = join(projectRoot, '.pneuma/sessions', sessionId)
  const set = website(workspace, workspace, title, createdAt)
  return { set, entry: { id: projectRoot + '::' + sessionId, kind: 'project', projectRoot, sessionId, mode: 'webcraft', backendType: 'codex' } }
}

function registered(sb: Sandbox) {
  const project = tempDir()
  const { set, entry } = projectSession(project, 'one', 'Coffee shop')
  mkdirSync(join(sb.home, '.pneuma'))
  writeFileSync(join(sb.home, '.pneuma/sessions.json'), JSON.stringify({
    projects: [{ root: project, name: 'Cafe' }], sessions: [entry],
  }))
  return { project, set, session: createHash('sha256').update(entry.id).digest('hex') }
}

it('adds a compact Codex action only after Skills records the actual thread', async () => {
  const sb = sandbox()
  const lib = join(tempDir(), 'library')
  sb.run(['init', lib])
  const fixture = registered(sb)
  setSource(sb, lib, 'project', true, fixture.project)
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
    await expect.poll(server.log).toContain('127.0.0.1')
    await new Promise(resolve => setTimeout(resolve, 800))
    expect(readdirSync(lib)).not.toContain('Pneuma Skills')
    setSource(sb, lib, 'project', true, fixture.project)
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
    const registeredRevision = (previous?: string) => vi.waitFor(() => {
      const origin = inspect()
      expect(origin?.creationId).toMatch(/\S/)
      expect(origin.creationId).not.toBe(previous)
      return origin
    }, { timeout: 8_000 })
    const firstOrigin = await registeredRevision()
    expect(firstOrigin).toMatchObject({ actor: { name: 'codex' }, claims: [{ ref: { namespace: 'pneuma-skills/session', id: fixture.session + '.1790000000000' }, evidence: 'detected' }] })
    const first = firstOrigin.creationId
    rmSync(brief) // The Skills agent consumes this brief after its first turn.
    writeFileSync(join(fixture.set, 'index.html'), 'second')
    await expect.poll(() => readFileSync(page, 'utf8'), { timeout: 8_000 }).toBe('second')
    expect(JSON.parse(readFileSync(join(lib, path, 'work.json'), 'utf8')).handoff.intent).toBe('Publish the menu')
    const second = (await registeredRevision(first)).creationId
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
  for (const root of [left, right, blocked]) setSource(sb, library, 'project', true, root)
  const [quickChoice] = sessionChoices(sb, library, '--group', 'quick')
  setSource(sb, library, 'session', true, quickChoice!.id)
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
  const [quick] = sessionChoices(sb, library, '--group', 'quick')
  setSource(sb, library, 'session', true, quick!.id)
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
  setSource(sb, lib, 'project', true, project)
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

it('imports a historical session on its own and only new generations after global opt-in', async () => {
  const sb = sandbox()
  const library = join(tempDir(), 'chosen')
  const otherLibrary = join(tempDir(), 'other')
  for (const path of [library, otherLibrary]) expect(sb.run(['init', path]).code).toBe(0)
  const project = tempDir()
  const registry = join(sb.home, '.pneuma/sessions.json')
  mkdirSync(dirname(registry))
  const old = Date.now() - 86_400_000
  const picked = projectSession(project, 'picked', 'Selected history', old)
  const metadata = join(dirname(picked.set), 'session.json')
  writeFileSync(metadata, JSON.stringify({ ...JSON.parse(readFileSync(metadata, 'utf8')), sessionName: 'One historic session' }))
  const entries = [projectSession(project, 'sibling', 'Unselected history', old).entry]
  const save = () => writeFileSync(registry, JSON.stringify({ projects: [{ root: project, name: 'Studio' }], sessions: entries }))
  save()
  const copies = join(library, 'Pneuma Skills/Studio')
  const workNames = () => readdirSync(copies).sort()
  const newSession = (id: string, title: string, birth = Date.now()) => {
    entries.push(projectSession(project, id, title, birth).entry)
    save()
  }
  let server = viewer(sb, library)
  const independent = viewer(sb, otherLibrary)
  try {
    await expect.poll(server.log).toContain('127.0.0.1')
    await expect.poll(independent.log).toContain('127.0.0.1')
    // The chosen session has fallen off Recents. Opening its project in the picker has no import effect.
    const choice = sessionChoices(sb, library, '--project', project).find(row => row.name === 'One historic session')
    expect(choice).toBeDefined()
    expect(readdirSync(library)).not.toContain('Pneuma Skills')
    setSource(sb, library, 'session', true, choice!.id)
    await expect.poll(workNames, { timeout: 12_000 }).toEqual(['Selected history.pneuma-skills'])
    setSource(sb, library, 'future', true)
    await server.stop()
    newSession('late-history', 'Discovered later', old)
    newSession('first-new', 'Created while closed')
    server = viewer(sb, library)
    const firstWindow = ['Created while closed.pneuma-skills', 'Selected history.pneuma-skills']
    await expect.poll(workNames, { timeout: 12_000 }).toEqual(firstWindow)
    setSource(sb, library, 'future', false)
    setSource(sb, library, 'session', false, choice!.id)
    await server.stop()
    newSession('while-off', 'Made while turned off')
    writeFileSync(join(picked.set, 'index.html'), 'new content after stopping')
    setSource(sb, library, 'future', true)
    newSession('second-new', 'Second window')
    server = viewer(sb, library)
    await expect.poll(workNames, { timeout: 12_000 }).toEqual([...firstWindow, 'Second window.pneuma-skills'].sort())
    expect(readFileSync(join(copies, 'Selected history.pneuma-skills/content/index.html'), 'utf8')).toBe('first')
    expect(readdirSync(otherLibrary)).not.toContain('Pneuma Skills')
  } finally {
    await server.stop()
    await independent.stop()
  }
}, 40_000)

it('browses and searches a ten-thousand-project registry without adding anything to the library', () => {
  const sb = sandbox()
  const library = join(tempDir(), 'library')
  sb.run(['init', library])
  const registry = join(sb.home, '.pneuma/sessions.json')
  const projects = Array.from({ length: 10_000 }, (_, i) => {
    const displayName = 'Workspace ' + String(i).padStart(5, '0')
    return { root: join(sb.home, displayName), displayName }
  })
  mkdirSync(dirname(registry))
  writeFileSync(registry, JSON.stringify({ projects, sessions: [] }))
  const first = sourceRows(sb, library).filter(row => row.cell.text.startsWith('Workspace '))
  expect(first.length).toBeGreaterThan(0)
  expect(first.length).toBeLessThanOrEqual(50)
  expect(first.every(row => row.toggle?.on === false)).toBe(true)
  const searched = sourceRows(sb, library, '--q', '09999').filter(row => row.cell.text.startsWith('Workspace '))
  expect(searched.map(row => row.cell.text)).toEqual(['Workspace 09999'])
  const inCodex = { env: { CODEX_THREAD_ID: '53dbfc07-f7ae-4196-8443-73a6d7a09e74' } }
  const agentView = sb.run(['--library', library, 'show', 'pneuma-skills.sources', '--json'], inCodex)
  expect(agentView.json()).toMatchObject({ outcome: 'refused', reason: 'agent-session' })
  const agentChange = sb.run(['--library', library, 'pneuma-skills', 'source', 'set', '--kind', 'future', '--enabled', 'on', '--json'], inCodex)
  expect(agentChange.json()).toMatchObject({ outcome: 'refused', reason: 'agent-session' })
  expect(readdirSync(library)).not.toContain('Pneuma Skills')
})
