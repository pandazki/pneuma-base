// The plugin table of this machine: the built-in plugins, and the owner's own plugins in
// `<home>/plugins/<name>/`. ARCHITECTURE.md「资料库外的插件与缓存」.
import { createHash, randomBytes } from 'node:crypto'
import { cp, mkdir, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import * as nodeModule from 'node:module'
import { isAbsolute, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CONTRACT, FEED_ACTS, KERNEL_COMMAND_NAMES, PLUGIN_NAME, RESERVED_PLUGIN_NAMES, SECRET_NAME, type InputPick, type Plugin, type PluginTable } from '@pneuma-base/sdk'
import { exists, regularFile, replaceWith } from './machine-files.js'
import { tr } from './tr.js'
import { provenanceRule } from './provenance-rules.js'
import { activeAdapterDir, defaultLaunchAdapters, installedLaunchAdapters } from './launch-adapters.js'

/** The plugin contract versions this kernel runs. */
const SUPPORTED_CONTRACTS: readonly number[] = [CONTRACT]

/** Where the plugin standard says what a plugin written against contract 1 changes. */
const FROM_1 = tr`插件规范 PLUGINS.md 的「从第 1 版到第 2 版」一节`

/** Flags every command line call takes; no command declares one of these. */
const GLOBAL_FLAG_NAMES: readonly string[] = ['library', 'as', 'session', 'json', 'help']

export const machinePluginsDir = (home: string) => join(home, 'plugins')

/** The directory each plugin loaded from this machine's plugin directory came from. A built-in has none. */
const loadedFrom = new WeakMap<Plugin, string>()

/** Where on this machine the plugin was loaded from; null for a built-in one. */
export function machineDirOf(plugin: Plugin): string | null {
  return loadedFrom.get(plugin) ?? null
}

/**
 * The built-in plugins, then each plugin in `<home>/plugins/` whose `index.js` loads and default-exports
 * a plugin of the directory's name. A built-in name is never taken by one of these. One that fails to
 * load is left out, so a library that enabled it reports it as unavailable, with `whyNotLoaded`.
 * A plugin whose files changed since this process last loaded it is loaded afresh. A built-in plugin
 * passes the same check; one that does not is a fault of this pneuma-base, so it throws.
 */
export async function loadPlugins(home: string, builtins: PluginTable): Promise<PluginTable> {
  for (const [name, plugin] of builtins) checkBuiltin(name, plugin)
  const table = new Map([...defaultLaunchAdapters, ...builtins])
  for (const [name, adapter] of defaultLaunchAdapters) checkBuiltin(name, adapter)
  for (const name of await machinePlugins(home)) {
    if (builtins.has(name) || (defaultLaunchAdapters.has(name) && await activeAdapterDir(home, name) === null)) continue
    const loaded = await loadExternal(home, name)
    if (loaded !== null && !('failed' in loaded)) table.set(name, loaded)
  }
  return Object.assign(table, { libraryDefaults: builtins.libraryDefaults ?? [] })
}

/** The names of the plugin directories in this machine's plugin directory, sorted; temporary ones left out. */
export async function machinePlugins(home: string): Promise<string[]> {
  const dirs = (await readdir(machinePluginsDir(home)).catch(() => [])).filter((n) => PLUGIN_NAME.test(n))
  return [...new Set([...dirs, ...await installedLaunchAdapters(home)])].sort()
}

/** Why the plugin `name` in this machine's plugin directory did not load; null when it loads or is not there. */
export async function whyNotLoaded(home: string, name: string): Promise<string | null> {
  const loaded = await loadExternal(home, name)
  return loaded !== null && 'failed' in loaded ? loaded.failed : null
}

/** Built-in plugins this process already checked: they do not change while it runs. */
const checkedBuiltins = new WeakSet<Plugin>()

function checkBuiltin(name: string, plugin: Plugin): void {
  if (checkedBuiltins.has(plugin)) return
  const wrong = whatIsWrong(plugin, name)
  if (wrong.length > 0) throw new Error(tr`内置插件 ${name} 未通过插件校验：${wrong.join(tr`；`)}`)
  checkedBuiltins.add(plugin)
}

async function loadExternal(home: string, name: string): Promise<Plugin | { failed: string } | null> {
  if (!PLUGIN_NAME.test(name)) return null
  const dir = await activeAdapterDir(home, name) ?? join(machinePluginsDir(home), name)
  if (!(await exists(dir))) return null
  const loaded = await loadDir(dir, name)
  if (!('failed' in loaded)) loadedFrom.set(loaded, dir)
  return loaded
}

// ---- loading a directory as it is now ----

/** The query parameter that makes each version of a plugin directory a module graph of its own. */
const VERSION = 'pneuma-base-load'
/** The directory, as a file URL ending in '/', each version tag was given to. */
const versionRoots = new Map<string, string>()
let hooked = false

/**
 * Every module a versioned plugin module imports from inside the plugin's directory gets the same
 * version, so the whole directory loads afresh when any of its files changed, and a directory loaded
 * for checking never shares modules with another copy.
 */
function hookVersions(): void {
  if (hooked) return
  hooked = true
  // Node has registerHooks from 22.15; on one without it, only index.js itself loads afresh.
  const register = (nodeModule as Partial<typeof nodeModule>).registerHooks
  register?.({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context)
      const parent = context.parentURL
      if (parent === undefined || !parent.includes(VERSION) || resolved.url.includes('?')) return resolved
      const tag = new URL(parent).searchParams.get(VERSION)
      const root = tag === null ? undefined : versionRoots.get(tag)
      return root !== undefined && resolved.url.startsWith(root) ? { ...resolved, url: `${resolved.url}?${VERSION}=${tag}` } : resolved
    },
  })
}

