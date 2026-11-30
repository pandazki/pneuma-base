// The text a body of code says through `tr`, and its catalogs: the keys the code says, the translations
// a catalog holds, and what is missing, stale or does not fit. The product's scripts/i18n.mjs, a
// plugin's conformance check `languages` and its `npm run i18n` share this. Node runs this file as it is
// written (scripts/i18n.mjs imports it from src), so at run time it imports nothing of the sdk.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Locale } from '../i18n.js'

type TS = typeof import('typescript')

let loaded: TS | null = null

/** The TypeScript compiler, which reads the code; a plugin project has it among its tools. */
async function typescript(): Promise<TS> {
  if (loaded === null) {
    try {
      loaded = (await import('typescript')).default
    } catch {
      throw new Error('读取插件的文字需要 typescript：npm install --save-dev typescript')
    }
  }
  return loaded
}

const LANGUAGES: readonly Locale[] = ['zh', 'ja', 'en']
const NAMES: Record<Locale, string> = { zh: 'Chinese', ja: 'Japanese', en: 'English' }

/** The code files under `dir` that may say text: .ts, .tsx, .js, .mjs, not declarations, not the catalogs in `locales/`, not `tr.ts`, not the subfolders `skip` names. */
export function codeFiles(dir: string, skip: readonly string[] = []): string[] {
  const out: string[] = []
  const walk = (at: string) => {
    for (const e of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, e.name)
      if (e.isDirectory()) {
        if (e.name !== 'locales' && !skip.some((s) => path === join(dir, s))) walk(path)
      } else if (/\.(tsx?|m?js)$/.test(e.name) && !e.name.endsWith('.d.ts') && path !== join(dir, 'tr.ts')) out.push(path)
    }
  }
  walk(dir)
  return out.sort()
}

/** The keys `files` say through `tr`, in the order they say them, each with the first file that says it. */
export async function keysOf(files: readonly string[]): Promise<Map<string, string>> {
  const ts = await typescript()
  const keys = new Map<string, string>()
  for (const file of files) {
    const kind = file.endsWith('x') ? ts.ScriptKind.TSX : /\.m?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS
    const visit = (node: import('typescript').Node) => {
      if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === 'tr') {
        const t = node.template
        const parts = ts.isNoSubstitutionTemplateLiteral(t) ? [t.text] : [t.head.text, ...t.templateSpans.map((s) => s.literal.text)]
        const key = parts.reduce((k, part, i) => (i === 0 ? part : `${k}{${i - 1}}${part}`), '')
        if (!keys.has(key)) keys.set(key, file)
      }
      ts.forEachChild(node, visit)
    }
    visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, kind))
  }
  return keys
}

/** A catalog file's translations by key; empty when there is no file. */
export async function readCatalog(file: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (!existsSync(file)) return out
  const ts = await typescript()
  const visit = (node: import('typescript').Node) => {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) {
      out.set(node.name.text, node.initializer.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true))
  return out
}

/**
 * A catalog file: `heading` as its first line, the keys in the order the code says them, under a
 * comment naming the file (relative to `dir`) that says them first, each with its translation or ''.
 */
