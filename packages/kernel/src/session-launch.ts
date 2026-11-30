import { isAbsolute, join, relative, resolve } from 'node:path'
import type { PluginTable, ProvenanceArg, ProvenanceOpenRule } from '@pneuma-base/sdk'
import { directory, localLaunchSystem, removeTerminalHelper, terminalCall, terminalHelper, type Command, type LaunchSystem } from './launch-system.js'
import { launchPreferences, writeLaunchDefault } from './launch-preferences.js'
import { asRecord, provenanceRule, targetForRule, validOpenId } from './provenance-rules.js'
import { AGENT_PRODUCTS, homeOf, type Env } from './products.js'
import { tr } from './tr.js'
import { CLAUDE_RESUME, CODEX_RESUME, FRESH, defaultLaunchAdapters } from './launch-adapters.js'

const CLAUDE = 'claude-code/session'
const CODEX = 'codex/thread'
const CODEX_DESKTOP = 'com.openai.codex'
const CLAUDE_DESKTOP = 'com.anthropic.claudefordesktop'

export type LaunchIntent =
  | { kind: 'resume'; ref: { namespace: string; id: string; scope?: string }; cwd: string; machine?: string; providerHome?: string }
  | { kind: 'start'; cwd: string; prompt: string; workspace?: string }

export type LaunchContext = { home: string; env: Env; plugins: PluginTable; system?: LaunchSystem }
export type LaunchOption = { id: string; label: string; available: boolean; reason?: string; delivery?: 'send' | 'draft' }
export type LaunchReceipt = { status: 'dispatched' | 'draft' | 'confirmed' | 'uncertain' | 'unavailable'; target: string | null; reason?: string; operationId?: string }

type Target = { id: string; label: string; namespace: string } & (
  | { kind: 'cli'; program: string; resume: readonly ProvenanceArg[]; start?: readonly ProvenanceArg[]; format: ProvenanceOpenRule['idFormat']; official?: true }
  | { kind: 'codex-desktop' }
  | { kind: 'claude-desktop' }
  | { kind: 'orca'; agent: 'claude' | 'codex' }
  | { kind: 'url'; bundle: string; prefix: string; scopeQuery?: string; format: ProvenanceOpenRule['idFormat']; operation: ProvenanceOpenRule['operation'] }
)

function targets({ plugins }: LaunchContext): Target[] {
  const all: Target[] = []
  const catalog = new Map([...defaultLaunchAdapters, ...plugins])
  for (const plugin of catalog.values()) {
    for (const rule of plugin.provenance ?? []) {
      if (!provenanceRule(rule)) continue
      const { namespace, label, launch, idFormat: format, operation } = rule
      const id = targetForRule(plugin.name, rule)
      const entry = { id, label, namespace }
      if (all.some((target) => target.id === id)) continue
      switch (launch.kind) {
        case 'cli': {
          const official = defaultLaunchAdapters.has(plugin.name) && (id === 'codex-cli' || id === 'claude-code-cli')
          all.push({ ...entry, kind: 'cli', program: launch.program, resume: launch.args, start: launch.start, format, ...(official ? { official: true } : {}) })
          break
        }
        case 'url':
          all.push({ ...entry, kind: 'url', bundle: launch.bundle, prefix: launch.prefix, scopeQuery: launch.scopeQuery, format, operation })
          break
        case 'desktop':
          all.push({ ...entry, kind: launch.client === 'codex' ? 'codex-desktop' : 'claude-desktop' })
          break
        case 'orca':
          all.push({ ...entry, kind: 'orca', agent: launch.agent })
          break
      }
    }
  }
  return all
}

const isFresh = (target: Target) => target.kind === 'codex-desktop' || target.kind === 'orca' || (target.kind === 'cli' && target.start !== undefined)

