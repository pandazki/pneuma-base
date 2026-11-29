#!/usr/bin/env node
// The product's text in three languages. The Chinese in the code is the key: every literal that holds
// it goes through `tr`, and each unit's src/locales/en.ts and ja.ts translate those keys.
//
//   node scripts/i18n.mjs wrap [<file>…]   put each Chinese literal of a unit's files through tr (all units without files)
//   node scripts/i18n.mjs sync             write each unit's catalogs: keys in the order the code says them, translations kept
//   node scripts/i18n.mjs check            fail on an untranslated key, a translation that drops or invents a placeholder,
//                                          a stale catalog, Chinese outside tr, or a cognition text without its en/ and ja/
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join, relative, dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const LANGUAGES = ['en', 'ja']

/**
 * Each body of product text, with its own `tr` and catalogs. `sdk`: where its catalogs take the type
 * Catalog from, the package it depends on. `web`: imports without extensions. `skip`: folders that are
 * not product text.
 */
const UNITS = [
  { dir: 'packages/cli/src', sdk: '@pneuma-base/sdk' },
  { dir: 'packages/kernel/src', sdk: '@pneuma-base/sdk' },
  { dir: 'packages/sdk/src', sdk: '../i18n.js', skip: ['testkit'] },
  { dir: 'packages/plugin-deploy/src', sdk: '@pneuma-base/sdk' },
  { dir: 'packages/plugin-ledger/src', sdk: '@pneuma-base/kernel' },
  { dir: 'packages/plugin-search/src', sdk: '@pneuma-base/kernel' },
  { dir: 'packages/plugin-sync/src', sdk: '@pneuma-base/kernel' },
  { dir: 'packages/plugin-version/src', sdk: '@pneuma-base/kernel' },
  { dir: 'packages/viewer/src', sdk: '@pneuma-base/kernel' },
  { dir: 'packages/viewer/web/src', sdk: '@pneuma-base/sdk/i18n', web: true },
]

/**
 * Chinese literals that are data, not text: what a file is matched against, a marker another file
 * replaces, a word read from input. Each is `<file in its unit>: [<the literal's value>…]`.
 */
const DATA = {
  'packages/kernel/src/cognition.ts': ['{{授权的名字}}', '{{同名时怎么办}}', '{{库的路径}}', '{{命令}}'],
}

const HAN = /[\u3000-\u303f\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]/
const unitOf = (file) => UNITS.find((u) => file.startsWith(`${u.dir}/`))

function sources(unit) {
  const out = []
  const walk = (dir) => {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const path = `${dir}/${e.name}`
      if (e.isDirectory()) {
        if (e.name !== 'locales' && !(unit.skip ?? []).some((s) => path === `${unit.dir}/${s}`)) walk(path)
      } else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') && path !== `${unit.dir}/tr.ts`) out.push(path)
    }
  }
  walk(unit.dir)
  return out.sort()
}

const parse = (file) => ts.createSourceFile(file, readFileSync(join(ROOT, file), 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)

const isTr = (node) => ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === 'tr'
const templateParts = (node) => (ts.isNoSubstitutionTemplateLiteral(node) ? [node.text] : [node.head.text, ...node.templateSpans.map((s) => s.literal.text)])
const keyOf = (parts) => parts.reduce((key, part, i) => (i === 0 ? part : `${key}{${i - 1}}${part}`), '')

/** Where a string literal is a name or a type, never text. */
function isName(node) {
  const p = node.parent
  return (
    ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isExternalModuleReference(p) ||
    ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isEnumMember(p)) && p.name === node) ||
    (ts.isElementAccessExpression(p) && p.argumentExpression === node)
  )
}

/**
 * The Chinese literals of a file that are not in tr: `{ node, kind, text }`. kind `string`, `template`
 * (already a template, tr goes in front), `jsx` (text between tags) or `attribute` (a JSX attribute's string).
 */
