// A plugin project's translations, as its conformance check `languages` and `npm run i18n` read them.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { problemText, projectLanguages, projectProblems, syncProject } from '../src/testkit/languages.js'

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(process.env.PNEUMA_BASE_TEST_TMP ?? '/tmp', 'pb-languages-'))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const catalog = (entries: Record<string, string>) => `import type { Catalog } from '@pneuma-base/sdk'\n\nexport default ${JSON.stringify(entries, null, 2)} satisfies Catalog\n`

const CODE = {
  'src/tr.ts': "export const tr = (s: TemplateStringsArray, ...v: unknown[]) => String(s)\n",
  'src/index.ts': "import { tr } from './tr.js'\nexport const a = (n: number, p: string) => [tr`已检查 ${n} 个链接`, tr`${p} 已归档`, tr`暂无标记`]\n",
  'src/cognition.md': '## 标记：说明\n\n此资料库已启用**标记**插件。pneuma-base @{{授权的名字}} say marks\n',
}

describe('a plugin project in three languages', () => {
  it('lacks each key its code says that a catalog has no translation for, a translation that drops a placeholder, a key no longer said, a text without its translation, with other markers, or not opening as a cognition section in its language, and a page with words of its own', async () => {
    const root = project({
      ...CODE,
      'src/locales/en.ts': catalog({ '已检查 {0} 个链接': 'Checked {0} {0|link|links}', '{0} 已归档': 'Archived', 暂无标记: 'No marks', 旧的: 'Old' }),
      'src/locales/ja.ts': catalog({ '已检查 {0} 个链接': '{0} 件のリンクを確認しました', '{0} 已归档': '{0} をアーカイブしました' }),
      'src/en/cognition.md': '## Marks: notes\n\nThis library has the **Marks** plugin enabled. pneuma-base @{{grant}} say marks\n',
      'src/notes.md': '## 备注：说明\n\n此资料库已启用**备注**插件。\n',
      'src/ja/notes.md': '## 備考：説明\n\n備考プラグインが有効です。\n',
      'src/en/notes.md': '## Notes: what\n\nThis library has the **Notes** plugin enabled.\n',
      'src/ui/panel.html': '<!-- 面板：注释里的字不算 -->\n<p id="count"></p>\n<button>列出全部</button>\n<script>\n  // 这一行也是注释\n  el.textContent = words.count\n</script>\n',
    })
    expect(projectLanguages(root)).toEqual({ source: 'zh', catalogs: ['ja', 'en'] })
    expect((await projectProblems(root))?.map(problemText)).toEqual([
      'src/locales/ja.ts：没有译文："暂无标记"',
      'src/locales/en.ts：译文的占位符和键不同："{0} 已归档" → "Archived"',
      'src/locales/en.ts：代码已不再说这个键："旧的"',
      'src/ja/cognition.md：缺少 src/cognition.md 的译文',
      'src/en/cognition.md：{{…}} 标记和 src/cognition.md 不同',
      'src/ja/notes.md：开头不是这种语言的认知段：「## <功能>：<用法>」之后第一句应为「このライブラリでは**<标题>**プラグインが有効です。」，<标题> 是插件标题在这种语言里的译文',
      'src/ui/panel.html:3：页面里有自己的文字："<button>列出全部</button>"。页面上的字由插件经 tr 写好，放进块的 data',
    ])
  })

  it('writes both catalogs with every key its code says, in order, keeping the translations they had; the source is the language the catalogs leave out', async () => {
    const root = project({ ...CODE, 'src/locales/zh.ts': catalog({ 'Checked {0} links': '已检查 {0} 个链接' }), 'src/locales/ja.ts': catalog({}) })
    expect(projectLanguages(root)).toEqual({ source: 'en', catalogs: ['zh', 'ja'] })
    const fresh = project(CODE)
    expect(await syncProject(fresh)).toEqual(['src/locales/ja.ts: 3 个键，3 个待翻译', 'src/locales/en.ts: 3 个键，3 个待翻译'])
    writeFileSync(join(fresh, 'src/locales/en.ts'), catalog({ '已检查 {0} 个链接': 'Checked {0} {0|link|links}' }))
    await syncProject(fresh)
    expect(readFileSync(join(fresh, 'src/locales/en.ts'), 'utf8')).toContain('  // index.ts\n  "已检查 {0} 个链接": "Checked {0} {0|link|links}",\n  "{0} 已归档": "",\n  "暂无标记": "",\n')
  })

  it('speaks one language without src/locales/, and says what is wrong with catalogs that name no one source', async () => {
    expect(await projectProblems(project(CODE))).toBeNull()
    expect((await projectProblems(project({ ...CODE, 'src/locales/en.ts': catalog({}) })))?.map(problemText)).toEqual(['src/locales/ 中有 en.ts：应有另外两种语言各一个，代码用第三种写（zh、ja、en）'])
  })
})
