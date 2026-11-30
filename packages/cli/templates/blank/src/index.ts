// The {{name}} plugin. An agent leaves a mark on a thing in the library, one sentence, with
// `say {{name}}`; the owner lists the marks with `{{name}} list`; the plugin's page shows them as
// typed blocks and as a panel it draws itself (ui/panel.html). Replace the marks with what your
// plugin does: the shape stays the same. Every word a person or an agent reads goes through tr.
import { fileURLToPath } from 'node:url'
import { CONTRACT, defineCommand, definePlugin, localizedText, pluginName, sentences, type Action, type Block, type PluginContext, type SayAnswer } from '@pneuma-base/sdk'
import { recordStore, type Envelope } from '@pneuma-base/sdk/kit'
import { tr } from './tr.ts'

const NAME = pluginName('{{name}}')
const PAGE = `${NAME}.marks`
const TITLE = tr`标记`

/** What a mark says: the library path it is about, and the sentence. */
export type Mark = { path: string; text: string }

/** A stored line as a mark, or why it is not one. Records are read through this, at the boundary. */
export function parseMark(raw: Record<string, unknown>): Mark | string {
  return typeof raw.path === 'string' && typeof raw.text === 'string' ? { path: raw.path, text: raw.text } : tr`不是有效的标记`
}

/** The marks, a store of the plugin's record place: each write appended, nothing ever changed. */
const marks = (ctx: PluginContext) => recordStore(ctx, 'marks', parseMark)

/** src/cognition.md in the language pneuma-base speaks (src/ja/, src/en/), without the notes to the plugin's author. */
const cognition = localizedText(new URL('./', import.meta.url), 'cognition.md')
  .replace(/<!--[\s\S]*?-->\n*/g, '')
  .trim()

const refused = (note: string): SayAnswer => ({ outcome: 'not-heard', reason: 'refused', note })

const list = defineCommand({
  name: `${NAME} list`,
  summary: tr`列出 Agent 留下的标记，可只列出某个条目的标记`,
  params: { flags: [{ name: 'path', hint: tr`库内路径`, kind: 'value' }] },
  destructive: false,
  ownerOnly: false,
  readOnly: true,
  async run({ path }, ctx) {
    const shown = (await marks(ctx).read()).records.filter((m) => path === null || m.path === path)
    const text = shown.length === 0 ? tr`暂无标记。` : shown.map((m) => tr`${m.path}：${m.text}（${m.actor.name}）`).join('\n')
    return { outcome: 'done', text, data: { marks: shown.map((m) => ({ path: m.path, text: m.text, by: m.actor.name, at: m.at })) } }
  },
})

/** The button the panel can press: it runs `{{name}} list`, as any action does, through the owner face. */
const LIST: Action = { label: tr`列出全部`, tone: 'default', confirm: null, inputs: [], call: { face: 'owner', command: list.name, args: { positional: [], flags: {} } } }

function page(all: readonly (Envelope & Mark)[]): Block[] {
  const latest = all.at(-1)
  return [
    {
      kind: 'custom',
      entry: 'panel.html',
      height: 72,
      // What the panel shows, in words: the command line prints it, and screen readers read it.
      text: latest === undefined ? tr`${all.length} 条标记` : tr`${all.length} 条标记，最近一条：${latest.text}（${latest.path}）`,
      // The panel's words, written here in the language pneuma-base speaks, and the path its link opens.
      data: {
        words: { count: tr`${all.length} 条标记`, latest: latest === undefined ? tr`暂无标记` : tr`最近一条：${latest.text}` },
        latest: latest?.path ?? null,
      },
      actions: { list: LIST },
    },
    {
      kind: 'table',
      columns: [
        { key: 'path', label: tr`条目` },
        { key: 'text', label: tr`内容` },
        { key: 'by', label: tr`执行者`, optional: true },
        { key: 'at', label: tr`时间`, optional: true },
      ],
      rows: all.map((m) => ({
        key: m.id,
        cells: { path: { text: m.path, mono: true, icon: 'file' }, text: { text: m.text }, by: { text: m.actor.name, muted: true }, at: { text: m.at, at: m.at } },
        link: { view: 'item', params: { path: m.path }, target: 'panel' },
        actions: [],
      })),
      empty: sentences(tr`暂无标记。`, tr`Agent 用 say ${NAME} <库内路径> "<说明>" 添加标记。`),
    },
  ]
}

export default definePlugin({
  contract: CONTRACT,
  name: NAME,
  version: '0.1.0',
  summary: tr`Agent 为条目添加标记，在插件页面中集中查看。`,
  cognition: { title: TITLE, text: cognition },
  storage: [{ dir: 'facts', kind: 'body' }],
  statements: [NAME],
  ownerCommands: [list],
  views: [{ id: PAGE, title: TITLE, icon: 'bookmark', nav: true, filters: [] }],
  ui: fileURLToPath(new URL('./ui/', import.meta.url)),

  /** `say {{name}} <库内路径> "<说明>"`: the thing must be in the library. */
  async onSay(req, ctx) {
    if (req.about === null || req.text === null) return refused(tr`需指定条目和说明：say ${NAME} <库内路径> "<说明>"`)
    const at = await ctx.tools.resolve(req.about)
    const [thing] = at === null || at.region !== 'content' ? [] : await ctx.tools.what([at.path])
    if (at === null || (thing?.kind !== 'file' && thing?.kind !== 'bundle')) return refused(tr`资料库中不存在该条目：${req.about}`)
    const store = marks(ctx)
    await store.append([store.stamp(ctx, { path: at.path, text: req.text })])
    return { outcome: 'heard', note: tr`已为 ${at.path} 添加标记。` }
  },

  /** Views read and never write: the page is drawn from the records as they are. */
  async onView(req, ctx) {
    if (req.view !== PAGE) return { title: TITLE, subtitle: null, blocks: [{ kind: 'empty', title: tr`页面不存在`, hint: req.view }] }
    const all = (await marks(ctx).read()).records
    return { title: TITLE, subtitle: tr`${all.length} 条`, blocks: page(all) }
  },
})
