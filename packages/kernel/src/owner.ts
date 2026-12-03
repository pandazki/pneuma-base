import { homedir } from 'node:os'
import { basename } from 'node:path'
import { actDone } from './acts.js'
import { backfilling, backfillingLine } from './backfill.js'
import { makeAddress, resolveAddress } from './address.js'
import { addressForm, chooseProvider, officialProviders, recordLibrary, type Runnable } from './providers.js'
import { said, takenBy } from './claims.js'
import { newConfig, saveConfig, writeDescription } from './library.js'
import { refused } from './kernel-command.js'
import { KERNEL_COMMANDS, type Outcome } from './owner-commands.js'
import { checkArgs } from './params.js'
import { liesWithin, samePlace } from './paths.js'
import { performOwner, pluginContext } from './pipeline.js'
import { askLine } from './requests.js'
import { agentSign, ownerOnlyRefusal, type Env } from './session.js'
import { bindProvider, storageOf } from './storage.js'
import { usageOf, type Actor, type Context, type Instant, type OwnerAct, type OwnerArgs, type OwnerParams, type OwnerResult, type OwnerValues, type Plugin, type PluginName, type PluginTable, type Requested, type Session } from '@pneuma-base/sdk'
import { tr } from './tr.js'

/** Who acts, in which session, on this machine, with no library at hand: the context of a command that needs none. */
export type MachineContext = Omit<Context, 'library'> & { library: null }

/** What every owner command needs besides its own arguments. This machine's home is `ctx.home`. */
export type OwnerCall = {
  ctx: Context | MachineContext
  table: PluginTable
  env: Env
  viaGrant: boolean
  confirm: (question: string) => Promise<boolean>
  /**
   * A value the person gives besides the arguments, such as a credential: typed without echo, or
   * standard input; from the page, the call's `stdin`. Absent or null: none was given.
   */
  readSecret?: (question: string) => Promise<string | null>
  /** The call runs a request the owner approved: its operation's event carries it. */
  request?: Requested
}

/** An owner call with a library. */
export type LibraryCall = OwnerCall & { ctx: Context }

/**
 * An owner command as the owner face lists it, and who provides it. `machine`: it needs no library.
 * `readOnly`: it changes nothing. `askable`: an agent may ask the owner for it with `ask`. `act`: what
 * it does, as it declares it.
 */
export type OwnerCommandInfo = {
  name: string
  summary: string
  usage: string | null
  params: OwnerParams
  destructive: boolean
  ownerOnly: boolean
  readOnly: boolean
  askable: boolean
  machine: boolean
  by: PluginName | 'kernel'
  act?: OwnerAct
}

/**
 * How a command is gated: destructive ones lose data; owner-only ones decide for the owner, and may be
 * asked for unless `askable` is false. Read-only ones change nothing; setup ones configure plugins or targets.
 */
type Gate = { destructive: boolean; ownerOnly: boolean; readOnly?: boolean; setup?: boolean; askable?: false; act?: OwnerAct }

/**
 * What reads the value `params.secret` asks for, at most once a call: the person's answer to its hint,
 * less one final newline; null when empty, not given, or not asked for.
 */
function secretOf(params: OwnerParams, call: OwnerCall): () => Promise<string | null> {
  const { secret } = params
  let read: Promise<string | null> | undefined
  return () => {
    read ??= secret === undefined || call.readSecret === undefined ? Promise.resolve(null) : call.readSecret(tr`${secret.hint}（输入时不显示）：`).then((v) => (v ?? '').replace(/\r?\n$/, '') || null)
    return read
  }
}

const isAskable = (gate: Gate) => gate.ownerOnly && !gate.destructive && gate.askable !== false

/**
 * The one place owner commands pass through. In an agent session a destructive or owner-only
 * command is refused, naming what showed the session, and an agent refused one it may ask for is
 * given the line that asks; a call that does not fit the command's `params` is refused as `usage`; a
 * destructive one then needs a confirmation the person gives in person (K7). With a library, refused
 * or not, it ends at the pipeline's single exit; with none, there is no plugin to tell.
 */
