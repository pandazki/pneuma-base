import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CONTRACT, type PluginTable } from '@pneuma-base/sdk'
import { dispatchLaunch, launchOptions, setLaunchDefault, type LaunchContext, type LaunchIntent } from '../src/session-launch.js'
import { runLocal, terminalHelper, type Command, type LaunchSystem } from '../src/launch-system.js'
import { activeAdapterDir, bundledAdapter, changeLaunchAdapter, installLaunchAdapter } from '../src/launch-adapters.js'
import { loadDir, loadPlugins } from '../src/plugin-table.js'

const ID = '67c658ec-c74d-4498-a809-89ec301d2e14'
const SHELL = '/bin/sh'
const success = { outcome: 'ok' as const, stdout: '' }
let root: string
let cwd: string
let home: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'launch-fixture-')))
  cwd = join(root, "Owner's project")
  home = join(root, "Owner's registry")
  await mkdir(cwd)
})
afterEach(async () => rm(root, { recursive: true, force: true }))

function setup(options: { programs?: string[]; plugins?: PluginTable; run?: LaunchSystem['run']; local?: boolean } = {}) {
  const calls: Command[] = []
  const system: LaunchSystem = {
    platform: 'darwin', machine: 'this-machine',
    program: async (name) => (options.programs ?? ['claude', 'codex', 'orca', 'agent']).includes(name) ? join(root, name) : null,
    bundle: async () => true,
    query: async ({ program, args }) => program.endsWith('/claude') ? { ...success, stdout: '2.1.332 (Claude Code)' }
      : args[0] === 'worktree' ? { ...success, stdout: JSON.stringify({ ok: true, result: { worktree: { hostId: options.local === false ? 'ssh:abc' : 'local', path: cwd, address: { environment: 'local', worktree: 'folder:project' } } } }) }
        : success,
    run: async (command) => {
      calls.push(command)
      return options.run === undefined ? success : options.run(command)
    },
    detach: async (command) => {
      calls.push(command)
      return success
    },
  }
  const ctx: LaunchContext = { home, env: { HOME: root, CODEX_THREAD_ID: ID, PNEUMA_BASE_SESSION: 'old' }, plugins: options.plugins ?? new Map(), system }
  const resume: LaunchIntent = { kind: 'resume', ref: { namespace: 'codex/thread', id: ID }, cwd, machine: 'this-machine' }
  return { ctx, calls, resume }
}

async function bundled(name: 'orca' | 'cursor'): Promise<PluginTable> {
  const dir = await bundledAdapter(home, name)
  if (dir === null) throw new Error('expected a bundled adapter')
  const loaded = await loadDir(dir, name)
  if ('failed' in loaded) throw new Error(loaded.failed)
  expect(await installLaunchAdapter(home, name, loaded.version, dir, async () => null)).toBeNull()
  return loadPlugins(home, new Map())
}

