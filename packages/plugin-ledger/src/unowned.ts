// Items nobody registered, asked about by place (ARCHITECTURE.md「问所有者」). The loose files
// of an open directory: register them all as imported by the owner, or dismiss them: leave them as
// they are and stop asking. A closed directory: register it as one item, register every file in it (a named act
// over all of it, which says how much first, shows its progress and stops cleanly when interrupted), or
// ignore it, which adds it to the library's ignore rules so nothing mentions it again. Registering reads
// no content: each item is entered with what one listing of its directory said of it.
import {
  asOneItem,
  defineCommand,
  formOf,
  ignoreAction,
  isFailure,
  KERNEL_ENTRIES,
  probeWords,
  sentences,
  type Action,
  type Cell,
  type Description,
  type LibraryPath,
  type OwnerAnswer,
  type OwnerCommand,
  type Place,
  type PluginAsk,
  type PluginContext,
  type Probe,
} from '@pneuma-base/kernel'
import { fact, newItemId, writeFacts, type Entered } from './facts.js'
import { refresh } from './look.js'
import { nameOf, type SeenRow } from './model.js'
import { getAll, looseDirs, partialDirs, statusList } from './queries.js'
import { stateOf } from './state.js'
import { STATUS_VIEW } from './ui.js'
import { tr } from './tr.js'

/** How many places one look at the home page or one check asks about. */
const ASKS = 20
/** How many entries of a directory one listing brings while registering. */
const LISTING = 1000
/** How many items one fact of a register-everything act enters, so an interrupted act keeps what it did. */
const BATCH = 500
/** How many files the look before registering everything in a directory counts at most. */
const RECURSIVE_BUDGET = 5000

/** That `n` files in `dir` are now the owner's imports: a sentence for the root, another for a folder, so each language orders its words. */
const marked = (dir: Place, n: number) => (dir === '' ? tr`已将资料库根目录中的 ${n} 个文件标记为所有者导入。` : tr`已将 ${dir}/ 中的 ${n} 个文件标记为所有者导入。`)

/** How many files in `dir` nobody registered, at least that many when the look stopped short. */
function unregisteredText(dir: Place, n: number, atLeast: boolean): string {
  if (dir === '') return atLeast ? tr`资料库根目录中有至少 ${n} 个未登记的文件。` : tr`资料库根目录中有 ${n} 个未登记的文件。`
  return atLeast ? tr`${dir}/ 中有至少 ${n} 个未登记的文件。` : tr`${dir}/ 中有 ${n} 个未登记的文件。`
}

/** The entries of one listing nobody registered (and, with `skipDismissed`, the owner did not dismiss): its files, and its directories that are no item. */
async function strays(ctx: PluginContext, dir: Place, entries: readonly Description[], skipDismissed: boolean): Promise<{ files: Description[]; dirs: Description[] }> {
  const records = ctx.tools.storage.records
  const own = entries.filter((e) => !e.held && !(dir === '' && KERNEL_ENTRIES.has(nameOf(e.place))))
  const places = own.map((e) => e.place)
  const [held, left] = await Promise.all([getAll(records, 'paths', places), skipDismissed ? getAll(records, 'left', places) : new Map()])
  const free = own.filter((e) => !held.has(e.place) && !left.has(e.place))
  return { files: free.filter((e) => e.kind === 'file'), dirs: free.filter((e) => e.kind === 'dir') }
}

const entered = (e: Description): Entered => ({
  item: newItemId(),
  path: e.place as LibraryPath,
  fingerprint: null,
  size: e.size ?? 0,
  ...(e.token === undefined ? {} : { token: e.token }),
  ...(e.modified === undefined ? {} : { modified: e.modified }),
})

/** Enters these files as imported by the owner, BATCH to a fact. */
async function enter(ctx: PluginContext, files: readonly Description[]): Promise<number> {
  for (let i = 0; i < files.length; i += BATCH) {
    const items = files.slice(i, i + BATCH).map(entered)
    await writeFacts(ctx, [fact(ctx, 'tool', { kind: 'items.enter', items, origin: { kind: 'brought', source: null, by: 'owner' } })])
  }
  return files.length
}