async function gated(call: OwnerCall, name: string, gate: Gate, args: OwnerArgs, params: OwnerParams, body: (values: OwnerValues) => Promise<Outcome>): Promise<OwnerResult> {
  const decide = async (): Promise<Outcome> => {
    const sign = gate.destructive || gate.ownerOnly ? agentSign(call.env, call.viaGrant, call.ctx.actor) : null
    if (sign !== null) {
      const ask = isAskable(gate) && call.ctx.actor.kind === 'agent' ? askLine(call.ctx, name, args) : null
      const text = ownerOnlyRefusal(name, gate.destructive, sign, ask)
      return refused('agent-session', text)
    }
    const checked = checkArgs(name, params, args)
    if ('usage' in checked) return refused('usage', checked.usage)
    if (gate.destructive && !(await call.confirm(tr`「${name}」将丢失数据，且无法撤销。确认执行？`))) {
      return refused('not-confirmed', tr`未获当面确认，未执行任何操作。`)
    }
    return body(checked.values)
  }
  const ctx = call.ctx
  if (ctx.library === null) {
    const { answer, problems } = await decide()
    return { ...answer, problems: problems ?? [] }
  }
  const act = gate.act ? { act: actDone(gate.act, params, args) } : {}
  return performOwner(ctx, name, args, { destructive: gate.destructive, readOnly: gate.readOnly ?? false, setup: gate.setup ?? false, ...act, ...(call.request ? { request: call.request } : {}) }, decide)
}

/**
 * Makes the library at `address`, through the provider that answers its form here (the one named, or
 * the only one, the built-in first), and records on this machine which provider it uses. Only the owner
 * makes a library: `env` is the caller's environment (none from code the owner runs in-process).
 * Refused before anything is written, so a refused init has no library to send an event to.
 */
export async function initLibrary(
  address: string,
  opts: { plugins: string[]; table: PluginTable; actor: Actor; session: Session; home: string; env?: Env; provider?: string | null },
): Promise<OwnerResult> {
  const refuse = (reason: string, text: string): OwnerResult => ({ outcome: 'refused', reason, text, problems: [] })
  const sign = agentSign(opts.env ?? {}, false, opts.actor)
  if (sign !== null) return refuse('agent-session', ownerOnlyRefusal('init', false, sign))
  const unfit = addressForm(address) === 'path' ? unfitFolder(address, opts.home) : null
  if (unfit !== null) return refuse(unfit.reason, unfit.text)
  const provider = chooseProvider(opts.home, addressForm(address), opts.provider ?? null)
  if ('reason' in provider) return refuse(provider.reason, provider.text)
  if (await isLibrary(address, provider)) return refuse('already-a-library', tr`${address} 已是资料库`)
  const unknown = opts.plugins.filter((name) => !opts.table.has(name))
  if (unknown.length > 0) return refuse('unknown-plugin', tr`插件不存在：${unknown.join(tr`、`)}`)
  // As `plugin enable` would refuse each plugin after the first that claims a name an earlier one holds.
  const chosen = [...new Set(opts.plugins)].map((name) => opts.table.get(name) as Plugin)
  const clashes = chosen.flatMap((p, i) => takenBy(p, chosen.slice(0, i)).map((t) => ({ plugin: p.name, ...t })))
  if (clashes.length > 0) {
    const what = clashes.map((c) => tr`插件 ${c.plugin} 的${said(c.claim)}已属于插件 ${c.holder}`).join(tr`；`)
    const pairs = [...new Set(clashes.map((c) => tr`${c.holder} 和 ${c.plugin}`))].join(tr`、`)
    return refuse('name-taken', tr`未创建资料库：${what}。一个名称只能属于一个插件，${pairs} 只能选择其一。`)
  }
  const root = await makeAddress(address)
  bindProvider(root, provider)
  await recordLibrary(opts.home, root, provider.name)
  // Storage's part first (ARCHITECTURE.md「资料库」): its cache area, and the ignore rules declared at the root with the default names.
  await storageOf(root).init()
  const at = { actor: opts.actor, session: opts.session, home: opts.home, now: new Date().toISOString() as Instant }
  const { library, problems } = await saveConfig(root, { ...newConfig(opts.plugins as PluginName[]), knownDefaultPlugins: [...(opts.table.libraryDefaults ?? [])] }, opts.table, at)
  const ctx = { ...at, library }
  const flags = { ...(opts.plugins.length === 0 ? { bare: true as const } : {}), ...(opts.provider ? { provider: [opts.provider] } : {}) }
  const args: OwnerArgs = { positional: [library.root], flags }
  return performOwner(ctx, 'init', args, { destructive: false, readOnly: false, act: { kind: 'created', object: basename(library.root) } }, async () => ({
    answer: { outcome: 'done', text: initText(library.root, provider.name), data: { root: library.root, provider: provider.name } },
    problems,
  }))
}

/**
 * Why a folder cannot be a library, or null: `/`, the home folder, or one that holds this machine's
 * state directory `home`, whose records would share it and whose watcher would take in the machine's
 * and its other programs' files.
 */