export async function setLaunchDefault(ctx: LaunchContext, target: string | null, namespace?: string): Promise<void> {
  const eligible = targets(ctx).filter((entry) => namespace === undefined || entry.namespace === namespace)
  const orca = eligible.find((entry) => entry.kind === 'orca')
  const known = new Set(eligible.map((entry) => entry.id))
  if (orca !== undefined && namespace === undefined) known.add('orca')
  if (target === 'orca' && !known.has(target)) throw new Error(tr`请先安装 Orca 集成。`)
  await writeLaunchDefault(ctx.home, target, namespace, known)
}

type Plan =
  | { kind: 'terminal'; command: Command; overrides: Env }
  | { kind: 'open'; command: Command; draft: boolean }
  | { kind: 'orca-native'; command: Command }
  | { kind: 'orca-terminal'; command: Command; carrier: Command; overrides: Env }

type Candidate = { target: Target; plan: Plan } | { target: Target; reason: string }

const STALE_SESSION_KEYS = ['PNEUMA_BASE_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDECODE', 'CODEX_THREAD_ID', 'ANTIGRAVITY_CONVERSATION_ID', 'CURSOR_SESSION_ID']
const ORCA_KEYS = ['ORCA_CLI_COMMAND', 'ORCA_CLI_HANDOFF', 'ORCA_ENVIRONMENT', 'ORCA_PAIRING_CODE']
const unset = (keys: readonly string[]): Env => Object.fromEntries(keys.map((key) => [key, undefined]))
const planArgs = (args: readonly ProvenanceArg[], value: string): string[] => args.map((arg) => typeof arg === 'string' ? arg : (arg.prefix ?? '') + value)

type Profile = { key: 'CODEX_HOME' | 'CLAUDE_CONFIG_DIR'; active: string; defaultHome: string }
function profileOf(namespace: string, env: Env): Profile | null {
  const home = homeOf(env)
  if (namespace === CODEX) return { key: 'CODEX_HOME', active: resolve(home, env.CODEX_HOME ?? '.codex'), defaultHome: join(home, '.codex') }
  if (namespace === CLAUDE) return { key: 'CLAUDE_CONFIG_DIR', active: resolve(home, env.CLAUDE_CONFIG_DIR ?? '.claude'), defaultHome: join(home, '.claude') }
  return null
}

async function matchesProfile(input: Extract<LaunchIntent, { kind: 'resume' }>, profile: Profile | null, target: Target): Promise<boolean> {
  const scope = input.ref.scope
  if (profile === null) {
    return input.providerHome === undefined && (scope === undefined || (target.kind === 'url' && target.scopeQuery !== undefined && scope.length <= 512 && !scope.includes('\0')))
  }
  for (const requested of [input.providerHome, scope]) {
    if (requested === undefined || requested === profile.active) continue
    const actual = await directory(requested)
    if (actual === null || actual !== await directory(profile.active)) return false
  }
  return true
}

function requiresMacOpen(bundle: string, url: string, env: Env): Command {
  return { program: '/usr/bin/open', args: ['-b', bundle, url], env }
}

async function orcaWorkspace(system: LaunchSystem, program: string, cwd: string, workspace: string, env: Env): Promise<{ selector: string; root: string } | null> {
  const specified = await directory(workspace)
  if (specified === null) return null
  const base = ['--environment', 'local', '--json']
  const result = await system.query({ program, args: ['worktree', 'show', '--worktree', `path:${specified}`, ...base], cwd: specified, env })
  const found = result.outcome === 'ok' ? result : await system.query({ program, args: ['worktree', 'current', ...base], cwd: specified, env })
  const response = jsonRecord(found.stdout)
  const row = asRecord(asRecord(response?.result)?.worktree)
  const address = asRecord(row?.address)
  if (found.outcome !== 'ok' || response?.ok !== true || row?.hostId !== 'local' || address?.environment !== 'local' || typeof address.worktree !== 'string' || typeof row.path !== 'string') return null
  if (!/^(?:identity|id|folder):\S/.test(address.worktree)) return null
  const root = await directory(row.path)
  return root !== null && (within(root, specified) || within(root, cwd)) ? { selector: address.worktree, root } : null
}