/** The names, sizes and modification times of every file under `dir`, as one hash: it changes when any file does. */
async function stampOf(dir: string): Promise<string> {
  const hash = createHash('sha256')
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const files = entries.filter((e) => e.isFile() || e.isSymbolicLink()).map((e) => join(e.parentPath, e.name)).sort()
  for (const file of files) {
    const s = await stat(file, { bigint: true }).catch(() => null)
    hash.update(`${relative(dir, file)}\0${s?.size ?? -1n}\0${s?.mtimeNs ?? -1n}\n`)
  }
  return hash.digest('hex')
}

/**
 * The plugin `dir/index.js` default-exports, as the directory's files are now, checked as the loader
 * checks every plugin; or why it is not one this kernel runs. `name` is the name it must have, or
 * null to take the name it gives.
 */
export async function loadDir(dir: string, name: string | null): Promise<Plugin | { failed: string }> {
  if (!(await regularFile(join(dir, 'index.js')))) return { failed: tr`${dir} 中缺少 index.js` }
  let file = join(dir, 'index.js')
  let module: { default?: unknown }
  try {
    // Node resolves modules by their real path, so the version is tied to the real directory.
    const real = await realpath(dir)
    file = join(real, 'index.js')
    const root = pathToFileURL(join(real, '/')).href
    const tag = createHash('sha256').update(`${root}\0${await stampOf(real)}`).digest('hex').slice(0, 16)
    versionRoots.set(tag, root)
    hookVersions()
    // A module that threw is cached as failed, so asking again before a file changes gives the same reason.
    module = (await import(`${pathToFileURL(file).href}?${VERSION}=${tag}`)) as { default?: unknown }
  } catch (error) {
    return { failed: tr`加载 ${file} 时出错：${error instanceof Error ? error.message : String(error)}` }
  }
  const wrong = whatIsWrong(module.default, name)
  return wrong.length === 0 ? (module.default as Plugin) : { failed: tr`${file} 的默认导出不是有效的插件：${wrong.join(tr`；`)}` }
}

// ---- installing on this machine ----

/**
 * Copies `from` into `<home>/plugins/<name>/` under a temporary name, then renames it into place,
 * replacing what was there. A directory without a `package.json` gets one saying its `.js` files are
 * ES modules, so how they load does not depend on what lies above `$PNEUMA_BASE_HOME`.
 */
