// The plugin commands: in a library, enable, disable and backfill a plugin; on this machine, install,
// uninstall and list its plugins (ARCHITECTURE.md「补录」 and 「资料库外的插件与缓存」). Two lists,
// because the kernel's list, in the order help and the settings page show, has skill install and
// archive purge between them.
import { join } from 'node:path'
import { backfill, backfilledText } from './backfill.js'
import { pluginTitle, said, takenBy } from './claims.js'
import { command, done, refused, type KernelCommand } from './kernel-command.js'
import { saveConfig } from './library.js'
import { exists, typedDir } from './machine-files.js'
import { messageOf, pluginContext } from './pipeline.js'
import { installDir, loadDir, machineDirOf, machinePlugins, machinePluginsDir, uninstallDir, whyNotLoaded } from './plugin-table.js'
import { formOf, sentences, type Action, type Context, type Library, type Plugin, type PluginContext, type PluginName, type PluginProblem, type PluginTable } from '@pneuma-base/sdk'
import { tr } from './tr.js'
import { forgetProbes } from './probes.js'

export const PLUGIN = { name: 'plugin', hint: tr`插件名称`, required: true } as const
const DISABLE = { positional: [PLUGIN], flags: [{ name: 'force', hint: tr`强制停用`, kind: 'boolean' }] } as const

export const PLUGIN_LIBRARY_COMMANDS: readonly KernelCommand[] = [
  command({
    name: 'plugin enable',
    act: { kind: 'on', object: 'plugin' },
    summary: tr`在此资料库中启用插件`,
    params: { positional: [PLUGIN] },
    destructive: false,
    ownerOnly: true,
    setup: true,
    scope: 'library',
    async run({ plugin: name }, call) {
      const { library } = call.ctx
      if (library.config.plugins.includes(name as PluginName)) return done(tr`插件 ${name} 已启用。`)
      const plugin = call.table.get(name)
      if (!plugin) {
        const why = await whyNotLoaded(call.ctx.home, name)
        if (why !== null) return refused('plugin-failed-to-load', tr`插件 ${name} 加载失败：${why}`)
        return refused('unknown-plugin', tr`插件 ${name} 不存在。可用插件：${[...call.table.keys()].join(tr`、`) || tr`无`}`)
      }
      const taken = takenBy(plugin, library.plugins)
      if (taken.length > 0) {
        const holders = [...new Set(taken.map((t) => t.holder))].join(tr`、`)
        const what = taken.map((t) => tr`${said(t.claim)}已属于插件 ${t.holder}`).join(tr`；`)
        return refused('name-taken', tr`未启用插件 ${name}：${what}。一个名称只能属于一个插件；如需改用 ${name}，请先停用 ${holders}。`)
      }
      const { library: updated, problems: described } = await saveConfig(library.root, { ...library.config, plugins: [...library.config.plugins, name as PluginName] }, call.table, call.ctx)
      const enabled = updated.plugins.find((p) => p.name === name)
      const ctx = { ...call.ctx, library: updated }
      const heard = await hear(enabled, (p, pctx) => p.onAdd?.(pctx), ctx)
      const problems = [...heard.problems, ...(heard.answer ? heard.answer.problems.map((message) => ({ plugin: name as PluginName, message })) : [])]
      // A library in use: the plugin backfills what was registered before it, from the first page.
      const filled = await backfilled(ctx, enabled, 'fresh')
      const text = [tr`已启用插件「${pluginTitle(plugin)}」，资料库说明已重新生成。`, ...(filled.text === null ? [] : [filled.text])].join('\n')
      return done(text, filled.data, updated, [...described, ...problems, ...filled.problems])
    },
  }),
  command({
    name: 'plugin disable',
    act: { kind: 'off', object: 'plugin' },
    summary: tr`在此资料库中停用插件；插件的数据目录保留不变`,
    params: DISABLE,
    destructive: false,
    ownerOnly: true,
    setup: true,
    scope: 'library',
    /** Asks the plugin first; it may refuse, saying why. `--force` disables it all the same: the owner may always disable a plugin. */
    async run({ plugin: name, force }, call) {
      const { library } = call.ctx
      if (!library.config.plugins.includes(name as PluginName)) return refused('not-enabled', tr`此资料库未启用插件 ${name}`)
      const heard = await hear(library.plugins.find((p) => p.name === name), (p, pctx) => p.onRemove?.(pctx), call.ctx)
      const warning = heard.answer ? heard.answer.refuse : null
      if (warning !== null && !force) {
        const text = tr`插件 ${name} 未停用，插件提示：${warning}\n如需强制停用，运行 plugin disable ${name} --force。`
        const { call: forced } = formOf({ name: 'plugin disable', params: DISABLE }, { fixed: { plugin: name, force: true } })
        const offer: Action = { label: tr`仍然停用`, tone: 'danger', confirm: tr`插件 ${name} 提示：${warning}\n仍然停用？`, inputs: [], call: forced }
        return { answer: { outcome: 'refused', reason: 'plugin-refused', text, offer }, problems: heard.problems }
      }
      const { library: updated, problems: described } = await saveConfig(library.root, { ...library.config, plugins: library.config.plugins.filter((p) => p !== name) }, call.table, call.ctx)
      await forgetProbes(call.ctx, name)
      const disabled = library.plugins.find((p) => p.name === name)
      const said = tr`已停用插件「${disabled === undefined ? name : pluginTitle(disabled)}」，资料库说明已重新生成。插件的数据目录 .pneuma-base/${name}/ 保留不变。`
      const text = warning === null ? said : `${said}\n${tr`停用前的插件提示：${warning}`}`
      return done(text, undefined, updated, [...heard.problems, ...described])
    },
  }),
  command({
    name: 'plugin backfill',
    act: { kind: 'synced', object: 'plugin' },
    summary: tr`为插件补录启用前已登记的条目；中断后继续补录`,
    params: { positional: [PLUGIN] },
    destructive: false,
    ownerOnly: false,
    scope: 'library',
    async run({ plugin: name }, call) {
      const plugin = call.ctx.library.plugins.find((p) => p.name === name)
      if (!plugin) return refused('not-enabled', tr`此资料库未启用插件 ${name}`)
      if (!plugin.catchUp) return refused('nothing-to-backfill', tr`插件 ${name} 不跟踪已登记的条目，无需补录。`)
      const filled = await backfilled(call.ctx, plugin, 'resume')
      return done(filled.text ?? '', filled.data, undefined, filled.problems)
    },
  }),
]