function jsonRecord(text: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(text))
  } catch {
    return null
  }
}

function within(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path !== '..' && !path.startsWith('../') && !path.startsWith('..\\') && !isAbsolute(path)
}

async function claudeDesktopAvailable(program: string, env: Env, system: LaunchSystem): Promise<boolean> {
  if (system.platform !== 'darwin' || !await system.bundle(CLAUDE_DESKTOP, env)) return false
  const version = await system.query({ program, args: ['--version'], env })
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version.stdout)
  if (version.outcome !== 'ok' || match === null) return false
  const [major = 0, minor = 0, patch = 0] = match.slice(1).map(Number)
  return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 285)))
}

async function candidates(input: LaunchIntent, ctx: LaunchContext, only?: string): Promise<Candidate[]> {
  const system = ctx.system ?? localLaunchSystem
  const options = targets(ctx)
    .filter((target) => input.kind === 'resume' ? target.namespace === input.ref.namespace : isFresh(target))
    .filter((target) => only === undefined || target.id === only)
  const cwd = await directory(input.cwd)
  const cleared = input.kind === 'start' ? unset(STALE_SESSION_KEYS) : {}
  const env = { ...ctx.env, ...cleared }
  let localHistory: boolean | undefined
  let workspace: Promise<{ program: string; selector: string; root: string } | null> | undefined

  return Promise.all(options.map(async (target): Promise<Candidate> => {
    const no = (reason: string): Candidate => ({ target, reason })
    const ready = (plan: Plan): Candidate => ({ target, plan })
    const profile = profileOf(target.namespace, env)
    const isOpen = target.kind === 'url' && target.operation === 'open'
    if (input.kind === 'resume') {
      if (!await matchesProfile(input, profile, target)) return no(tr`原会话的账户不可用。`)
      const format = target.kind === 'cli' || target.kind === 'url' ? target.format : 'uuid'
      if (!validOpenId(input.ref.id, format)) return no(tr`这条来源没有确切的会话或任务标识。`)
      if (!isOpen && input.machine !== undefined && input.machine !== system.machine) {
        const product = AGENT_PRODUCTS.find(p => p.origin?.namespace === input.ref.namespace)
        localHistory ??= Boolean(product?.transcript?.(input.ref.id, { cwd: cwd ?? homeOf(env), env, home: homeOf(env) }))
        if (!localHistory) return no(tr`这段会话记录在另一台设备上。`)
      }
    } else if (input.prompt.includes('\0') || Buffer.byteLength(input.prompt) > 16_384) {
      return no(tr`启动提示过长或包含无效字符。`)
    }
    if (target.kind === 'url' && input.kind === 'resume') {
      if (system.platform !== 'darwin' || !await system.bundle(target.bundle, env)) return no(tr`本机无法使用该应用。`)
      const url = new URL(target.prefix + encodeURIComponent(input.ref.id))
      if (target.scopeQuery !== undefined && input.ref.scope !== undefined) url.searchParams.set(target.scopeQuery, input.ref.scope)
      return ready({ kind: 'open', command: requiresMacOpen(target.bundle, url.href, env), draft: false })
    }
    if (target.kind === 'codex-desktop') {
      if (profile !== null && profile.active !== profile.defaultHome) return no(tr`Codex 桌面端使用另一处会话存储。`)
      if (system.platform !== 'darwin' || !await system.bundle(CODEX_DESKTOP, env)) return no(tr`本机无法使用 Codex 桌面端。`)
      if (input.kind === 'resume') return ready({ kind: 'open', command: requiresMacOpen(CODEX_DESKTOP, `codex://threads/${input.ref.id}`, env), draft: false })
      if (cwd === null) return no(tr`工作目录不可用。`)
      const url = new URL('codex://new')
      url.searchParams.set('path', cwd)
      url.searchParams.set('prompt', input.prompt)
      if (url.href.length > 16_384) return no(tr`提示过长，Codex 桌面端链接无法传入。`)
      return ready({ kind: 'open', command: requiresMacOpen(CODEX_DESKTOP, url.href, env), draft: true })
    }
    if (cwd === null) return no(tr`工作目录不可用。`)
    // An explicit CLAUDE_CONFIG_DIR also relocates Claude's onboarding and account settings.
    const overrides = { ...cleared, ...(profile === null ? {} : { [profile.key]: env[profile.key] === undefined ? undefined : profile.active }) }
    if (target.kind === 'claude-desktop' && input.kind === 'resume') {
      if (profile !== null && profile.active !== profile.defaultHome) return no(tr`Claude Desktop 使用另一处会话存储。`)
      const program = await system.program('claude', env)
      if (program === null || !await claudeDesktopAvailable(program, env, system)) return no(tr`本机缺少 Claude Desktop 或支持此操作的 Claude Code CLI。`)
      if (!await system.bundle('com.apple.Terminal', env)) return no(tr`本机缺少支持的终端。`)
      // Claude rejects --desktop when stdout is redirected. The terminal also shows any transfer prompt.
      return ready({ kind: 'terminal', command: { program, cwd, args: ['--desktop', '--resume', input.ref.id], env }, overrides })
    }
    if (target.kind !== 'cli' && target.kind !== 'orca') return no(tr`该客户端不支持此次操作。`)
    const name = target.kind === 'orca' ? target.agent : target.program
    const program = await system.program(name, env)
    if (program === null) return no(tr`${name} 命令行不可用。`)
    const args = target.kind === 'cli' ? (input.kind === 'resume' ? target.resume : target.start ?? []) : (input.kind === 'resume' ? (name === 'claude' ? CLAUDE_RESUME : CODEX_RESUME) : FRESH)
    const command = { program, cwd, args: planArgs(args, input.kind === 'resume' ? input.ref.id : input.prompt), env: { ...env, ...overrides } }
    if (target.kind === 'cli') {
      const available = system.platform === 'darwin' ? await system.bundle('com.apple.Terminal', env)
        : system.platform === 'linux' && await system.program('x-terminal-emulator', env) !== null
      if (!available) return no(tr`本机缺少支持的终端。`)
      return ready({ kind: 'terminal', command, overrides })
    }
    const orcaEnv = { ...env, ...unset(ORCA_KEYS) }
    workspace ??= (async () => {
      const orca = await system.program('orca', orcaEnv)
      if (orca === null) return null
      const found = await orcaWorkspace(system, orca, cwd, input.kind === 'start' ? input.workspace ?? cwd : cwd, orcaEnv)
      return found === null ? null : { ...found, program: orca }
    })()
    const found = await workspace
    if (found === null) return no(tr`Orca 需要可确认的本机工作区。`)
    const base = ['--environment', 'local', '--worktree', found.selector, '--focus', '--json']
    if (input.kind === 'start' && found.root === cwd) {
      return ready({ kind: 'orca-native', command: { program: found.program, cwd: found.root, args: ['agent', 'launch', '--agent', target.agent, `--prompt=${input.prompt}`, ...base], env: orcaEnv } })
    }
    const carrier = { program: found.program, cwd: found.root, args: ['terminal', 'create', '--keep-open', ...base], env: orcaEnv }
    return ready({ kind: 'orca-terminal', command, carrier, overrides })
  }))
}

