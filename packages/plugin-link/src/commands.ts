// `link check`: the named pass that looks at the target of every link in a folder, or in the whole
// library, as `say link <link>` looks at one. The links come from the register, a page at a time; it
// says how many first, reports how far it is, and stops after the links under way when asked.
import { defineCommand, TEXT_ROWS, type LibraryPath, type OwnerAnswer, type OwnerCommand, type PluginContext } from '@pneuma-base/kernel'
import { recordAt } from './bundle.js'
import { isLinkPath } from './model.js'
import { recheck, type Recheck } from './recheck.js'
import { tr } from './tr.js'

/** How many targets are looked at at once. */
const AT_ONCE = 8

/** The links registered under `dir` (all, when null), not archived: the register read a page at a time. Null when no plugin keeps it. */
async function linksUnder(ctx: PluginContext, dir: LibraryPath | null): Promise<LibraryPath[] | null> {
  const out: LibraryPath[] = []
  for (let after: string | undefined; ; ) {
    const page = await ctx.tools.registered({ limit: 1000, ...(after === undefined ? {} : { after }) })
    if (page.keeper === null) return null
    for (const t of page.things) {
      const under = dir === null || t.place.startsWith(`${dir}/`)
      if (t.kind === 'bundle' && under && isLinkPath(t.place) && ctx.tools.regionOf(t.place) === 'content') out.push(t.place)
    }
    if (page.more === null) return out
    after = page.more.after
  }
}

/** A list of paths, the first TEXT_ROWS, then how many. */
const listed = (title: string, lines: string[]) => (lines.length === 0 ? [] : [title, ...lines.slice(0, TEXT_ROWS).map((l) => `  ${l}`), ...(lines.length > TEXT_ROWS ? [tr`  ……共 ${lines.length} 个`] : [])])

async function check(ctx: PluginContext, input: string | null): Promise<OwnerAnswer> {
  let dir: LibraryPath | null = null
  if (input !== null && input.trim() !== '') {
    const r = await ctx.tools.resolve(input)
    if (r === null || r.region !== 'content') return { outcome: 'refused', reason: 'outside-library', text: tr`${input} 不在资料库中，或在归档区中。` }
    dir = r.path
  }
  const links = await linksUnder(ctx, dir)
  if (links === null) return { outcome: 'refused', reason: 'no-register', text: tr`没有插件记录已登记的条目，无法找到链接。启用溯源插件后重试。` }
  const scope = dir === null ? tr`整个资料库` : dir
  ctx.pass?.report({ done: 0, total: links.length, text: tr`将检查 ${scope} 中 ${links.length} 个链接的目标。` })
  const seen = new Map<Recheck['outcome'], string[]>()
  let done = 0
  for (let i = 0; i < links.length; i += AT_ONCE) {
    if (ctx.pass?.stopped()) break
    await Promise.all(
      links.slice(i, i + AT_ONCE).map(async (path) => {
        const record = await recordAt(ctx, path)
        const r: Recheck = record === null ? { outcome: 'refused', text: tr`${path} 不是链接` } : await recheck(ctx, path, record, null)
        const line = r.outcome === 'unreachable' ? tr`${path}（${r.problem ?? ''}）` : r.outcome === 'refused' ? r.text : path
        seen.set(r.outcome, [...(seen.get(r.outcome) ?? []), line])
      }),
    )
    done = Math.min(links.length, i + AT_ONCE)
    ctx.pass?.report({ done, total: links.length, text: tr`链接已检查 ${done} / ${links.length} 个` })
  }
  const count = (o: Recheck['outcome']) => seen.get(o)?.length ?? 0
  const head =
    done < links.length
      ? tr`已停止：${scope} 中的链接已检查 ${done} / ${links.length} 个。`
      : tr`已检查 ${scope} 中 ${links.length} 个链接：${count('changed')} 个有变化，${count('unreachable')} 个无法访问，${count('same')} 个未变化。`
  const lines = [
    head,
    ...listed(tr`有变化（此前的摘要可能已过期）：`, (seen.get('changed') ?? []).sort()),
    ...listed(tr`无法访问：`, (seen.get('unreachable') ?? []).sort()),
    ...listed(tr`未能更新：`, (seen.get('refused') ?? []).sort()),
  ]
  const data = { scope: dir, total: links.length, done, changed: seen.get('changed') ?? [], unreachable: seen.get('unreachable') ?? [], same: count('same'), refused: seen.get('refused') ?? [] }
  return { outcome: 'done', text: lines.join('\n'), data }
}

export const LINK_COMMANDS: readonly OwnerCommand[] = [
  defineCommand({
    name: 'link check',
    summary: tr`检查文件夹中（默认为整个资料库）每个链接的目标，记录有变化的`,
    params: { positional: [{ name: 'dir', hint: tr`库内文件夹，默认为整个资料库`, pick: 'folder' }] },
    destructive: false,
    ownerOnly: false,
    run: async ({ dir }, ctx) => check(ctx, dir),
  }),
]