describe('owner session launcher', () => {
  it('prefers the official CLI and keeps explicit selection local to the request', async () => {
    const { ctx, calls, resume } = setup()
    const visible = await launchOptions(resume, ctx)
    expect(visible.selected).toBe('codex-cli')
    expect(visible.options.map((entry) => entry.id)).toEqual(['codex-cli', 'codex-desktop'])
    expect(await dispatchLaunch(resume, ctx, 'codex-desktop')).toEqual({ status: 'dispatched', target: 'codex-desktop' })
    expect(calls[0]?.args).toEqual(['-b', 'com.openai.codex', `codex://threads/${ID}`])
    expect((await launchOptions(resume, ctx)).selected).toBe('codex-cli')
    await setLaunchDefault(ctx, 'codex-desktop', 'codex/thread')
    expect((await launchOptions(resume, ctx)).selected).toBe('codex-desktop')
  })

  it('resumes synced work only when an exact local copy is visible in the active profile', async () => {
    const { ctx, resume, calls } = setup()
    const imported = { ...resume, machine: 'old-machine' }
    expect((await launchOptions(imported, ctx)).selected).toBeNull()
    const day = join(root, '.codex/sessions/2026/11/30')
    await mkdir(day, { recursive: true })
    await writeFile(join(day, 'rollout-2026-11-30T10-00-00-' + ID + '.jsonl'), '')
    expect((await launchOptions(imported, ctx)).selected).toBe('codex-cli')
    expect(calls).toHaveLength(0)
  })

  it('offers a Claude Desktop exact resume and a Codex desktop draft', async () => {
    const { ctx, calls } = setup()
    const resume: LaunchIntent = { kind: 'resume', ref: { namespace: 'claude-code/session', id: ID }, cwd }
    await expect(dispatchLaunch(resume, ctx, 'claude-desktop')).resolves.toEqual({ status: 'dispatched', target: 'claude-desktop' })
    expect(calls[0]?.args.slice(0, 2)).toEqual(['-b', 'com.apple.Terminal'])
    expect(await readFile(calls[0]?.args[2] ?? '', 'utf8')).toContain(`'--desktop' '--resume' '${ID}'`)
    await expect(dispatchLaunch({ kind: 'start', cwd, prompt: 'Check & explain\nnext' }, ctx, 'codex-desktop')).resolves.toEqual({ status: 'draft', target: 'codex-desktop' })
    const url = new URL(calls[1]?.args[2] ?? '')
    expect(url.searchParams.get('path')).toBe(cwd)
    expect(url.searchParams.get('prompt')).toBe('Check & explain\nnext')
    expect(calls[1]?.env.CODEX_THREAD_ID).toBeUndefined()
  })

  it('allows fallback only before dispatch and locks an explicit choice', async () => {
    const fail = setup({ run: async () => ({ outcome: 'unknown', stdout: '' }) })
    expect(await dispatchLaunch(fail.resume, fail.ctx)).toMatchObject({ status: 'uncertain', target: 'codex-cli' })
    expect(fail.calls).toHaveLength(1)
    const missing = setup({ programs: [] })
    expect(await dispatchLaunch(missing.resume, missing.ctx, 'codex-cli')).toMatchObject({ status: 'unavailable', target: 'codex-cli' })
    expect(missing.calls).toEqual([])
    expect(await dispatchLaunch(missing.resume, missing.ctx)).toEqual({ status: 'dispatched', target: 'codex-desktop' })
    const absent = setup({ run: async ({ args }) => args[1] === 'com.apple.Terminal' ? { outcome: 'not-started', stdout: '' } : success })
    expect(await dispatchLaunch(absent.resume, absent.ctx)).toEqual({ status: 'dispatched', target: 'codex-desktop' })
    expect(absent.calls).toHaveLength(2)
  })

  it('rejects foreign machines, profiles, and non-exact IDs', async () => {
    const { ctx, calls, resume } = setup()
    if (resume.kind !== 'resume') throw new Error('resume expected')
    for (const input of [
      { ...resume, machine: 'different-machine' },
      { ...resume, ref: { ...resume.ref, scope: join(root, 'other-account') } },
      { ...resume, ref: { ...resume.ref, id: '--last' } },
    ]) expect(await dispatchLaunch(input, ctx)).toMatchObject({ status: 'unavailable' })
    expect(calls).toEqual([])
  })

  it('preserves Claude’s implicit profile and passes an explicitly configured profile to the new terminal', async () => {
    const { ctx, calls } = setup()
    const profile = join(root, 'custom-profile')
    await writeFile(join(root, 'claude'), '#!/bin/sh\nprintf "%s" "${CLAUDE_CONFIG_DIR-unset}"\n', { mode: 0o755 })
    const input: LaunchIntent = { kind: 'resume', cwd, ref: { namespace: 'claude-code/session', id: ID } }
    for (const custom of [undefined, profile]) {
      const env = { ...ctx.env, CLAUDE_CONFIG_DIR: custom }
      await dispatchLaunch(input, { ...ctx, env }, 'claude-code-cli')
      const helper = calls.at(-1)?.args.at(-1)
      expect(helper).toBeDefined()
      const result = await runLocal({ program: SHELL, args: [helper ?? ''], env: { PATH: '/bin:/usr/bin', CLAUDE_CONFIG_DIR: 'stale' } })
      expect(result).toEqual({ outcome: 'ok', stdout: custom ?? 'unset' })
    }
  })

  it('uses an opted-in Orca local workspace and preserves the explicit ID', async () => {
    const { ctx, resume, calls } = setup({ plugins: await bundled('orca') })
    expect((await launchOptions(resume, ctx)).selected).toBe('codex-cli')
    await setLaunchDefault(ctx, 'orca-codex')
    expect((await launchOptions(resume, ctx)).selected).toBe('orca-codex')
    expect((await launchOptions({ kind: 'resume', cwd, ref: { namespace: 'claude-code/session', id: ID } }, ctx)).selected).toBe('orca-claude-code')
    expect((await launchOptions({ kind: 'start', cwd, prompt: 'Start' }, ctx)).selected).toBe('orca-codex')
    ctx.system!.run = async (command) => {
      calls.push(command)
      return { ...success, stdout: '{"ok":true,"result":{"terminalId":"test-terminal"}}' }
    }
    expect(await dispatchLaunch(resume, ctx)).toEqual({ status: 'dispatched', target: 'orca-codex' })
    expect(calls[0]?.args.slice(0, -2)).toEqual(['terminal', 'create', '--keep-open', '--environment', 'local', '--worktree', 'folder:project', '--focus', '--json'])
    expect(calls[0]?.args.at(-1)).toMatch(/^\/bin\/sh /)
    const blockers = await readdir(join(home, 'launch', 'terminal'))
    expect(await readFile(join(home, 'launch', 'terminal', blockers[0] ?? '', 'launch.command'), 'utf8')).toContain(`'resume' '${ID}'`)
    const remote = setup({ plugins: ctx.plugins, local: false })
    expect(await dispatchLaunch(remote.resume, remote.ctx, 'orca-codex')).toMatchObject({ status: 'unavailable' })
    expect(remote.calls).toHaveLength(0)
  })

  it('starts a fresh Orca agent once and carries an out-of-workspace handoff in a local terminal', async () => {
    const { ctx, calls } = setup({ plugins: await bundled('orca'), run: async () => ({ ...success, stdout: '{"ok":true,"result":{"outcome":{"kind":"terminal"}}}' }) })
    expect(await dispatchLaunch({ kind: 'start', cwd, prompt: 'Draft an outline' }, ctx, 'orca-codex')).toEqual({ status: 'confirmed', target: 'orca-codex' })
    expect(calls[0]?.args.slice(0, 5)).toEqual(['agent', 'launch', '--agent', 'codex', '--prompt=Draft an outline'])
    expect(calls[0]?.env.PNEUMA_BASE_SESSION).toBeUndefined()
    const staged = join(root, 'staged')
    await mkdir(join(staged, 'context'), { recursive: true })
    await writeFile(join(staged, 'context', 'manifest.json'), '{"files":2}')
    await writeFile(join(root, 'codex'), '#!/bin/sh\ncat context/manifest.json\n', { mode: 0o755 })
    expect(await dispatchLaunch({ kind: 'start', cwd: staged, workspace: cwd, prompt: 'Read the handoff' }, ctx, 'orca-codex')).toEqual({ status: 'dispatched', target: 'orca-codex' })
    expect(calls[1]?.args.slice(0, 2)).toEqual(['terminal', 'create'])
    const launchedWith = calls[1]?.args.at(-1)
    expect(launchedWith).toBeDefined()
    await expect(runLocal({ program: SHELL, args: ['-c', launchedWith ?? 'exit 1'], cwd, env: { PATH: '/bin:/usr/bin' } })).resolves.toEqual({ outcome: 'ok', stdout: '{"files":2}' })
  })

  it('passes one literal prompt to one fake program and consumes the helper', async () => {
    const output = join(root, 'received')
    const sentinel = join(root, 'unexpected')
    const prompt = `-verify '$(touch "${sentinel}")'\nsecond line`
    const helper = await terminalHelper(home, { program: SHELL, args: ['-c', 'printf "%s|%s" "$1" "${PNEUMA_BASE_SESSION-unset}" > "$2"', '-', prompt, output], cwd, env: {} }, { PNEUMA_BASE_SESSION: undefined })
    const run = () => runLocal({ program: SHELL, args: [helper], env: { PNEUMA_BASE_SESSION: 'old', PATH: '/bin:/usr/bin' } })
    const results = await Promise.all([run(), run()])
    expect(results.filter((result) => result.outcome === 'ok')).toHaveLength(1)
    expect(await readFile(output, 'utf8')).toBe(`${prompt}|unset`)
    await expect(readFile(sentinel)).rejects.toThrow()
    await expect(readFile(helper)).rejects.toThrow()
  })

  it('reports an early CLI exit in the terminal without retrying it', async () => {
    const helper = await terminalHelper(home, { program: SHELL, args: ['-c', 'exit 12'], cwd, env: {} }, {})
    const result = await new Promise<{ code: string | number | undefined; stderr: string }>((resolve) => {
      execFile(SHELL, [helper], (error, _stdout, stderr) => resolve({ code: error?.code, stderr }))
    })
    expect(result.code).toBe(12)
    expect(result.stderr).toContain('会话客户端退出。请查看上方输出。 (12)')
  })
})

