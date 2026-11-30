import nativeFs, { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { discoveryCursor, listSelectableSessions, listSkillsProjects, resolveSelectableSession, selectedSkillsSessions } from '../src/catalog.js'
import { readSelection, updateSelection } from '../src/preferences.js'

const temporary: string[] = []
afterEach(async () => { await Promise.all(temporary.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })
async function home() {
  const dir = await mkdtemp(join(tmpdir(), 'skills-select-'))
  temporary.push(dir)
  await mkdir(join(dir, '.pneuma'))
  return dir
}
const json = (path: string, data: unknown) => writeFile(path, JSON.stringify(data))
async function projectSession(root: string, name: string, birth: number) {
  const dir = join(root, '.pneuma/sessions', name)
  await mkdir(dir, { recursive: true })
  await json(join(dir, 'session.json'), { mode: 'doc', sessionName: name, createdAt: birth })
  return { kind: 'project', id: root + '::' + name, projectRoot: root, sessionId: name, mode: 'doc' }
}

it('touches no Skills registry before an owner chooses a source, including after dismissing setup', async () => {
  const dir = await home()
  await writeFile(join(dir, '.pneuma/sessions.json'), 'unreadable JSON')
  expect(await selectedSkillsSessions(dir, await readSelection(dir, 'one'))).toEqual([])
  const dismissed = await updateSelection(dir, 'one', { kind: 'dismiss' })
  expect(dismissed).toMatchObject({ configured: true, futureSince: null, sessions: [], projects: [] })
  expect(await selectedSkillsSessions(dir, dismissed)).toEqual([])
  expect((await readSelection(dir, 'two')).configured).toBe(false)
})

it('imports only selected generations, including a session evicted from Recents, and automatically follows chosen project roots', async () => {
  const dir = await home()
  const studio = join(dir, 'Studio')
  const play = join(dir, 'Play')
  const entry = await projectSession(studio, 'old', 1000)
  await projectSession(play, 'mine', 1100)
  await projectSession(play, 'unselected', 1200)
  const registry = join(dir, '.pneuma/sessions.json')
  await json(registry, { projects: [{ root: studio }, { root: play }], sessions: [entry] })
  const choice = (await listSelectableSessions(dir, play)).find(s => s.title === 'mine')!
  expect(await resolveSelectableSession(dir, choice.id)).toEqual(choice)
  await Promise.all([
    updateSelection(dir, 'lib', { kind: 'project', id: studio, enabled: true }),
    updateSelection(dir, 'lib', { kind: 'session', id: choice.id, title: choice.title, enabled: true }),
  ])
  const selection = await readSelection(dir, 'lib')
  const names = async () => (await selectedSkillsSessions(dir, selection)).map(s => s.sessionName).sort()
  expect(selection.sessionTitles[choice.id]).toBe('mine')
  expect(await names()).toEqual(['mine', 'old'])
  await projectSession(studio, 'later', 1300)
  expect(await names()).toEqual(['later', 'mine', 'old'])
  await projectSession(play, 'mine', 1400)
  expect(await resolveSelectableSession(dir, choice.id)).toBeNull()
  expect(await names()).toEqual(['later', 'old'])
  await json(registry, { projects: [{ root: studio, archived: true }, { root: play }], sessions: [entry] })
  expect(await listSkillsProjects(dir)).toEqual([{ id: play, title: 'Play' }])
  expect(await names()).toEqual([])
})

it('uses native creation time for future sessions across restarts and resets the cutoff only on re-enable', async () => {
  const dir = await home()
  const root = join(dir, 'discovered-later')
  const first = await updateSelection(dir, 'lib', { kind: 'future', enabled: true })
  const cutoff = Date.parse(first.futureSince!)
  expect((await updateSelection(dir, 'lib', { kind: 'future', enabled: true })).futureSince).toBe(first.futureSince)
  const old = await projectSession(root, 'older but accessed now', cutoff - 1)
  await projectSession(root, 'created while viewer closed', cutoff + 1)
  await json(join(dir, '.pneuma/sessions.json'), { projects: [{ root }], sessions: [{ ...old, lastAccessed: cutoff + 50 }] })
  expect((await selectedSkillsSessions(dir, await readSelection(dir, 'lib'))).map(s => s.sessionName)).toEqual(['created while viewer closed'])
  await updateSelection(dir, 'lib', { kind: 'future', enabled: false })
  expect(await selectedSkillsSessions(dir, await readSelection(dir, 'lib'))).toEqual([])
  const again = await updateSelection(dir, 'lib', { kind: 'future', enabled: true })
  expect(Date.parse(again.futureSince!)).toBeGreaterThan(cutoff + 1)
  expect(await selectedSkillsSessions(dir, again)).toEqual([])
})

it('pins an individual quick session to its original generation when the workspace is reused or leaves Recents', async () => {
  const dir = await home()
  const workspace = join(dir, 'quick')
  const state = join(workspace, '.pneuma')
  await mkdir(state, { recursive: true })
  const registry = join(dir, '.pneuma/sessions.json')
  await json(registry, [{ id: workspace + '::doc', workspace, mode: 'doc' }])
  await json(join(state, 'session.json'), { mode: 'doc', sessionName: 'My note' })
  const [picked] = await listSelectableSessions(dir, null)
  const rule = await updateSelection(dir, 'lib', { kind: 'session', id: picked!.id, enabled: true, title: picked!.title })
  await json(registry, [])
  expect(await resolveSelectableSession(dir, picked!.id)).toBeNull()
  expect(await selectedSkillsSessions(dir, rule)).toHaveLength(1)
  await json(join(state, 'session.json'), { mode: 'doc', createdAt: 3000, sessionName: 'Different work' })
  expect(await selectedSkillsSessions(dir, rule)).toEqual([])
})

it('shows native descriptions and creation times when older project sessions lack titles', async () => {
  const dir = await home()
  const root = join(dir, 'Studio')
  const sid = '44a9f37b-56ad-4fd4-8808-72a28b9d905a'
  await projectSession(root, sid, 2000)
  await json(join(dir, '.pneuma/sessions.json'), { projects: [{ root }], sessions: [] })
  const source = join(root, '.pneuma/sessions', sid, 'session.json')
  await json(source, { mode: 'webcraft', createdAt: 2000 })
  expect(await listSelectableSessions(dir, root)).toMatchObject([{ title: 'webcraft', mode: 'webcraft', birth: 2000 }])
  await json(source, { mode: 'webcraft', createdAt: 2000, description: 'Art exhibition catalogue' })
  expect(await listSelectableSessions(dir, root)).toMatchObject([{ title: 'Art exhibition catalogue', birth: 2000 }])
})

it('reads historical records once and picks up new and initially incomplete sessions outside Recents', async () => {
  const dir = await home()
  const roots = Array.from({ length: 8 }, (_, i) => join(dir, 'project-' + i))
  for (const root of roots) {
    await projectSession(root, 'old-a', 1000)
    await projectSession(root, 'old-b', 1000)
  }
  await json(join(dir, '.pneuma/sessions.json'), { projects: roots.map(root => ({ root })), sessions: [] })
  const pending = join(roots[0]!, '.pneuma/sessions/pending')
  await mkdir(pending)
  await writeFile(join(pending, 'session.json'), '{')
  const selection = await updateSelection(dir, 'lib', { kind: 'future', enabled: true })
  const birth = Date.parse(selection.futureSince!) + 1
  const cursor = discoveryCursor()
  const refresh = () => selectedSkillsSessions(dir, selection, undefined, cursor)
  const open = vi.spyOn(nativeFs, 'open')
  const list = vi.spyOn(nativeFs, 'readdir')
  syncBuiltinESMExports()
  const historyOpens = () => open.mock.calls.filter(([path]) => String(path).endsWith('/session.json')).length
  try {
    expect(await refresh()).toEqual([])
    expect(historyOpens()).toBe(17)
    expect(list).toHaveBeenCalledTimes(8)
    await json(join(pending, 'session.json'), { mode: 'doc', sessionName: 'Completed', createdAt: birth })
    open.mockClear(); list.mockClear()
    expect((await refresh()).map(s => s.sessionName)).toEqual(['Completed'])
    expect(historyOpens()).toBe(1)
    expect(list).not.toHaveBeenCalled()
    await projectSession(roots[1]!, 'born out of Recents', birth)
    open.mockClear(); list.mockClear()
    expect((await refresh()).map(s => s.sessionName).sort()).toEqual(['Completed', 'born out of Recents'])
    expect(list).toHaveBeenCalledTimes(1)
    expect(historyOpens()).toBe(4)
  } finally {
    open.mockRestore(); list.mockRestore(); syncBuiltinESMExports()
  }
})

it('uses the renamed title from the native registry without changing the identity of a selection', async () => {
  const dir = await home()
  const root = join(dir, 'Studio')
  const entry = await projectSession(root, 'original', 2000)
  const registry = join(dir, '.pneuma/sessions.json')
  await json(registry, { projects: [{ root }], sessions: [entry] })
  const [before] = await listSelectableSessions(dir, root)
  await json(registry, { projects: [{ root }], sessions: [{ ...entry, sessionName: '  Latest title  ' }] })
  expect(await resolveSelectableSession(dir, before!.id)).toMatchObject({ id: before!.id, title: 'Latest title' })
})

it('abandons a revoked discovery between native records and can retry its complete scope', async () => {
  const dir = await home()
  const root = join(dir, 'Studio')
  const selection = await updateSelection(dir, 'lib', { kind: 'future', enabled: true })
  const after = Date.parse(selection.futureSince!) + 1
  for (const name of ['one', 'two', 'three']) await projectSession(root, name, after)
  await json(join(dir, '.pneuma/sessions.json'), { projects: [{ root }], sessions: [] })
  const stop = new AbortController()
  const cursor = discoveryCursor()
  const read = nativeFs.open
  const open = vi.spyOn(nativeFs, 'open').mockImplementation((...args: Parameters<typeof read>) => {
    if (String(args[0]).endsWith('/session.json')) stop.abort()
    return read(...args)
  })
  syncBuiltinESMExports()
  try {
    await expect(selectedSkillsSessions(dir, selection, undefined, cursor, stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(open.mock.calls.filter(([path]) => String(path).endsWith('/session.json'))).toHaveLength(1)
  } finally {
    open.mockRestore()
    syncBuiltinESMExports()
  }
  expect(await selectedSkillsSessions(dir, selection, undefined, cursor)).toHaveLength(3)
})