export function catalogSource(heading: string, importFrom: string, dir: string, keys: ReadonlyMap<string, string>, said: ReadonlyMap<string, string>): string {
  const lines = [`// ${heading}`, `import type { Catalog } from '${importFrom}'`, '', 'export default {']
  let last: string | null = null
  for (const [key, file] of keys) {
    if (file !== last) lines.push(`  // ${relative(dir, file)}`)
    last = file
    lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(said.get(key) ?? '')},`)
  }
  lines.push('} satisfies Catalog', '')
  return lines.join('\n')
}

/**
 * What is wrong with a translation: in a catalog (`file`), a `key` the code says that has no
 * translation, a translation whose placeholders differ from its key's, a key the code no longer says;
 * a text file's translation (`file`) that is missing, whose {{…}} markers differ from its `source`'s,
 * or that does not open as a cognition section in its language does. Each consumer words it.
 */
export type LanguageProblem =
  | { kind: 'untranslated' | 'stale'; file: string; key: string }
  | { kind: 'placeholders'; file: string; key: string; value: string }
  | { kind: 'missing' | 'markers' | 'opening'; file: string; source: string; lang: Locale }
  | { kind: 'catalogs'; file: string; found: Locale[] }
  | { kind: 'page'; file: string; line: number; text: string }

const placeholders = (s: string) => [...s.matchAll(/\{(\d+)(?:\|[^|}]*\|[^}]*)?\}/g)].map((m) => m[1] as string).sort()
const sameSet = (a: readonly string[], b: readonly string[]) => new Set(a).size === new Set(b).size && [...new Set(a)].every((x) => b.includes(x))
/** What is wrong with the catalog `file` against the keys its code says. */
export function catalogProblems(file: string, keys: ReadonlyMap<string, unknown>, said: ReadonlyMap<string, string>): LanguageProblem[] {
  const problems: LanguageProblem[] = []
  for (const key of keys.keys()) {
    const value = said.get(key)
    if (!value) problems.push({ kind: 'untranslated', file, key })
    else if (!sameSet(placeholders(key), placeholders(value))) problems.push({ kind: 'placeholders', file, key, value })
  }
  for (const key of said.keys()) if (!keys.has(key)) problems.push({ kind: 'stale', file, key })
  return problems
}

const markers = (text: string) => [...text.matchAll(/\{\{[^}]+\}\}/g)].map((m) => m[0]).sort().join(' ')

/** The first sentence of a cognition section in each language, `title` its plugin's title in that language (PLUGINS.md 3.1). */
export const OPENING: Record<Locale, (title: string) => string> = {
  zh: (title) => `此资料库已启用**${title}**插件。`,
  ja: (title) => `このライブラリでは**${title}**プラグインが有効です。`,
  en: (title) => `This library has the **${title}** plugin enabled.`,
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Whether `text`, with its author notes left out, opens as a cognition section in `lang`: a heading `## <what>：<use>` (`:` in English), then the opening sentence with some title. */
function opensAsCognition(text: string, lang: Locale): boolean {
  const [heading = '', ...rest] = text.replace(/<!--[\s\S]*?-->\n*/g, '').trimStart().split('\n')
  const [before, after] = OPENING[lang]('\u0000').split('\u0000') as [string, string]
  return /^## \S.*[：:]\s?\S/u.test(heading) && new RegExp(`^${escaped(before)}.+?${escaped(after)}`).test(rest.join('\n').trimStart())
}

/**
 * The texts an agent reads in `dir` (*.md, *.txt), each without its translation into one of
 * `languages` at `<dir>/<lang>/<name>`, or with other {{…}} markers than it; a text that opens as a
 * cognition section, with a translation that does not in its language. Paths relative to `base`.
 */
export function textFileProblems(dir: string, languages: readonly Locale[], base: string, source: Locale = 'zh'): LanguageProblem[] {
  if (!existsSync(dir)) return []
  const problems: LanguageProblem[] = []
  for (const name of readdirSync(dir).filter((n) => /\.(md|txt)$/.test(n)).sort()) {
    const text = readFileSync(join(dir, name), 'utf8')
    const from = relative(base, join(dir, name))
    for (const lang of languages) {
      const translated = join(dir, lang, name)
      const file = relative(base, translated)
      if (!existsSync(translated)) {
        problems.push({ kind: 'missing', file, source: from, lang })
        continue
      }
      const said = readFileSync(translated, 'utf8')
      if (markers(text) !== markers(said)) problems.push({ kind: 'markers', file, source: from, lang })
      if (opensAsCognition(text, source) && !opensAsCognition(said, lang)) problems.push({ kind: 'opening', file, source: from, lang })
    }
  }
  return problems
}

/** The script each source language is written in, as far as a page can be told to hold it; English cannot. */
const SCRIPT: Partial<Record<Locale, RegExp>> = { zh: /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/, ja: /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/ }

/**
 * The lines of the pages a plugin draws itself (*.html under `dir`) that hold text in `source`'s
 * script outside comments. A page has no words of its own: the plugin writes them through tr and
 * sends them in the block's data. Paths relative to `base`.
 */
export function pageProblems(dir: string, source: Locale, base: string): LanguageProblem[] {
  const script = SCRIPT[source]
  if (script === undefined || !existsSync(dir)) return []
  const problems: LanguageProblem[] = []
  for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((n) => n.endsWith('.html')).sort()) {
    const text = readFileSync(join(dir, name), 'utf8').replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '))
    text.split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\/?\*)/.test(line) || !script.test(line)) return
      problems.push({ kind: 'page', file: relative(base, join(dir, name)), line: i + 1, text: line.trim() })
    })
  }
  return problems
}

/**
 * The languages a plugin project speaks, by its `src/locales/`: a catalog for each of two languages,
 * and the code written in the third. null when it has no `src/locales/` and so speaks one language;
 * a string when its catalogs say no one source.
 */