function untranslated(file, sf) {
  const data = new Set(DATA[file] ?? [])
  const found = []
  const visit = (node) => {
    if (isTr(node)) {
      if (ts.isTemplateExpression(node.template)) for (const span of node.template.templateSpans) visit(span.expression)
      return
    }
    if (ts.isStringLiteral(node) && HAN.test(node.text) && !isName(node) && !data.has(node.text)) {
      found.push({ node, kind: ts.isJsxAttribute(node.parent) ? 'attribute' : 'string', text: node.text })
    } else if ((ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) && !ts.isTaggedTemplateExpression(node.parent)) {
      const parts = templateParts(node)
      if (parts.some((p) => HAN.test(p)) && !data.has(keyOf(parts))) found.push({ node, kind: 'template', text: keyOf(parts) })
    } else if (ts.isJsxText(node) && HAN.test(node.text)) {
      found.push({ node, kind: 'jsx', text: node.text.trim() })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

const COMPARING = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken])
const comparedOrCase = (node) => ts.isCaseClause(node.parent) || (ts.isBinaryExpression(node.parent) && COMPARING.has(node.parent.operatorToken.kind))

/** A cooked string as the body of a template literal. */
const asTemplate = (s) => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')

function wrap(file) {
  const unit = unitOf(file)
  const sf = parse(file)
  const text = sf.getFullText()
  const edits = []
  for (const { node, kind, text: value } of untranslated(file, sf)) {
    const start = node.getStart(sf)
    if (comparedOrCase(node)) console.log(`${file}:${sf.getLineAndCharacterOfPosition(start).line + 1}  compared or a case label, check it is text: ${JSON.stringify(value).slice(0, 60)}`)
    if (kind === 'template') edits.push({ start, end: start, insert: 'tr' })
    else if (kind === 'string') edits.push({ start, end: node.getEnd(), insert: `tr\`${asTemplate(value)}\`` })
    else if (kind === 'attribute') edits.push({ start, end: node.getEnd(), insert: `{tr\`${asTemplate(value)}\`}` })
    else {
      const raw = node.getText(sf)
      const lead = raw.match(/^\s*/)[0]
      const trail = raw.match(/\s*$/)[0]
      edits.push({ start, end: node.getEnd(), insert: `${lead}{tr\`${asTemplate(value)}\`}${trail}` })
    }
  }
  if (edits.length === 0) return 0
  if (!/\bimport \{ tr \} from /.test(text)) {
    const target = relative(dirname(join(ROOT, file)), join(ROOT, unit.dir, unit.web ? 'tr' : 'tr.js')).split(sep).join('/')
    const line = `import { tr } from '${target.startsWith('.') ? target : `./${target}`}'`
    const imports = sf.statements.filter((s) => ts.isImportDeclaration(s))
    const at = imports.length > 0 ? imports[imports.length - 1].getEnd() : 0
    edits.push({ start: at, end: at, insert: at === 0 ? `${line}\n` : `\n${line}` })
  }
  let out = text
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.insert + out.slice(e.end)
  writeFileSync(join(ROOT, file), out)
  return edits.length
}

/** The keys of a unit in the order its code says them, each with the files that say it. */
function keysOf(unit) {
  const keys = new Map()
  for (const file of sources(unit)) {
    const sf = parse(file)
    const visit = (node) => {
      if (isTr(node)) {
        const key = keyOf(templateParts(node.template))
        if (!keys.has(key)) keys.set(key, file)
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return keys
}

const catalogPath = (unit, lang) => join(ROOT, unit.dir, 'locales', `${lang}.ts`)

/** A catalog file's translations, by key; empty when there is no file yet. */
function readCatalog(unit, lang) {
  const path = catalogPath(unit, lang)
  if (!existsSync(path)) return new Map()
  const sf = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const out = new Map()
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.name) && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) {
      out.set(node.name.text, node.initializer.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

const NAMES = { en: 'English', ja: 'Japanese' }

function writeCatalog(unit, lang, keys, said) {
  const lines = [`// ${NAMES[lang]} for ${unit.dir}. Keys are the Chinese in the code, in the order it says them; node scripts/i18n.mjs sync keeps them in step.`, `import type { Catalog } from '${unit.sdk}'`, '', 'export default {']
  let last = null
  for (const [key, file] of keys) {
    if (file !== last) lines.push(`  // ${relative(join(ROOT, unit.dir), join(ROOT, file))}`)
    last = file
    lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(said.get(key) ?? '')},`)
  }
  lines.push('} satisfies Catalog', '')
  writeFileSync(catalogPath(unit, lang), lines.join('\n'))
}

/** The texts an agent reads, each in Chinese beside its en/ and ja/ translations: `{ file, lang }` for each translation it needs. */
const cognitionFiles = () =>
  readdirSync(join(ROOT, 'packages')).flatMap((pkg) => {
    const dir = `packages/${pkg}/cognition`
    if (!existsSync(join(ROOT, dir))) return []
    return readdirSync(join(ROOT, dir)).filter((n) => /\.(md|txt)$/.test(n)).flatMap((n) => LANGUAGES.map((lang) => ({ file: `${dir}/${n}`, lang })))
  })
const markers = (text) => [...text.matchAll(/\{\{[^}]+\}\}/g)].map((m) => m[0]).sort().join(' ')

const placeholders = (s) => [...s.matchAll(/\{(\d+)(?:\|[^|}]*\|[^}]*)?\}/g)].map((m) => m[1]).sort()
const sameSet = (a, b) => new Set(a).size === new Set(b).size && [...new Set(a)].every((x) => b.includes(x))

function check() {
  const problems = []
  for (const unit of UNITS) {
    for (const file of sources(unit)) for (const { node, text } of untranslated(file, parse(file))) problems.push(`${file}:${node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1}  not through tr: ${JSON.stringify(text).slice(0, 80)}`)
    const keys = keysOf(unit)
    for (const lang of LANGUAGES) {
      const said = readCatalog(unit, lang)
      for (const key of keys.keys()) {
        const value = said.get(key)
        if (!value) problems.push(`${unit.dir}/locales/${lang}.ts  untranslated: ${JSON.stringify(key).slice(0, 80)}`)
        else if (!sameSet(placeholders(key), placeholders(value))) problems.push(`${unit.dir}/locales/${lang}.ts  placeholders differ: ${JSON.stringify(key).slice(0, 60)} → ${JSON.stringify(value).slice(0, 60)}`)
      }
      for (const key of said.keys()) if (!keys.has(key)) problems.push(`${unit.dir}/locales/${lang}.ts  stale: ${JSON.stringify(key).slice(0, 80)}`)
    }
  }
  for (const { file, lang } of cognitionFiles()) {
    const translated = join(dirname(file), lang, file.split('/').pop())
    if (!existsSync(join(ROOT, translated))) problems.push(`${translated}  missing`)
    else if (markers(readFileSync(join(ROOT, file), 'utf8')) !== markers(readFileSync(join(ROOT, translated), 'utf8'))) problems.push(`${translated}  its {{…}} markers differ from ${file}`)
  }
  for (const p of problems) console.log(p)
  console.log(problems.length === 0 ? 'i18n: every text is translated' : `i18n: ${problems.length} problem(s); node scripts/i18n.mjs sync, then translate`)
  return problems.length === 0
}

const [command, ...files] = process.argv.slice(2)
if (command === 'wrap') {
  const targets = files.length > 0 ? files.map((f) => relative(ROOT, join(process.cwd(), f)).split(sep).join('/')) : UNITS.flatMap(sources)
  let n = 0
  for (const file of targets) {
    if (!unitOf(file)) throw new Error(`${file} is in no unit of scripts/i18n.mjs`)
    n += wrap(file)
  }
  console.log(`wrapped ${n} literal(s) in ${targets.length} file(s)`)
} else if (command === 'sync') {
  for (const unit of UNITS) {
    const keys = keysOf(unit)
    for (const lang of LANGUAGES) writeCatalog(unit, lang, keys, readCatalog(unit, lang))
    console.log(`${unit.dir}: ${keys.size} key(s)`)
  }
} else if (command === 'check') {
  process.exitCode = check() ? 0 : 1
} else {
  console.error('usage: node scripts/i18n.mjs wrap [<file>…] | sync | check')
  process.exitCode = 2
}