/** Each listing of one level of `dir`, a page at a time. */
async function* listings(ctx: PluginContext, dir: Place): AsyncGenerator<Description[]> {
  let after: string | undefined
  for (;;) {
    const page = await ctx.tools.storage.overview(dir, { limit: LISTING, ...(after === undefined ? {} : { after }) })
    if (isFailure(page)) return
    yield page.entries
    if (page.more === null) return
    after = page.more.after
  }
}

/** Does `act` with the loose files of one level of `dir`, a listing at a time; answers how many. */
async function eachLevel(ctx: PluginContext, dir: Place, act: (files: Description[]) => Promise<number>): Promise<number> {
  let n = 0
  for await (const entries of listings(ctx, dir)) n += await act((await strays(ctx, dir, entries, true)).files)
  return n
}

/** The open directories with loose files nobody registered or dismissed, as the last looks saw them. */
async function looseDirsNow(ctx: PluginContext): Promise<Place[]> {
  await refresh(ctx)
  const out: Place[] = []
  for await (const page of looseDirs(ctx.tools.storage.records)) out.push(...page.map((r) => r.key))
  return out
}

/** The directory an owner wrote: `.` for the root; null when it is not in the content or the archive. */
async function placeOf(ctx: PluginContext, input: string | null): Promise<Place | null> {
  if (input === null || input === '.' || input === '') return ''
  const resolved = await ctx.tools.resolve(input)
  return resolved === null || resolved.region === 'kernel' ? null : resolved.path
}

const done = (text: string, data: unknown): OwnerAnswer => ({ outcome: 'done', text, data })
const refused = (reason: string, text: string): OwnerAnswer => ({ outcome: 'refused', reason, text })
const NOTHING = tr`无未登记的文件。`

/**
 * The named whole act: every file below `dir` nobody registered, one listing at a time, each listing
 * entered as one fact before the next is read. Storage leaves out what the ignore rules cover; the kernel's own entries at
 * the root are not the library's items; nothing below a registered directory item is a file of its
 * own. Says how far it is after each listing, and stops after the one under way when interrupted.
 */
async function registerRecursive(ctx: PluginContext, dir: Place, input: string): Promise<OwnerAnswer> {
  const scope = await ctx.tools.storage.probe(dir, RECURSIVE_BUDGET)
  if (isFailure(scope)) return refused(scope.reason, tr`无法读取目录（${scope.reason}）：${input}`)
  const total = scope.exceeded ? tr`至少 ${scope.files}` : `${scope.files}`
  // Past what the probe counted there is no total to give: the probe stopped at its budget.
  const report = (n: number, text: string) => ctx.pass?.report({ done: n, total: scope.exceeded && n >= scope.files ? null : scope.files, ...(scope.exceeded ? { atLeast: true } : {}), text })
  report(0, dir === '' ? tr`将登记资料库根目录中的全部文件：${total} 个，不含已忽略的。` : tr`将登记 ${dir}/ 中的全部文件：${total} 个，不含已忽略的。`)
  await stateOf(ctx)
  const stopped = () => ctx.pass?.stopped() ?? false
  let n = 0
  // What was listed and not entered yet, across directories: entered BATCH at a time.
  let pending: Description[] = []
  const flush = async (all: boolean) => {
    while (pending.length >= BATCH || (all && pending.length > 0)) {
      n += await enter(ctx, pending.slice(0, BATCH))
      pending = pending.slice(BATCH)
      report(n, scope.exceeded && n >= scope.files ? tr`已登记 ${n} 个` : tr`已登记 ${n} / ${total} 个`)
      if (stopped()) return
    }
  }
  const queue: Place[] = [dir]
  walk: for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for await (const entries of listings(ctx, next)) {
      if (stopped()) break walk
      const found = await strays(ctx, next, entries, false)
      queue.push(...found.dirs.map((d) => d.place))
      pending.push(...found.files)
      await flush(false)
    }
  }
  if (!stopped()) await flush(true)
  const left = scope.files - n
  if (stopped()) {
    const rest = left <= 0 ? [] : [scope.exceeded ? tr`至少还有 ${left} 个文件未登记。` : tr`还有 ${left} 个文件未登记。`]
    return done(sentences(tr`已停止。`, marked(dir, n), ...rest), { registered: n, of: scope.files, stopped: true })
  }
  if (n > 0) return done(marked(dir, n), { registered: n })
  return done(dir === '' ? tr`资料库根目录中无未登记的文件。` : tr`${dir}/ 中无未登记的文件。`, { registered: n })
}

