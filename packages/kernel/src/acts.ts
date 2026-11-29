// What an owner command does, as it declares it (`OwnerAct`): as one call does it, and in the product's words.
import type { FeedAct, OwnerAct, OwnerActDone, OwnerArgs, OwnerParams } from '@pneuma-base/sdk'
import { tr } from './tr.js'

/**
 * Each kind of act as a word: the verb of an operation's name (CONTEXT.md section 8), as an act done
 * to nothing named says it. Set is 修改设置 here and 设置 · <what> with an object: 设置 alone is the
 * name of the Settings page, which English and Japanese say differently.
 */
const ACT_WORDS: Record<FeedAct, string> = {
  created: tr`初始化`,
  on: tr`启用`,
  off: tr`停用`,
  connected: tr`连接`,
  disconnected: tr`断开连接`,
  granted: tr`新建授权`,
  revoked: tr`撤销`,
  installed: tr`安装`,
  uninstalled: tr`卸载`,
  set: tr`修改设置`,
  synced: tr`同步`,
  exported: tr`导出`,
  declined: tr`拒绝`,
  hidden: tr`忽略`,
  shown: tr`取消忽略`,
  generated: tr`生成`,
  imported: tr`导入`,
  changed: tr`修改`,
  moved: tr`移动`,
  archived: tr`归档`,
  restored: tr`取消归档`,
  note: tr`备注`,
  decision: tr`决策`,
  task: tr`任务`,
  basis: tr`补充依据`,
  removed: tr`清除`,
  command: tr`执行`,
  request: tr`请求`,
}

/** The acts whose object is a plugin, each as it is said with the plugin's title. */
const PLUGIN_ACT_WORDS = {
  on: (title: string) => tr`启用插件 · ${title}`,
  off: (title: string) => tr`停用插件 · ${title}`,
  synced: (title: string) => tr`同步插件 · ${title}`,
  uninstalled: (title: string) => tr`卸载插件 · ${title}`,
} satisfies Partial<Record<FeedAct, (title: string) => string>>
type PluginAct = keyof typeof PLUGIN_ACT_WORDS
const isPluginAct = (kind: FeedAct): kind is PluginAct => kind in PLUGIN_ACT_WORDS

/** The acts whose object is a plugin, named on a page by its title. */
export const PLUGIN_ACTS: ReadonlySet<FeedAct> = new Set(Object.keys(PLUGIN_ACT_WORDS) as PluginAct[])

/** A command's act as this call runs it: what it is done to, from the first given of the arguments the act names, else its fixed name. */
export function actDone(act: OwnerAct, params: OwnerParams, args: OwnerArgs): OwnerActDone {
  const valueOf = (name: string): string | undefined => {
    const at = (params.positional ?? []).findIndex((p) => p.name === name)
    const flag = args.flags[name]
    // As the kernel reads a value: trimmed, and an empty one, as a form's hidden field sends, not given.
    const given = (at >= 0 ? args.positional[at] : Array.isArray(flag) ? flag[0] : undefined)?.trim()
    return given === '' ? undefined : given
  }
  const names = act.object === undefined ? [] : typeof act.object === 'string' ? [act.object] : act.object
  const given = names.map(valueOf).find((v) => v !== undefined)
  return { kind: act.kind, object: given ?? act.name ?? null }
}

/**
 * An act in the product's words: its word and what it is done to, such as 启用插件 · 同步, a plugin by
 * its title in `titles`; the word alone for an act done to nothing named.
 */
export function actWords(act: OwnerActDone, titles: ReadonlyMap<string, string>): string {
  const { kind, object } = act
  if (object === null) return ACT_WORDS[kind]
  const title = titles.get(object)
  if (isPluginAct(kind) && title !== undefined) return PLUGIN_ACT_WORDS[kind](title)
  return kind === 'set' ? tr`设置 · ${object}` : `${ACT_WORDS[kind]} · ${object}`
}