export async function installDir(home: string, from: string, name: string): Promise<void> {
  const plugins = machinePluginsDir(home)
  await mkdir(plugins, { recursive: true })
  const tmp = join(plugins, `.install-${name}-${randomBytes(4).toString('hex')}`)
  try {
    await cp(from, tmp, { recursive: true })
    if (!(await exists(join(tmp, 'package.json')))) await writeFile(join(tmp, 'package.json'), '{ "type": "module" }\n')
    await replaceWith(tmp, join(plugins, name), plugins)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

/** Removes `<home>/plugins/<name>/`: renamed out of the plugin directory first, so no half-removed plugin ever loads. */
export async function uninstallDir(home: string, name: string): Promise<void> {
  const gone = join(machinePluginsDir(home), `.uninstall-${name}-${randomBytes(4).toString('hex')}`)
  await rename(join(machinePluginsDir(home), name), gone)
  await rm(gone, { recursive: true, force: true })
}

// ---- what the loader checks ----

type Hook = { [K in keyof Plugin]-?: NonNullable<Plugin[K]> extends (...args: never[]) => unknown ? K : never }[keyof Plugin]
/** Every hook of the contract; the type makes this list whole. */
const HOOKS: Record<Hook, true> = {
  onPut: true,
  revise: true,
  onFind: true,
  onFound: true,
  onWorkContext: true,
  onInspect: true,
  onSay: true,
  onCheck: true,
  onAsks: true,
  onDescribe: true,
  openDirs: true,
  onArchive: true,
  observe: true,
  onPurged: true,
  onAdd: true,
  onRemove: true,
  catchUp: true,
  registered: true,
  onView: true,
  onItemView: true,
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isText = (v: unknown): v is string => typeof v === 'string'
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean'
const optional = (v: unknown, is: (v: unknown) => boolean) => v === undefined || is(v)
const isObjectName = (v: unknown) => isText(v) || (Array.isArray(v) && v.length > 0 && v.every(isText))
const isAct = (v: unknown) => isObject(v) && (FEED_ACTS as readonly unknown[]).includes(v.kind) && optional(v.object, isObjectName) && optional(v.name, isText)
const isPattern = (v: unknown) => {
  if (!isText(v)) return false
  try {
    new RegExp(`^(?:${v})$`, 'u')
    return true
  } catch {
    return false
  }
}

/** Whether `path` stays inside a plugin's `ui` directory: relative, without `..`. */
export const insideUi = (path: string): boolean => path !== '' && !isAbsolute(path) && !path.split(/[\\/]/).includes('..') && !path.includes('\0')

/** A presented kind's `preview`: a `web` module in `ui`, an optional `mac` bundle in `ui`, and `data`, a function. */
const isPreview = (v: unknown) =>
  isObject(v) && isText(v.web) && insideUi(v.web) && optional(v.mac, (m) => isText(m) && insideUi(m) && m.endsWith('.bundle')) && typeof v.data === 'function'

/** Checks the list `items` entry by entry; `id` gives the name an entry claims, which may appear once. */
function eachOf(items: unknown, what: string, wrong: string[], entry: (v: unknown) => string | null, id: (v: unknown) => unknown = () => undefined): void {
  if (!Array.isArray(items)) {
    wrong.push(tr`${what} 不是列表`)
    return
  }
  const seen = new Set<unknown>()
  for (const item of items) {
    const problem = entry(item)
    if (problem !== null) wrong.push(problem)
    const claimed = id(item)
    if (claimed === undefined) continue
    if (seen.has(claimed)) wrong.push(tr`${String(claimed)} 重复声明`)
    seen.add(claimed)
  }
}

/**
 * What the loader finds wrong with a plugin, built-in or default-exported, in Chinese; empty when it is
 * a plugin it runs. Checked here, at load, is everything that needs no hook called: the contract
 * version, the name (none of the reserved ones), the optional fields' types, the cognition section, the lists and each entry's
 * shape, each `say` kind, command name, view id and secret name given once, command names starting
 * with `<name> ` and none of them the kernel's own, each command's `params`, view ids starting with
 * `<name>.`, and every hook given being a function. The kernel hears no `say` kind itself, so a kind can clash only with
 * another plugin's, which `plugin enable` refuses. Left to call time: what a hook or a command's `run`
 * answers and whether it throws (K8), and where the plugin writes.
 */
function whatIsWrong(p: unknown, name: string | null): string[] {
  if (!isObject(p)) return [tr`不是对象`]
  const wrong: string[] = []
  const check = (ok: boolean, what: string) => {
    if (!ok) wrong.push(what)
  }
  const supported = tr`第 ${SUPPORTED_CONTRACTS.join(tr`、`)} 版`
  if (p.contract === undefined) wrong.push(tr`缺少 contract，即插件依据的插件契约版本；此 pneuma-base 支持${supported}`)
  else if (p.contract === 1) wrong.push(tr`contract 为 1：此 pneuma-base 仅运行第 ${CONTRACT} 版插件契约。需修改之处见${FROM_1}`)
  else check(SUPPORTED_CONTRACTS.includes(p.contract as number), tr`contract 为 ${JSON.stringify(p.contract)}，此 pneuma-base 仅支持${supported}插件契约`)
  if (name !== null) check(p.name === name, tr`名称为 ${JSON.stringify(p.name)}，与目录名 ${name} 不一致`)
  else check(isText(p.name) && PLUGIN_NAME.test(p.name), tr`名称 ${JSON.stringify(p.name)} 不是有效的插件名称：须以小写字母开头，仅含小写字母、数字和连字符`)
  const own = isText(p.name) ? p.name : String(name)
  check(!RESERVED_PLUGIN_NAMES.includes(own), tr`名称 ${own} 为命令行或内核保留，插件不能使用`)
  for (const key of ['version', 'title', 'summary', 'about']) check(optional(p[key], isText), tr`${key} 不是字符串`)
  check(optional(p.keeps, (v) => v === 'every' || v === 'some'), tr`keeps 只能为 every 或 some`)
  const c = p.cognition
  check(c === null || (isObject(c) && isText(c.title) && isText(c.text)), tr`cognition 既不是 null 也不是 { title, text }`)
  eachOf(p.storage, 'storage', wrong, (d) => (isObject(d) && isText(d.dir) && (d.kind === 'body' || d.kind === 'cache') ? null : tr`storage 的每一项须为 { dir, kind: 'body' | 'cache' }`))
  eachOf(p.statements, 'statements', wrong, (k) => (isText(k) && k !== '' ? null : tr`statements 的每一项须为非空字符串`), (k) => k)
  eachOf(p.ownerCommands, 'ownerCommands', wrong, (cmd) => commandWrong(cmd, own), (cmd) => (isObject(cmd) ? cmd.name : undefined))
  if (p.provenance !== undefined) eachOf(p.provenance, 'provenance', wrong, (r) => (provenanceRule(r) ? null : tr`provenance 的每一项须为有效的第 1 版打开规则`), (r) => (provenanceRule(r) ? r.target : undefined))
  if (p.views !== undefined) eachOf(p.views, 'views', wrong, (v) => viewWrong(v, own), (v) => (isObject(v) ? v.id : undefined))
  if (p.presents !== undefined) {
    const views = Array.isArray(p.views) ? p.views.flatMap((v) => (isObject(v) && isText(v.id) ? [v.id] : [])) : []
    const presentedWrong = (k: unknown) =>
      isObject(k) && isText(k.suffix) && /^\.[^/]+$/.test(k.suffix) && isText(k.icon) && isText(k.view) && views.includes(k.view) && optional(k.add, (v) => typeof v === 'function') && optional(k.file, (v) => typeof v === 'function') && optional(k.card, (v) => typeof v === 'function') && optional(k.site, (v) => typeof v === 'function')
        ? null
        : tr`presents 的每一项须为 { suffix, icon, view }，可带函数 add、file、card、site；suffix 须以点开头、不含 /，view 须是它自己的一个视图`
    eachOf(p.presents, 'presents', wrong, presentedWrong, (k) => (isObject(k) ? k.suffix : undefined))
    const previews = Array.isArray(p.presents) ? p.presents.filter((k) => isObject(k) && k.preview !== undefined) : []
    if (previews.some((k) => !isPreview(k.preview))) wrong.push(tr`presents 的 preview 须为 { web, data }，可带 mac；web 须为 ui 目录中的相对路径，mac 须为 ui 目录中以 .bundle 结尾的相对路径，data 是函数`)
    else if (previews.length > 0 && !isText(p.ui)) wrong.push(tr`presents 带 preview，但插件未声明 ui 目录`)
  }
  if (p.looks !== undefined) {
    const lookWrong = (l: unknown) =>
      isObject(l) && isText(l.name) && /^[a-z][a-z0-9-]*$/.test(l.name) && isText(l.title) && typeof l.accepts === 'function' && typeof l.look === 'function'
        ? null
        : tr`looks 的每一项须为 { name, title, accepts, look }，name 须以小写字母开头，仅含小写字母、数字和连字符，accepts 和 look 是函数`
    eachOf(p.looks, 'looks', wrong, lookWrong, (l) => (isObject(l) ? l.name : undefined))
  }
  if (p.probes !== undefined) {
    const probeWrong = (d: unknown) =>
      isObject(d) && isText(d.name) && /^[a-z][a-z0-9-]*$/.test(d.name) && typeof d.applies === 'function' && typeof d.run === 'function' && optional(d.every, (v) => typeof v === 'number' && v >= 60) && optional(d.patience, (v) => typeof v === 'number' && v >= 0)
        ? null
        : tr`probes 的每一项须为 { name, applies, run }，name 须以小写字母开头，仅含小写字母、数字和连字符，applies 和 run 是函数；every 省略或为不小于 60 的秒数，patience 省略或为不小于 0 的天数`
    eachOf(p.probes, 'probes', wrong, probeWrong, (d) => (isObject(d) ? d.name : undefined))
  }
  if (p.secrets !== undefined) {
    const secretWrong = (s: unknown) =>
      isObject(s) && isText(s.name) && SECRET_NAME.test(s.name) && isText(s.description) && optional(s.title, isText) && (s.optional === undefined || typeof s.optional === 'boolean')
        ? null
        : tr`secrets 的每一项须为 { name, description }，可带字符串 title 和 optional: true 或 false；name 须以小写字母开头，仅含小写字母、数字和连字符`
    eachOf(p.secrets, 'secrets', wrong, secretWrong, (s) => (isObject(s) ? s.name : undefined))
  }
  for (const hook of Object.keys(HOOKS)) check(optional(p[hook], (v) => typeof v === 'function'), tr`${hook} 不是函数`)
  check(p.onDescribe === undefined || c !== null, tr`onDescribe 的段落接在认知段之后，cognition 为 null 时不得声明 onDescribe`)
  return wrong
}

function commandWrong(cmd: unknown, plugin: string): string | null {
  if (!isObject(cmd) || !isText(cmd.name)) return tr`ownerCommands 的每一项须为带 name 的所有者命令`
  const name = cmd.name
  if (!name.startsWith(`${plugin} `)) return tr`所有者命令「${name}」未以「${plugin} 」开头`
  if ((KERNEL_COMMAND_NAMES as readonly string[]).includes(name)) return tr`所有者命令「${name}」为内核命令`
  const typed = isText(cmd.summary) && isBoolean(cmd.destructive) && isBoolean(cmd.ownerOnly) && typeof cmd.run === 'function'
  const flags = optional(cmd.readOnly, isBoolean) && optional(cmd.setup, isBoolean) && optional(cmd.askable, (v) => v === false)
  if (!typed || !flags) return tr`所有者命令「${name}」须有字符串 summary、布尔值 destructive 和 ownerOnly、函数 run；readOnly 和 setup 为布尔值，askable 省略或为 false`
  if (!optional(cmd.act, isAct)) return tr`所有者命令「${name}」的 act 须有 kind（${FEED_ACTS.join(tr`、`)} 之一），object 省略、为字符串或字符串列表，name 省略或为字符串`
  if (cmd.params === undefined) return tr`所有者命令「${name}」缺少 params：每条命令须声明参数，无参数时写 params: {}`
  const wrong = paramsWrong(cmd.params)
  return wrong === null ? null : tr`所有者命令「${name}」的 params：${wrong}`
}

const FLAG_NAME = /^[a-z][a-z0-9-]*$/
/** What an argument's value may name, as `ActionInput.pick` says. */
const PICKS: readonly InputPick[] = ['folder', 'place', 'item', 'local-folder', 'local-file', 'date']

/** What is wrong with a command's `params`, in Chinese; null when nothing is. */
function paramsWrong(params: unknown): string | null {
  if (!isObject(params)) return tr`须为 { positional, flags }`
  const positional = params.positional ?? []
  const flags = params.flags ?? []
  if (!Array.isArray(positional) || !Array.isArray(flags)) return tr`positional 和 flags 须为列表`
  const names = new Set<string>()
  const named = (p: unknown, what: string): string | null => {
    if (!isObject(p) || !isText(p.name) || p.name === '' || !isText(p.hint)) return tr`${what}的每一项须有字符串 name 和 hint`
    if (names.has(p.name)) return tr`${p.name} 重复声明`
    names.add(p.name)
    if (!optional(p.required, isBoolean) || !optional(p.pattern, isPattern)) return tr`${p.name} 的 required 须为布尔值，pattern 须为正则表达式`
    return optional(p.pick, (v) => PICKS.includes(v as InputPick)) ? null : tr`${p.name} 的 pick 只能为 folder、place、item、local-folder、local-file 或 date`
  }
  let optionalSeen = false
  for (const [i, p] of positional.entries()) {
    const wrong = named(p, tr`位置参数`)
    if (wrong !== null) return wrong
    const a = p as Record<string, unknown>
    if (!optional(a.many, isBoolean)) return tr`${String(a.name)} 的 many 须为布尔值`
    if (a.many === true && i !== positional.length - 1) return tr`仅最后一个位置参数可为 many：${String(a.name)}`
    if (a.required === true && optionalSeen) return tr`必填位置参数 ${String(a.name)} 不能位于可选参数之后`
    if (a.required !== true) optionalSeen = true
  }
  for (const f of flags) {
    const wrong = named(f, 'flags ')
    if (wrong !== null) return wrong
    const flag = f as Record<string, unknown>
    const id = String(flag.name)
    if (!FLAG_NAME.test(id)) return tr`--${id} 不是有效名称：须以小写字母开头，仅含小写字母、数字和连字符`
    if (GLOBAL_FLAG_NAMES.includes(id)) return tr`--${id} 是全局参数，不能重复声明`
    if (flag.kind !== 'value' && flag.kind !== 'list' && flag.kind !== 'boolean') return tr`--${id} 的 kind 只能为 value、list 或 boolean`
    if (flag.kind === 'boolean' && (flag.required !== undefined || flag.pattern !== undefined || flag.pick !== undefined)) return tr`--${id} 为开关，不能设置 required、pattern 或 pick`
    if (flag.options !== undefined) {
      const ok = flag.kind === 'value' && Array.isArray(flag.options) && flag.options.length > 0 && flag.options.every((o) => isObject(o) && isText(o.value) && isText(o.label))
      if (!ok) return tr`--${id} 的 options 仅用于 value，须为非空的 { value, label } 列表`
    }
  }
  const { secret } = params
  if (secret === undefined) return null
  if (!isObject(secret) || !isText(secret.name) || !FLAG_NAME.test(secret.name) || !isText(secret.hint)) return tr`secret 须为 { name, hint }，name 以小写字母开头，仅含小写字母、数字和连字符`
  return names.has(secret.name) ? tr`${secret.name} 重复声明` : null
}

function viewWrong(view: unknown, plugin: string): string | null {
  if (!isObject(view) || !isText(view.id)) return tr`views 的每一项须为带 id 的视图`
  if (!view.id.startsWith(`${plugin}.`)) return tr`视图 ${view.id} 未以 ${plugin}. 开头`
  const ok = isText(view.title) && isText(view.icon) && typeof view.nav === 'boolean' && Array.isArray(view.filters) && optional(view.ownerOnly, isBoolean) && optional(view.home, isBoolean) && optional(view.desk, isBoolean) && optional(view.with, isText)
  return ok ? null : tr`视图 ${view.id} 须有字符串 title 和 icon、布尔值 nav、列表 filters；ownerOnly、home 和 desk 省略或为布尔值，with 省略或为字符串`
}