export const REGISTER = defineCommand({
  name: 'ledger register',
  act: { kind: 'imported', object: 'dir' },
  summary: tr`将未登记的文件标记为所有者导入；指定目录时仅登记该目录这一层；加 --recursive 登记目录内的全部文件，先报告数量，再显示进度，按 Ctrl-C 停止`,
  params: {
    positional: [{ name: 'dir', hint: tr`库内目录，. 表示资料库根目录；省略时为所有已检查的目录` }],
    flags: [{ name: 'recursive', hint: tr`登记目录内所有层级的全部文件，已忽略的除外`, kind: 'boolean' }],
  },
  destructive: false,
  ownerOnly: true,
  async run({ dir: input, recursive }, ctx) {
    const dir = await placeOf(ctx, input)
    if (dir === null) return refused('not-in-library', tr`不是资料库中的目录：${input}`)
    if (recursive) {
      if (input === null) return refused('usage', tr`--recursive 需指定目录，整个资料库写 .：ledger register <目录> --recursive`)
      return registerRecursive(ctx, dir, input)
    }
    await stateOf(ctx)
    let n = 0
    for (const at of input === null ? await looseDirsNow(ctx) : [dir]) n += await eachLevel(ctx, at, (files) => enter(ctx, files))
    return done(n === 0 ? NOTHING : tr`已将 ${n} 个文件标记为所有者导入。`, { registered: n })
  },
})

export const DISMISS = defineCommand({
  name: 'ledger dismiss',
  act: { kind: 'hidden', object: 'dir', name: tr`未登记的文件` },
  summary: tr`忽略未登记的文件，不再提示所有者；指定目录时仅作用于该目录这一层`,
  params: { positional: [{ name: 'dir', hint: tr`库内目录；省略时为所有已检查的目录` }] },
  destructive: false,
  ownerOnly: true,
  async run({ dir: input }, ctx) {
    const dir = await placeOf(ctx, input)
    if (dir === null) return refused('not-in-library', tr`不是资料库中的目录：${input}`)
    await stateOf(ctx)
    const dismiss = async (files: Description[]) => {
      if (files.length > 0) await writeFacts(ctx, [fact(ctx, 'tool', { kind: 'unowned.left', paths: files.map((f) => f.place as LibraryPath) })])
      return files.length
    }
    let n = 0
    for (const at of input === null ? await looseDirsNow(ctx) : [dir]) n += await eachLevel(ctx, at, dismiss)
    if (n === 0) return done(NOTHING, { left: 0 })
    return done(tr`已忽略 ${n} 个未登记的文件，不再提示；状态页仍列出这些文件，可在该页补充来源。`, { left: n })
  },
})

const ownerAction = (label: string, command: OwnerCommand, fixed: Record<string, string | boolean>): Action => ({ label, tone: 'default', confirm: null, ...formOf(command, { fixed }) })

/** What registering every file under `path` will do, as far as a look counted. */
function recursiveConfirm(path: LibraryPath, look: Probe | null): string {
  if (look === null) return tr`将登记 ${path}/ 中所有层级的全部文件，不含已忽略的。`
  return look.exceeded ? tr`将登记 ${path}/ 中所有层级的全部文件：至少 ${look.files} 个，不含已忽略的。` : tr`将登记 ${path}/ 中所有层级的全部文件：${look.files} 个，不含已忽略的。`
}