async function ordered(input: LaunchIntent, ctx: LaunchContext, only?: string): Promise<Candidate[]> {
  const [list, prefs] = await Promise.all([candidates(input, ctx, only), launchPreferences(ctx.home)])
  const rank = ({ target }: Candidate) => {
    if (prefs.harnesses[target.namespace] === target.id && input.kind === 'resume') return 0
    const globalOrca = prefs.global === 'orca' || (input.kind === 'resume' && (prefs.global === 'orca-codex' || prefs.global === 'orca-claude-code'))
    if (prefs.global === target.id || (globalOrca && target.kind === 'orca')) return 1
    return target.kind === 'cli' && target.official ? 2 : 3
  }
  return list.sort((left, right) => rank(left) - rank(right))
}

export async function launchOptions(input: LaunchIntent, ctx: LaunchContext): Promise<{ options: LaunchOption[]; selected: string | null }> {
  const choices = await ordered(input, ctx)
  const options = choices.map(({ target, ...result }): LaunchOption => ({
    id: target.id,
    label: target.label,
    available: 'plan' in result,
    ...('reason' in result ? { reason: result.reason } : {}),
    ...(input.kind === 'start' ? { delivery: target.kind === 'codex-desktop' ? 'draft' : 'send' } : {}),
  }))
  return { options, selected: options.find((option) => option.available)?.id ?? null }
}

