// Who looks at a link's target: the look another enabled plugin offers for it (`looks`), asked in
// configuration order, else this plugin's own, a web page or a local folder.
import { basename } from 'node:path'
import { instant, pluginContext, type Plugin, type PluginContext, type ProbeResult, type TargetLook } from '@pneuma-base/kernel'
import { failed, lookFolder, lookWeb, reach, targetOf, type Look, type Target } from './look.js'
import { tr } from './tr.js'

type Offered = { plugin: Plugin; look: TargetLook; kind: string }

const offered = (ctx: PluginContext): Offered[] => ctx.library.plugins.flatMap((plugin) => (plugin.looks ?? []).map((look) => ({ plugin, look, kind: `${plugin.name}.${look.name}` })))

/** Whether a look takes the target; one that throws does not. */
function takes(o: Offered, target: string): boolean {
  try {
    return o.look.accepts(target) === true
  } catch {
    return false
  }
}

/**
 * The target `input` names, and whose look keeps it: the one `named` (`web`, `folder` or
 * `<plugin>.<name>`); else the first look of another plugin that takes it; else a web page or a local
 * folder. A sentence when there is none.
 */
export async function targetFor(ctx: PluginContext, input: string, named: string | null): Promise<Target | string> {
  const text = input.trim()
  const others = offered(ctx)
  const other = named === null ? others.find((o) => takes(o, text)) : others.find((o) => o.kind === named)
  if (named !== null && named !== 'web' && named !== 'folder' && other === undefined) {
    return tr`没有名为 ${named} 的查看方式。可用的有：${['web', 'folder', ...others.map((o) => o.kind)].join(tr`、`)}`
  }
  if (other !== undefined) return takes(other, text) ? { kind: other.kind, target: text } : tr`${other.kind} 不接受目标 ${text}。`
  const own = await targetOf(text, ctx.library.root, ctx.session.cwd)
  if (own === null) return tr`${text} 不是网址（http 或 https），也不是本机的文件夹。`
  if (typeof own !== 'string' && named !== null && own.kind !== named) return tr`${text} 不是${named === 'web' ? tr`网页` : tr`本机文件夹`}。`
  return own
}

/** One look at the target, by whoever keeps its kind. */
export async function lookAt(ctx: PluginContext, t: Target): Promise<Look> {
  if (t.kind === 'web') return lookWeb(t.target)
  if (t.kind === 'folder') return lookFolder(t.target)
  const other = offered(ctx).find((o) => o.kind === t.kind)
  if (other === undefined) return failed(tr`查看方式 ${t.kind} 所属的插件未启用`)
  try {
    const seen = await other.look.look(t.target, pluginContext(ctx, other.plugin.name))
    const facts = seen.facts === undefined ? {} : { facts: seen.facts }
    return { seen: { at: instant(Date.now()), state: seen.state, ...(seen.problem === undefined ? {} : { problem: seen.problem }), ...facts }, title: seen.title }
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error))
  }
}

/** What a kind of link is called: a web page, a local folder, or the title of the look that keeps it. */
export function kindTitle(ctx: PluginContext, kind: string): string {
  if (kind === 'web') return tr`网页`
  if (kind === 'folder') return tr`本机文件夹`
  return offered(ctx).find((o) => o.kind === kind)?.look.title ?? kind
}

/** A title for a target that gave none: a web page's host, a folder's name, else the target as written. */
export function titleFallback(t: Target): string {
  if (t.kind === 'folder') return basename(t.target)
  try {
    return new URL(t.target).hostname || t.target
  } catch {
    return t.target
  }
}

/** Whether the target can be reached now: lightly for a web page or a folder; by its own look for another plugin's kind. */
export async function reachable(ctx: PluginContext, t: Target): Promise<ProbeResult> {
  if (t.kind === 'web' || t.kind === 'folder') return reach(t)
  const look = await lookAt(ctx, t)
  return look.seen.state === null ? { ok: false, problem: look.seen.problem ?? tr`无法访问` } : { ok: true }
}
