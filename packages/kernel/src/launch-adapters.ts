import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONTRACT, PLUGIN_NAME, pluginName, type Plugin, type ProvenanceArg, type ProvenanceOpenRule } from '@pneuma-base/sdk'
import { alone, exists, scratchName, writeAtomic } from './machine-files.js'
import { asRecord } from './provenance-rules.js'
import { tr } from './tr.js'

const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const root = (home: string, name: string) => join(home, 'plugins', '.launch-adapters', name)
const revision = (home: string, name: string, version: string) => join(root(home, name), 'versions', version)
const index = (home: string, name: string) => join(root(home, name), 'active.json')

export type AdapterState = { version: string; previous: string | null; pinned: boolean }

export async function adapterState(home: string, name: string): Promise<AdapterState | null> {
  if (!PLUGIN_NAME.test(name)) return null
  try {
    const data = asRecord(JSON.parse(await readFile(index(home, name), 'utf8')))
    const version = data?.version
    const previous = data?.previous
    if (typeof version !== 'string' || !VERSION.test(version) || (previous !== null && (typeof previous !== 'string' || !VERSION.test(previous)))) return null
    return { version, previous, pinned: data?.pinned === true }
  } catch {
    return null
  }
}

export async function installedLaunchAdapters(home: string): Promise<string[]> {
  const names = await readdir(join(home, 'plugins', '.launch-adapters')).catch(() => [])
  const states = await Promise.all(names.map(async (name) => (await adapterState(home, name)) === null ? null : name))
  return states.filter((name): name is string => name !== null)
}

export async function activeAdapterDir(home: string, name: string): Promise<string | null> {
  const state = await adapterState(home, name)
  return state === null ? null : revision(home, name, state.version)
}

async function save(home: string, name: string, state: AdapterState) {
  await writeAtomic(index(home, name), JSON.stringify(state) + '\n', root(home, name))
}

type Check = (dir: string) => Promise<string | null>

export async function installLaunchAdapter(home: string, name: string, version: string | undefined, source: string, check: Check): Promise<string | null> {
  if (!PLUGIN_NAME.test(name) || version === undefined || !VERSION.test(version)) return tr`打开规则插件需注明有效的版本。`
  const staged = await scratchName(root(home, name))
  try {
    await cp(source, staged, { recursive: true })
    if (!await exists(join(staged, 'package.json'))) await writeFile(join(staged, 'package.json'), '{ "type": "module" }\n')
    const problem = await check(staged)
    if (problem !== null) return problem
    return await alone(join(root(home, name), 'lock'), async () => {
      const state = await adapterState(home, name)
      if (state?.version === version) return tr`此版本的打开规则插件已安装。`
      if (state?.pinned) return tr`此打开规则插件已固定版本。`
      const saved = revision(home, name, version)
      if (await exists(saved)) {
        if (state !== null) return tr`此版本已存在。请回退或发布新版本。`
        await rm(saved, { recursive: true, force: true })
      }
      await mkdir(join(root(home, name), 'versions'), { recursive: true })
      await rename(staged, saved)
      await save(home, name, { version, previous: state?.version ?? null, pinned: false })
      return null
    })
  } finally {
    await rm(staged, { recursive: true, force: true })
  }
}

export async function changeLaunchAdapter(home: string, name: string, change: 'pin' | 'unpin' | 'rollback' | 'remove', version?: string): Promise<AdapterState | null> {
  if (!PLUGIN_NAME.test(name)) return null
  return alone(join(root(home, name), 'lock'), async () => {
    const state = await adapterState(home, name)
    if (state === null) return null
    if (change === 'remove') {
      await rm(index(home, name))
      return state
    }
    const selected = change === 'rollback' ? state.previous : version ?? state.version
    if (selected === null || !VERSION.test(selected) || !await exists(revision(home, name, selected))) return null
    const next = {
      version: selected,
      previous: selected === state.version ? state.previous : state.version,
      pinned: change === 'pin' || (change === 'rollback' && state.pinned),
    }
    await save(home, name, next)
    return next
  })
}

const NATIVE: ProvenanceArg = { slot: 'native-id' }
export const FRESH: readonly ProvenanceArg[] = ['--', { slot: 'prompt' }]
export const CLAUDE_RESUME: readonly ProvenanceArg[] = ['--resume', NATIVE]
export const CODEX_RESUME: readonly ProvenanceArg[] = ['resume', NATIVE]

function adapter(name: string, title: string, provenance: readonly ProvenanceOpenRule[]): Plugin {
  return { name: pluginName(name), contract: CONTRACT, title, version: '1.0.0', cognition: null, storage: [], statements: [], ownerCommands: [], provenance }
}

const CLAUDE = { schema: 1, namespace: 'claude-code/session', operation: 'resume-exact', idFormat: 'uuid' } as const
const CODEX = { schema: 1, namespace: 'codex/thread', operation: 'resume-exact', idFormat: 'uuid' } as const

export const defaultLaunchAdapters: ReadonlyMap<string, Plugin> = new Map([
  ['claude-code-opener', adapter('claude-code-opener', 'Claude Code', [
    { ...CLAUDE, target: 'cli', label: 'Claude Code CLI', launch: { kind: 'cli', program: 'claude', args: CLAUDE_RESUME, start: FRESH } },
    { ...CLAUDE, target: 'desktop', label: 'Claude Desktop', launch: { kind: 'desktop', client: 'claude-code' } },
  ])],
  ['codex-opener', adapter('codex-opener', 'Codex', [
    { ...CODEX, target: 'cli', label: 'Codex CLI', launch: { kind: 'cli', program: 'codex', args: CODEX_RESUME, start: FRESH } },
    { ...CODEX, target: 'desktop', label: 'Codex desktop', launch: { kind: 'desktop', client: 'codex' } },
  ])],
])

export function isLaunchOnlyPlugin(plugin: Plugin): boolean {
  return plugin.provenance !== undefined && plugin.cognition === null && plugin.storage.length === 0
    && plugin.statements.length === 0 && plugin.ownerCommands.length === 0 && !plugin.views?.length
    && !plugin.secrets?.length && Object.values(plugin).every((value) => typeof value !== 'function')
}

export const optionalLaunchAdapters: ReadonlyMap<string, Plugin> = new Map([
  ['cursor', adapter('cursor', 'Cursor CLI', [
    { schema: 1, target: 'cli', label: 'Cursor CLI', namespace: 'cursor/chat', operation: 'resume-exact', idFormat: 'uuid',
      launch: { kind: 'cli', program: 'agent', args: [{ slot: 'native-id', prefix: '--resume=' }], start: FRESH } },
  ])],
  ['orca', adapter('orca', 'Orca', [
    { ...CLAUDE, target: 'claude-code', label: 'Claude Code in Orca', launch: { kind: 'orca', agent: 'claude' } },
    { ...CODEX, target: 'codex', label: 'Codex in Orca', launch: { kind: 'orca', agent: 'codex' } },
  ])],
])

export async function bundledAdapter(home: string, name: string): Promise<string | null> {
  const plugin = optionalLaunchAdapters.get(name) ?? defaultLaunchAdapters.get(name)
  if (plugin === undefined) return null
  const dir = await scratchName(join(home, 'plugins', '.bundled'))
  await mkdir(dir, { mode: 0o700 })
  try {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'module' }))
    await writeFile(join(dir, 'index.js'), `export default ${JSON.stringify(plugin)}\n`)
    return dir
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}
