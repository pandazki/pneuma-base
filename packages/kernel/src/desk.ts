// The desktop panel: what the Mac app's panel on the desktop shows. The parts plugins give it.
import { pluginPage, pluginViews, shown, type KernelPage, type Shown } from './plugin-views.js'
import type { ViewerCall } from './viewer.js'
import type { Block, PluginProblem } from '@pneuma-base/sdk'
import { tr } from './tr.js'

/**
 * The desktop panel's page: each plugin view declared `desk`, its blocks as they are, in configuration
 * order. With no such view it shows the library's top folder, the files page `bare`, as the home page does.
 */
export async function deskPage(_params: Record<string, string>, call: ViewerCall, rows: number, bare: KernelPage): Promise<Shown> {
  const { ctx } = call
  const parts = pluginViews(ctx.library).views.filter((v) => v.decl.desk === true)
  const blocks: Block[] = []
  const problems: PluginProblem[] = []
  for (const { plugin, decl } of parts) {
    const part = await pluginPage(plugin, decl, { view: decl.id, params: Object.fromEntries(decl.filters.map((f) => [f.name, f.default])) }, ctx)
    blocks.push(...part.blocks)
    problems.push(...part.problems)
  }
  if (parts.length === 0) blocks.push(...(await bare({}, call, rows)).blocks)
  return shown(tr`桌面面板`, null, blocks, problems)
}
