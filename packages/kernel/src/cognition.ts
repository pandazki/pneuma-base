import { eachPlugin } from './pipeline.js'
import { quote } from './requests.js'
import { localizedText, type Context, type Library, type PluginName, type PluginProblem } from '@pneuma-base/sdk'
import { tr } from './tr.js'

// The texts live in packages/kernel/cognition/, next to src/ and dist/.
const COGNITION = new URL('../cognition/', import.meta.url)
const text = (name: string): string => localizedText(COGNITION, name)

const GRANT_NAME = '{{授权的名字}}'
const SAME_NAME = '{{同名时怎么办}}'
const LIBRARY_PATH = '{{库的路径}}'
const COMMAND = '{{命令}}'

/** The description is a file of the library, not of one grant, so it names the grant generically. */
const DESCRIPTION_GRANT_NAME = tr`<授权名称>`

/**
 * PNEUMA-BASE.md, assembled only from the configuration and the enabled plugins' cognition
 * sections (K6): the kernel's intro, each plugin's section in configuration order, followed by the
 * paragraph it gave from its own records, the kernel's rules, and the current configuration. The
 * same-name sentence says what an enabled plugin with `revise` keeps: nothing, some items, or every
 * replaced item.
 */
function assembleDescription(library: Pick<Library, 'config' | 'plugins'>, paragraphs: ReadonlyMap<PluginName, string>): string {
  const sameName = text(`3-same-name-${replacedKept(library.plugins)}.txt`).trim()
  const parts = [
    text('1-kernel-intro.md'),
    ...library.plugins.flatMap((p) => {
      const paragraph = paragraphs.get(p.name)
      return p.cognition ? [paragraph === undefined ? p.cognition.text : `${p.cognition.text.trimEnd()}\n\n${paragraph}`] : []
    }),
    text('3-kernel-rules.md').replace(SAME_NAME, sameName),
    library.config.plugins.length === 0 ? text('4-config-bare.md') : configuration(library),
  ]
  return `${parts.map((p) => p.trimEnd()).join('\n\n').replaceAll(GRANT_NAME, DESCRIPTION_GRANT_NAME)}\n`
}

/**
 * The description as the library's plugins describe themselves now: each one with a cognition section
 * is asked for its paragraph (`onDescribe`). One that throws, or answers something other than text or
 * null, adds nothing and is its problem (K8).
 */
export async function describeLibrary(ctx: Context): Promise<{ text: string; problems: PluginProblem[] }> {
  const said = await eachPlugin(ctx, async (plugin, pctx) => {
    const paragraph = plugin.cognition && plugin.onDescribe ? await plugin.onDescribe(pctx) : null
    if (paragraph !== null && typeof paragraph !== 'string') throw new Error(tr`onDescribe 的答复须为字符串或 null：${JSON.stringify(paragraph)}`)
    return paragraph?.trim() || null
  })
  return { text: assembleDescription(ctx.library, new Map(said.values.map(({ plugin, value }) => [plugin, value]))), problems: said.problems }
}

/** What happens to a replaced item's content with these plugins: no plugin keeps a copy, one keeps copies of some items, or one keeps a copy of every one. */
function replacedKept(plugins: Library['plugins']): 'bare' | 'some' | 'every' {
  const revisers = plugins.filter((p) => p.revise)
  if (revisers.length === 0) return 'bare'
  return revisers.some((p) => p.keeps === 'every') ? 'every' : 'some'
}

function configuration(library: Pick<Library, 'config' | 'plugins'>): string {
  const lines = library.config.plugins.map((name) => {
    const plugin = library.plugins.find((p) => p.name === name)
    if (!plugin) return tr`- \`${name}\`：此 pneuma-base 中没有该插件，暂不生效`
    return tr`- \`${name}\`：${plugin.cognition?.title ?? tr`无说明`}`
  })
  return [tr`## 资料库当前配置`, '', tr`已启用以下插件，说明见上文：`, '', ...lines].join('\n')
}

/**
 * The skill file for one grant: the library's location, the grant's name, and the command as this
 * machine runs it (the launcher, by absolute path), pointing at the description. The skill is a file
 * of one machine; the description, which names `pneuma-base`, is the library's and travels with it.
 */
export function skillText(grantName: string, libraryRoot: string, launcher: string): string {
  return text('SKILL.md').replaceAll(GRANT_NAME, grantName).replaceAll(LIBRARY_PATH, libraryRoot).replaceAll(COMMAND, quote(launcher))
}