export const PLUGIN_MACHINE_COMMANDS: readonly KernelCommand[] = [
  command({
    name: 'plugin install',
    act: { kind: 'installed', object: 'dir' },
    summary: tr`将插件目录安装到本机，替换同名插件`,
    params: { positional: [{ name: 'dir', hint: tr`插件目录`, required: true, pick: 'local-folder' }] },
    destructive: false,
    ownerOnly: true,
    setup: true,
    scope: 'machine',
    /** Loads the directory as the loader would, without touching the copy already installed, then copies it into place. */
    async run({ dir }, call) {
      const from = typedDir(dir, call.ctx.session.cwd)
      const loaded = await loadDir(from, null)
      if ('failed' in loaded) return refused('plugin-failed-to-load', tr`安装失败：${loaded.failed}`)
      const { name } = loaded
      const current = call.table.get(name)
      if (current && machineDirOf(current) === null) return refused('built-in-name', tr`安装失败：插件名称 ${name} 已被内置插件使用。请更换名称。`)
      const broken = !current && (await exists(join(machinePluginsDir(call.ctx.home), name)))
      await installDir(call.ctx.home, from, name)
      const installed = current
        ? tr`已将插件 ${named(loaded)} 安装到本机，替换原有版本 ${current.version ?? tr`（未注明版本）`}。`
        : broken
          ? tr`已将插件 ${named(loaded)} 安装到本机，替换原有的加载失败的插件。`
          : tr`已将插件 ${named(loaded)} 安装到本机。`
      const use = tr`在资料库中启用：pneuma-base plugin enable ${name} --library <资料库目录>。`
      return done(sentences(installed, use), { name, version: loaded.version ?? null, replaced: current?.version ?? null, dir: join(machinePluginsDir(call.ctx.home), name) })
    },
  }),
  command({
    name: 'plugin uninstall',
    act: { kind: 'uninstalled', object: 'plugin' },
    summary: tr`从本机卸载已安装的插件；资料库中的插件数据目录和插件密钥保留不变`,
    params: { positional: [PLUGIN] },
    destructive: false,
    ownerOnly: true,
    setup: true,
    scope: 'machine',
    async run({ plugin: name }, call) {
      const current = call.table.get(name)
      if (current && machineDirOf(current) === null) return refused('built-in', tr`${name} 是内置插件，无法卸载。在资料库中停用：pneuma-base plugin disable ${name} --library <资料库目录>。`)
      if (!(await machinePlugins(call.ctx.home)).includes(name)) {
        const installed = (await machinePlugins(call.ctx.home)).join(tr`、`) || tr`无`
        return refused('not-on-machine', tr`本机未安装插件 ${name}。已安装：${installed}`)
      }
      const library = call.ctx.library
      if (library?.config.plugins.includes(name as PluginName)) {
        return refused('still-enabled', tr`资料库 ${library.root} 仍启用插件 ${name}。请先运行 pneuma-base plugin disable ${name} --library ${library.root}，再卸载。`)
      }
      await uninstallDir(call.ctx.home, name)
      return done(tr`已从本机卸载插件 ${current ? named(current) : name}。本机其他启用该插件的资料库将报告其不可用；插件在资料库中的数据目录和在本机的密钥保留不变。`, { name })
    },
  }),
  command({
    name: 'plugin list',
    summary: tr`本机可用的插件：内置和已安装的插件，及其版本、契约、名称和说明；带 --library 时标出此资料库已启用的插件`,
    params: {},
    destructive: false,
    ownerOnly: false,
    readOnly: true,
    scope: 'machine',
    async run(_values, call) {
      const plugins = await machineListing(call.ctx.home, call.table, call.ctx.library)
      const lines = plugins.map((p) => {
        const state = p.failed !== null ? tr`加载失败：${p.failed}` : [tr`契约 ${p.contract}`, p.origin === 'built-in' ? tr`内置` : tr`已安装`, ...(p.enabled ? [tr`已启用`] : [])].join(' · ')
        const line = p.title === null ? p.summary : p.summary === null ? p.title : tr`${p.title}：${p.summary}`
        return [`${p.name} ${p.version ?? '—'}  ${state}`, ...[line, p.about].flatMap((l) => (l === null ? [] : [`    ${l}`]))].join('\n')
      })
      return done(lines.join('\n') || tr`本机暂无插件。`, { plugins })
    },
  }),
]