/**
 * The three answers to a closed directory: registering it as one item, and in a menu the other two.
 * Registering every file in it is a named whole pass: it says first what it will register, as far as a
 * look into the directory found.
 */
export function closedActions(path: LibraryPath, look: Probe | null = null): Action[] {
  const recursive = ownerAction(tr`登记目录内的文件`, REGISTER, { dir: path, recursive: true })
  return [
    asOneItem(path),
    { ...recursive, confirm: recursiveConfirm(path, look), as: 'menu' },
    { ...ignoreAction(path), as: 'menu' },
  ]
}

/** What a budgeted look into each closed directory found; null where storage could not look. */
export async function closedLooks(ctx: PluginContext, paths: readonly LibraryPath[]): Promise<Map<string, Probe | null>> {
  const looks = await Promise.all(paths.map((p) => ctx.tools.storage.probe(p)))
  return new Map(paths.map((p, i) => [p, isFailure(looks[i]) ? null : (looks[i] as Probe)]))
}

/** A closed directory in one sentence: nothing registered in it, and what a look into it found. */
const closedText = (path: LibraryPath, look: Probe | null) => tr`${path}/ 未登记${look === null ? '' : tr`：${probeWords(look)}`}。`

/** A folder as an ask's head: its path, the root by its name. */
const folderName = (dir: Place): Cell => ({ text: dir === '' ? tr`资料库根目录` : `${dir}/`, icon: 'folder' })

/**
 * One ask for each place with items nobody registered, at most ASKS of them: the loose files of an
 * open directory, while the owner has not dismissed them; a closed directory. Past that many, one more says
 * how many places are left and where they are all listed. Each place is asked about until it is
 * answered: registered, dismissed, or ignored.
 */
export async function unownedAsks(ctx: PluginContext): Promise<PluginAsk[]> {
  await refresh(ctx)
  const records = ctx.tools.storage.records
  const page = await records.where<SeenRow>('seen', 'loose', 'y', { limit: ASKS })
  const partial = new Set((await partialDirs(records)).map((m) => m.dir))
  const asks: PluginAsk[] = page.rows.map(({ key: dir, value }) => ({
    key: `ledger:unregistered:${dir}`,
    text: unregisteredText(dir, value.loose.length, partial.has(dir)),
    about: dir === '' ? null : (dir as LibraryPath),
    actions: [ownerAction(tr`全部标记为我导入`, REGISTER, { dir: dir === '' ? '.' : dir, recursive: false }), ownerAction(tr`忽略且不再提示`, DISMISS, { dir: dir === '' ? '.' : dir })],
    suggested: 0,
    name: folderName(dir),
    note: partial.has(dir) ? tr`至少 ${value.loose.length} 个未登记的文件` : tr`${value.loose.length} 个未登记的文件`,
  }))
  const closed = await statusList(records, 'closed', false, ASKS)
  const looks = await closedLooks(ctx, closed.rows.map((m) => m.path))
  for (const m of closed.rows) {
    const look = looks.get(m.path) ?? null
    asks.push({ key: `ledger:closed:${m.path}`, text: closedText(m.path, look), about: m.path, actions: closedActions(m.path, look), name: folderName(m.path), note: look === null ? tr`未登记` : tr`未登记 · ${probeWords(look)}` })
  }
  const places = (page.more === null ? page.rows.length : await records.count('seen', 'loose', 'y')) + closed.count
  if (places <= ASKS) return asks
  const left = places - (ASKS - 1)
  const rest: Cell = { text: tr`另有 ${left} 处位置有未登记的文件`, icon: 'folder', link: { view: STATUS_VIEW, params: { kind: 'unowned' }, target: 'main' } }
  return [...asks.slice(0, ASKS - 1), { key: 'ledger:unregistered:more', text: tr`另有 ${left} 处位置有未登记的文件，均列在状态页：pneuma-base show ledger.status --kind unowned`, about: null, actions: [], name: rest }]
}