export function projectLanguages(project: string): { source: Locale; catalogs: Locale[] } | LanguageProblem | null {
  const dir = join(project, 'src', 'locales')
  if (!existsSync(dir)) return null
  const catalogs = LANGUAGES.filter((l) => existsSync(join(dir, `${l}.ts`)))
  const source = LANGUAGES.filter((l) => !catalogs.includes(l))
  if (source.length !== 1) return { kind: 'catalogs', file: 'src/locales/', found: catalogs }
  return { source: source[0] as Locale, catalogs }
}

const projectKeys = (project: string) => keysOf(codeFiles(join(project, 'src')))
const catalogFile = (project: string, lang: Locale) => join(project, 'src', 'locales', `${lang}.ts`)

/**
 * What a plugin project's translations lack: in each catalog of `src/locales/`, the keys its code
 * says through `tr` that have no translation, whose placeholders differ, or that the code no longer
 * says; and each text in `src/` without its translations in `src/<lang>/`. null for a project that
 * speaks one language.
 */
export async function projectProblems(project: string): Promise<LanguageProblem[] | null> {
  const languages = projectLanguages(project)
  if (languages === null) return null
  if ('kind' in languages) return [languages]
  const keys = await projectKeys(project)
  const problems: LanguageProblem[] = []
  for (const lang of languages.catalogs) problems.push(...catalogProblems(relative(project, catalogFile(project, lang)), keys, await readCatalog(catalogFile(project, lang))))
  problems.push(...textFileProblems(join(project, 'src'), languages.catalogs, project, languages.source))
  problems.push(...pageProblems(join(project, 'src', 'ui'), languages.source, project))
  return problems
}

const quoted = (s: string, n: number) => JSON.stringify(s).slice(0, n)

/** A problem in the words of the test kit, which speaks Chinese as PLUGINS.md does. */
export function problemText(p: LanguageProblem): string {
  switch (p.kind) {
    case 'untranslated':
      return `${p.file}：没有译文：${quoted(p.key, 80)}`
    case 'placeholders':
      return `${p.file}：译文的占位符和键不同：${quoted(p.key, 60)} → ${quoted(p.value, 60)}`
    case 'stale':
      return `${p.file}：代码已不再说这个键：${quoted(p.key, 80)}`
    case 'missing':
      return `${p.file}：缺少 ${p.source} 的译文`
    case 'markers':
      return `${p.file}：{{…}} 标记和 ${p.source} 不同`
    case 'opening':
      return `${p.file}：开头不是这种语言的认知段：「## <功能>：<用法>」之后第一句应为「${OPENING[p.lang]('<标题>')}」，<标题> 是插件标题在这种语言里的译文`
    case 'page':
      return `${p.file}:${p.line}：页面里有自己的文字：${quoted(p.text, 80)}。页面上的字由插件经 tr 写好，放进块的 data`
    case 'catalogs':
      return `${p.file} 中有 ${p.found.length === 0 ? '0 个目录' : p.found.map((l) => `${l}.ts`).join('、')}：应有另外两种语言各一个，代码用第三种写（${LANGUAGES.join('、')}）`
  }
}

/**
 * Writes the catalogs of a plugin project, `src/locales/<lang>.ts` for each language but `source`:
 * the keys its code says through `tr` in the order it says them, the translations they had kept, a
 * new key left ''. `source` is the language the code is written in, by default the one the existing
 * catalogs leave out, else Chinese. Returns a line for each catalog written.
 */
export async function syncProject(project: string, source?: Locale): Promise<string[]> {
  const known = projectLanguages(project)
  const from = source ?? (known !== null && !('kind' in known) ? known.source : 'zh')
  const keys = await projectKeys(project)
  mkdirSync(join(project, 'src', 'locales'), { recursive: true })
  const out: string[] = []
  for (const lang of LANGUAGES.filter((l) => l !== from)) {
    const file = catalogFile(project, lang)
    const said = await readCatalog(file)
    const heading = `${NAMES[lang]}. Keys are the text in the code, in the order it says them; npm run i18n keeps them in step.`
    writeFileSync(file, catalogSource(heading, '@pneuma-base/sdk', join(project, 'src'), keys, said))
    out.push(`${relative(project, file)}: ${keys.size} 个键，${[...keys.keys()].filter((k) => !said.get(k)).length} 个待翻译`)
  }
  return out
}