/** A plugin by name and version, as `pager 0.2.0`. */
const named = (p: Plugin) => (p.version === undefined ? tr`${p.name}（未注明版本）` : `${p.name} ${p.version}`)

type MachinePlugin = {
  name: string
  version: string | null
  contract: number | null
  /** The name a person says, its short line (else its cognition's title) and its whole text. */
  title: string | null
  summary: string | null
  about: string | null
  origin: 'built-in' | 'machine'
  /** Whether the library given has it enabled; null when none was given. */
  enabled: boolean | null
  /** Why a plugin in this machine's plugin directory did not load; null when it did. */
  failed: string | null
}

/** Every plugin this machine can install, built-in and installed, by name, with one that failed to load and why. */
async function machineListing(home: string, table: PluginTable, library: Library | null): Promise<MachinePlugin[]> {
  const names = [...new Set([...table.keys(), ...(await machinePlugins(home))])].sort()
  const out: MachinePlugin[] = []
  for (const name of names) {
    const p = table.get(name)
    const enabled = library === null ? null : library.config.plugins.includes(name as PluginName)
    if (!p) {
      out.push({ name, version: null, contract: null, title: null, summary: null, about: null, origin: 'machine', enabled, failed: (await whyNotLoaded(home, name)) ?? tr`加载失败` })
      continue
    }
    const summary = p.summary ?? p.cognition?.title ?? null
    out.push({ name, version: p.version ?? null, contract: p.contract, title: p.title ?? null, summary, about: p.about ?? null, origin: machineDirOf(p) === null ? 'built-in' : 'machine', enabled, failed: null })
  }
  return out
}

/** A plugin's backfill as a command answers it: one line, the counts, and the plugin's problem when its hook threw. */
async function backfilled(ctx: Context, plugin: Plugin | undefined, how: 'fresh' | 'resume'): Promise<{ text: string | null; data?: unknown; problems: PluginProblem[] }> {
  if (!plugin) return { text: null, problems: [] }
  try {
    const r = await backfill(ctx, plugin, how)
    if (r === null || (how === 'fresh' && r.nothing)) return { text: null, problems: [] }
    return { text: backfilledText(plugin.name, r, r.keeper), data: { catchUp: { done: r.done, total: r.total, finished: r.finished } }, problems: [] }
  } catch (error) {
    return { text: tr`${plugin.name} 补录启用前已登记的条目时出错；继续补录：pneuma-base plugin backfill ${plugin.name}`, problems: [{ plugin: plugin.name, message: messageOf(error) }] }
  }
}

/** One plugin's lifecycle hook, if it is enabled in this library and has it: what it answered, or the problem it threw (K8). */
async function hear<T>(plugin: Plugin | undefined, call: (p: Plugin, pctx: PluginContext) => Promise<T> | undefined, ctx: Context): Promise<{ answer: T | undefined; problems: PluginProblem[] }> {
  if (!plugin) return { answer: undefined, problems: [] }
  try {
    return { answer: await call(plugin, pluginContext(ctx, plugin.name)), problems: [] }
  } catch (error) {
    return { answer: undefined, problems: [{ plugin: plugin.name, message: messageOf(error) }] }
  }
}