async function execute(plan: Plan, target: string, ctx: LaunchContext): Promise<LaunchReceipt> {
  const system = ctx.system ?? localLaunchSystem
  const unavailable = (reason: string): LaunchReceipt => ({ status: 'unavailable', target, reason })
  let helper: string | undefined
  let command: Command
  if (plan.kind === 'terminal' || plan.kind === 'orca-terminal') {
    try {
      helper = await terminalHelper(ctx.home, plan.command, plan.overrides)
    } catch {
      return unavailable(tr`Pneuma Base 无法准备本机终端。`)
    }
    if (plan.kind === 'orca-terminal') {
      command = { ...plan.carrier, args: [...plan.carrier.args, '--command', terminalCall(helper)] }
    } else if (system.platform === 'darwin') {
      command = requiresMacOpen('com.apple.Terminal', helper, ctx.env)
    } else {
      const program = await system.program('x-terminal-emulator', ctx.env)
      if (program === null) {
        await removeTerminalHelper(helper).catch(() => undefined)
        return unavailable(tr`本机缺少支持的终端。`)
      }
      command = { program, args: ['-e', '/bin/sh', helper], env: ctx.env }
    }
  } else command = plan.command
  const spawn = plan.kind === 'terminal' && system.platform === 'linux' ? system.detach : system.run
  const result = await spawn(command).catch(() => ({ outcome: 'unknown' as const, stdout: '' }))
  if (result.outcome === 'not-started') {
    if (helper !== undefined) await removeTerminalHelper(helper).catch(() => undefined)
    return unavailable(tr`无法启动客户端。`)
  }
  const data = jsonRecord(result.stdout)
  const reported = asRecord(data?.result)
  if (result.outcome === 'unknown' || ((plan.kind === 'orca-native' || plan.kind === 'orca-terminal') && data?.ok !== true)) {
    const error = asRecord(data?.error)
    const details = asRecord(error?.data)
    const operationId = typeof details?.operationId === 'string' ? details.operationId : undefined
    return { status: 'uncertain', target, reason: tr`客户端没有确认打开结果。`, ...(operationId === undefined ? {} : { operationId }) }
  }
  if (plan.kind === 'open' && plan.draft) return { status: 'draft', target }
  if (plan.kind === 'orca-native' && typeof asRecord(reported?.outcome)?.kind === 'string') return { status: 'confirmed', target }
  return { status: 'dispatched', target }
}

export async function dispatchLaunch(input: LaunchIntent, ctx: LaunchContext, target?: string): Promise<LaunchReceipt> {
  try {
    const choices = await ordered(input, ctx, target)
    let last: LaunchReceipt = { status: 'unavailable', target: target ?? null, reason: tr`没有可用的兼容客户端。` }
    for (const choice of choices) {
      if ('reason' in choice) {
        if (last.target === null || target !== undefined) last = { status: 'unavailable', target: choice.target.id, reason: choice.reason }
        continue
      }
      last = await execute(choice.plan, choice.target.id, ctx)
      if (last.status !== 'unavailable') return last
    }
    return last
  } catch {
    return { status: 'unavailable', target: target ?? null, reason: tr`Pneuma Base 无法准备启动。` }
  }
}