function unfitFolder(dir: string, home: string): { reason: string; text: string } | null {
  if (samePlace(dir, '/')) return { reason: 'root-folder', text: tr`未创建资料库：/ 是根目录，其中有整个系统的文件和本机的状态目录 ${home}。` }
  if (samePlace(dir, homedir())) return { reason: 'home-folder', text: tr`未创建资料库：${dir} 是家目录，其中有本机的状态目录 ${home} 和其他程序的配置文件。` }
  if (liesWithin(home, dir)) return { reason: 'holds-machine-state', text: tr`未创建资料库：${dir} 中有本机的状态目录 ${home}，资料库的记录会与本机的状态混在一起。` }
  return null
}

/** What init answers: the provider by what the official list calls it, else by its name. */
function initText(root: string, provider: string): string {
  const summary = officialProviders().find((p) => p.name === provider)?.summary
  return summary === undefined
    ? tr`已将 ${root} 初始化为资料库，存储提供者为 ${provider}。资料库说明位于 PNEUMA-BASE.md。`
    : tr`已将 ${root} 初始化为资料库，存储提供者为${summary}。资料库说明位于 PNEUMA-BASE.md。`
}

/** Whether an address holds a library's declaration, readable or not, asked of the provider init would use: init never writes over one. */
async function isLibrary(address: string, provider: Runnable): Promise<boolean> {
  const root = await resolveAddress(address)
  if (root === null) return false
  bindProvider(root, provider)
  return (await storageOf(root).declaration.read()).token !== null
}

export const ownerFace = {
  /** The owner commands with these plugins enabled: the kernel's, then each plugin's in order. A name already taken is not listed again. */
  commands(plugins: readonly Plugin[]): OwnerCommandInfo[] {
    const kernel = KERNEL_COMMANDS.map((c): OwnerCommandInfo => ({
      name: c.name,
      summary: c.summary,
      usage: usageOf(c.params) || null,
      params: c.params,
      destructive: c.destructive,
      ownerOnly: c.ownerOnly,
      readOnly: c.readOnly ?? false,
      askable: isAskable(c),
      machine: c.scope === 'machine',
      by: 'kernel',
      ...(c.act ? { act: c.act } : {}),
    }))
    const own = plugins.flatMap((p) =>
      p.ownerCommands.map((c): OwnerCommandInfo => ({
        name: c.name,
        summary: c.summary,
        usage: usageOf(c.params) || null,
        params: c.params,
        destructive: c.destructive,
        ownerOnly: c.ownerOnly,
        readOnly: c.readOnly ?? false,
        askable: isAskable(c),
        machine: false,
        by: p.name,
        ...(c.act ? { act: c.act } : {}),
      })),
    )
    const all = [...kernel, ...own]
    return all.filter((c, i) => all.findIndex((d) => d.name === c.name) === i)
  },

  /**
   * Runs the owner command `name`, the kernel's or an enabled plugin's, through the gate. An
   * unknown name, or a command that needs a library called without one, is refused before any
   * operation begins, so it sends no event; a personal one sends none, a library at hand or not.
   */
  dispatch(call: OwnerCall, name: string, args: OwnerArgs): Promise<OwnerResult> {
    const refuse = (reason: string, text: string): Promise<OwnerResult> => Promise.resolve({ outcome: 'refused', reason, text, problems: [] })
    const kernel = KERNEL_COMMANDS.find((c) => c.name === name)
    const ctx = call.ctx
    if (kernel?.scope === 'machine') {
      const own: OwnerCall = kernel.personal ? { ...call, ctx: { ...ctx, library: null } } : call
      return gated(own, name, kernel, args, kernel.params, (values) => kernel.run(values, own))
    }
    if (ctx.library === null) {
      return kernel
        ? refuse('no-library', tr`「${name}」需用 @<授权名称> 或 --library <资料库目录> 指定资料库。`)
        : refuse('unknown-command', tr`所有者命令 ${name} 不存在。插件命令需用 @<授权名称> 或 --library <资料库目录> 指定资料库。`)
    }
    const bound: LibraryCall = { ...call, ctx }
    if (kernel) return gated(bound, name, kernel, args, kernel.params, (values) => kernel.run(values, bound))
    for (const plugin of ctx.library.plugins) {
      const command = plugin.ownerCommands.find((c) => c.name === name)
      if (!command) continue
      return gated(bound, name, command, args, command.params, async (values) => {
        const answer = await command.run({ ...args, values, secret: secretOf(command.params, call) }, pluginContext(ctx, plugin.name, { command: true }))
        // A configuration of the plugin's own may change what its paragraph of the description says.
        const problems = command.setup === true && answer.outcome === 'done' ? await writeDescription(ctx) : []
        // A plugin still backfilling says so in one line under each of its commands' answers.
        const behind = (await backfilling(ctx)).get(plugin.name)
        return { answer: behind === undefined ? answer : { ...answer, text: `${answer.text}\n${backfillingLine(behind)}` }, problems }
      })
    }
    return refuse('unknown-command', tr`所有者命令 ${name} 不存在`)
  },
}