describe('independently installed adapter rules', () => {
  it('keeps Cursor opt-in and supports a pinned update and rollback', async () => {
    const { ctx } = setup()
    expect((await launchOptions({ kind: 'start', cwd, prompt: 'Start' }, ctx)).options.some(({ id }) => id === 'cursor-cli')).toBe(false)
    ctx.plugins = await bundled('cursor')
    expect((await launchOptions({ kind: 'start', cwd, prompt: 'Start' }, ctx)).options.some(({ id }) => id === 'cursor-cli')).toBe(true)
    const source = await activeAdapterDir(home, 'cursor')
    if (source === null) throw new Error('expected a Cursor adapter')
    expect(await changeLaunchAdapter(home, 'cursor', 'pin')).toMatchObject({ version: '1.0.0', pinned: true })
    const newer = join(root, 'new-version')
    await mkdir(newer)
    await writeFile(join(newer, 'index.js'), (await readFile(join(source, 'index.js'), 'utf8')).replace('"1.0.0"', '"1.1.0"'))
    expect(await installLaunchAdapter(home, 'cursor', '1.1.0', newer, async () => null)).not.toBeNull()
    expect(await changeLaunchAdapter(home, 'cursor', 'unpin')).toMatchObject({ pinned: false })
    expect(await installLaunchAdapter(home, 'cursor', '1.1.0', newer, async () => null)).toBeNull()
    expect((await loadPlugins(home, new Map())).get('cursor')?.version).toBe('1.1.0')
    expect(await changeLaunchAdapter(home, 'cursor', 'rollback')).toMatchObject({ version: '1.0.0' })
    expect((await loadPlugins(home, new Map())).get('cursor')?.version).toBe('1.0.0')
  })

  it('rejects executable provenance rules and opens a community work ID in a bound application', async () => {
    const dir = join(root, 'studio')
    await mkdir(dir)
    await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'module' }))
    const plugin = { name: 'studio', version: '1.0.0', contract: CONTRACT, cognition: null, storage: [], statements: [], ownerCommands: [] }
    const rule = { schema: 1, namespace: 'studio/job', target: 'job', label: 'Studio', operation: 'open', idFormat: 'token' }
    const write = (launch: unknown) => writeFile(join(dir, 'index.js'), `export default ${JSON.stringify({ ...plugin, provenance: [{ ...rule, launch }] })}\n`)
    await write({ kind: 'cli', program: 'bash', args: ['-c', { slot: 'native-id' }] })
    expect(await loadDir(dir, 'studio')).toHaveProperty('failed')
    await write({ kind: 'url', bundle: 'dev.art.Studio', prefix: 'studio://jobs/open/', scopeQuery: 'project' })
    const loaded = await loadDir(dir, 'studio')
    if ('failed' in loaded) throw new Error(loaded.failed)
    const { ctx, calls } = setup({ plugins: new Map([['studio', loaded]]) })
    expect(await dispatchLaunch({ kind: 'resume', ref: { namespace: 'studio/job', id: 'job:42', scope: 'team A & B' }, cwd }, ctx, 'studio.job')).toEqual({ status: 'dispatched', target: 'studio.job' })
    expect(calls[0]?.args).toEqual(['-b', 'dev.art.Studio', 'studio://jobs/open/job%3A42?project=team+A+%26+B'])
  })
})
