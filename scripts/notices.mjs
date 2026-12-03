// Writes THIRD-PARTY-NOTICES.md: the name, version, license, source and license text of the work of
// others that a release carries, read from what is really bundled:
//   the management pages   the modules the bundler puts in packages/viewer's page (an in-memory build of
//                          web/vite.config.ts), the packages the pages' own CSS imports (Tailwind inlines
//                          them, so the bundler does not list them), and a NOTICE.md beside any bundled
//                          file of this repository (the agent icons)
//   storage's programs     the crates that core/'s two programs link (cargo metadata, from the lock file
//                          and the local registry)
//   --package <dir>        the npm packages inside a staged package's node_modules/, this repository's
//                          own packages left out
//   --node <path>          the Node program the app carries: its LICENSE sits beside bin/ in nodejs.org's
//                          archive, unpacked whole
// It fails when a component has no license it can find, or a license not in LICENSES: a person decides.
// usage: node scripts/notices.mjs --out <file> [--package <dir>] [--node <path>]
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const repo = fileURLToPath(new URL('..', import.meta.url))

/** The licenses a person has accepted for what a release carries, by SPDX id. */
const LICENSES = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'OFL-1.1', 'Unlicense', 'Unicode-3.0', 'Zlib', 'EPL-2.0']
/** What a package does not say itself, written down by a person from its repository. */
const CLARIFIED = {
  // package.json declares no license; the package's `license` file is the MIT License.
  khroma: { license: 'MIT' },
  // Neither package carries a license file; their repository's, at commit 627e579, is in scripts/licenses/.
  'marked-alert': { text: 'scripts/licenses/marked-extensions.txt' },
  'marked-footnote': { text: 'scripts/licenses/marked-extensions.txt' },
}
/** Licenses that ask that the recipient is told where the source is; each such package needs its address in SOURCE. */
const SOURCE_OFFER = ['EPL-2.0']
/** The address of a package's source at a version, for the packages under a license in SOURCE_OFFER. */
const SOURCE = { elkjs: (version) => `https://github.com/kieler/elkjs/tree/${version}` }
/** The programs of core/ that the command line's package carries (scripts/pack-dist.mjs). */
const PROGRAMS = ['pneuma-base-core', 'pneuma-base-contract']
/** The files at a package's root that hold its license. */
const LICENSE_FILE = /^(licen[cs]e|copying|unlicense|notice)([-._].*)?$/i

/**
 * A piece of the work of others: `license` as it declares it, `under` the part of it this release takes,
 * `offer` the address of its source where that license asks for one.
 * @typedef {{ name: string, version: string, license: string, source: string, texts: string[], under?: string, offer?: string }} Component
 */

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const problems = []

/** The licenses of an expression, ranked by the latest of them in LICENSES. */
const rank = (expression) => Math.max(...expression.split(' AND ').map((part) => LICENSES.indexOf(part.split(' ')[0])))

/** The part of an SPDX expression this release takes (of its accepted alternatives, the earliest in LICENSES), or null. */
function accepted(expression) {
  const tokens = expression.replaceAll('/', ' OR ').match(/[()]|[^\s()]+/g) ?? []
  let at = 0
  const atom = () => {
    if (tokens[at] === '(') {
      at++
      const inner = or()
      at++
      return inner
    }
    let license = tokens[at++]
    if (tokens[at] === 'WITH') {
      license += ` WITH ${tokens[at + 1]}`
      at += 2
    }
    return LICENSES.includes(license.split(' ')[0]) ? license : null
  }
  const and = () => {
    const parts = [atom()]
    while (tokens[at] === 'AND') {
      at++
      parts.push(atom())
    }
    return parts.includes(null) ? null : parts.join(' AND ')
  }
  const or = () => {
    let chosen = and()
    while (tokens[at] === 'OR') {
      at++
      const next = and()
      if (next !== null && (chosen === null || rank(next) < rank(chosen))) chosen = next
    }
    return chosen
  }
  return or()
}

/** An https address for a package.json `repository` or a Cargo `repository`. */
function address(repository) {
  let url = typeof repository === 'string' ? repository : repository?.url
  if (!url) return undefined
  url = url.replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://').replace(/^ssh:\/\/git@/, 'https://').replace(/^git@([^:]+):/, 'https://$1/')
  if (url.startsWith('github:')) url = `https://github.com/${url.slice('github:'.length)}`
  else if (/^[\w.-]+\/[\w.-]+$/.test(url)) url = `https://github.com/${url}`
  return url
}

/** The license texts at a package's root. */
function licenseTexts(dir) {
  return readdirSync(dir)
    .filter((name) => LICENSE_FILE.test(name) && statSync(join(dir, name)).isFile())
    .sort()
    .map((name) => readFileSync(join(dir, name), 'utf8').replaceAll('\r\n', '\n').trim())
}

/** The directory of the npm package `name` as Node would find it from `from`. */
function packageDirByName(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const json = join(dir, 'node_modules', name, 'package.json')
    if (existsSync(json)) return dirname(realpathSync(json))
    if (dirname(dir) === dir) throw new Error(`${name} is not installed where ${from} would find it: run pnpm install`)
  }
}

/** The npm package a bundled file belongs to: the nearest package.json above it with a name. */
function packageDirOf(file) {
  for (let dir = dirname(file); dirname(dir) !== dir; dir = dirname(dir)) {
    const json = join(dir, 'package.json')
    if (existsSync(json) && readJson(json).name) return dir
  }
  throw new Error(`no package.json above ${file}`)
}

/** @returns {Component} */
function npmComponent(dir) {
  const json = readJson(join(dir, 'package.json'))
  const license = typeof json.license === 'string' ? json.license : (json.license?.type ?? json.licenses?.map((l) => l.type ?? l).join(' OR ') ?? '')
  return { name: json.name, version: json.version, license, source: address(json.repository) ?? json.homepage ?? `https://www.npmjs.com/package/${json.name}/v/${json.version}`, texts: licenseTexts(dir) }
}

const ownPackage = (dir) => readJson(join(dir, 'package.json')).name.startsWith('@pneuma-base/')

/** The management pages: npm packages in the bundle, and the notices beside this repository's bundled files. */
async function pages() {
  const viewer = join(repo, 'packages/viewer')
  const root = join(viewer, 'web')
  const vite = createRequire(join(viewer, 'package.json')).resolve('vite')
  const { build } = await import(pathToFileURL(vite).href)
  const result = await build({ configFile: join(root, 'vite.config.ts'), logLevel: 'silent', build: { write: false } })
  const files = new Set()
  for (const output of [result].flat().flatMap((r) => r.output)) {
    if (output.type === 'chunk') for (const id of output.moduleIds) files.add(id)
    else for (const name of output.originalFileNames ?? []) files.add(resolve(root, name))
  }
  // The bundler's own code in the bundle: its runtime and Vite's helpers.
  const viteDir = packageDirByName('vite', viewer)
  const virtual = { 'vite/': viteDir, 'rolldown/': packageDirByName('rolldown', viteDir) }
  const dirs = new Set()
  const notices = new Set()
  const css = new Set()
  for (const id of files) {
    if (id.startsWith('\0')) {
      const prefix = Object.keys(virtual).find((p) => id.startsWith(`\0${p}`))
      if (prefix === undefined) throw new Error(`the pages' bundle holds a module no package owns: ${JSON.stringify(id)}`)
      dirs.add(virtual[prefix])
      continue
    }
    const file = id.replace(/\?.*$/, '')
    if (file.split(sep).includes('node_modules')) {
      dirs.add(packageDirOf(file))
      continue
    }
    if (existsSync(join(dirname(file), 'NOTICE.md'))) notices.add(join(dirname(file), 'NOTICE.md'))
    if (file.endsWith('.css')) css.add(file)
  }
  // The pages' CSS, followed through its own @imports: the packages it imports are inlined by Tailwind.
  const seen = new Set(css)
  for (const file of seen) {
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]/g)) {
      if (spec.startsWith('.')) seen.add(resolve(dirname(file), spec))
      else dirs.add(packageDirByName(spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'), dirname(file)))
    }
  }
  return { components: [...dirs].filter((dir) => !ownPackage(dir)).map(npmComponent), notices: [...notices] }
}

/** The npm packages inside a staged package's node_modules/, this repository's own left out. */
function packaged(dir) {
  const found = []
  const walk = (modules) => {
    if (!existsSync(modules)) return
    for (const entry of readdirSync(modules).filter((e) => !e.startsWith('.'))) {
      const scoped = entry.startsWith('@') ? readdirSync(join(modules, entry)).map((e) => join(modules, entry, e)) : [join(modules, entry)]
      for (const pkg of scoped) {
        if (!ownPackage(pkg)) found.push(npmComponent(pkg))
        walk(join(pkg, 'node_modules'))
      }
    }
  }
  walk(join(dir, 'node_modules'))
  return found
}

/** The crates that core/'s programs link, for the machine that builds them. */
function crates() {
  const host = /^host: (.+)$/m.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))[1]
  const args = ['metadata', '--format-version', '1', '--locked', '--offline', '--filter-platform', host, '--manifest-path', join(repo, 'core/Cargo.toml')]
  const meta = JSON.parse(execFileSync('cargo', args, { encoding: 'utf8', maxBuffer: 256 << 20 }))
  const packages = new Map(meta.packages.map((p) => [p.id, p]))
  const deps = new Map(meta.resolve.nodes.map((n) => [n.id, n.deps.filter((d) => d.dep_kinds.some((k) => k.kind === null)).map((d) => d.pkg)]))
  const linked = new Set(meta.packages.filter((p) => p.targets.some((t) => t.kind.includes('bin') && PROGRAMS.includes(t.name))).map((p) => p.id))
  for (const id of linked) for (const dep of deps.get(id)) linked.add(dep)
  return [...linked]
    .filter((id) => !meta.workspace_members.includes(id))
    .map((id) => packages.get(id))
    .map((p) => ({ name: p.name, version: p.version, license: p.license ?? '', source: address(p.repository) ?? `https://crates.io/crates/${p.name}/${p.version}`, texts: licenseTexts(dirname(p.manifest_path)) }))
}

/** The Node program the app carries, with the LICENSE from its archive. */
function nodeComponent(path) {
  const program = realpathSync(path)
  const license = join(dirname(dirname(program)), 'LICENSE')
  if (!existsSync(license)) {
    throw new Error(`${path} has no LICENSE at ${license}. Give the node of nodejs.org's archive unpacked whole (<folder>/bin/node beside <folder>/LICENSE).`)
  }
  const version = execFileSync(program, ['-p', 'process.versions.node'], { encoding: 'utf8' }).trim()
  return { name: 'Node.js', version, license: 'MIT', source: `https://github.com/nodejs/node/tree/v${version}`, texts: [readFileSync(license, 'utf8').trim()] }
}

/** Each component checked: a license it can find, accepted, its text, and a source address where its license asks for one. */
function check(part, components) {
  for (const c of components) {
    const clarified = CLARIFIED[c.name]
    if (clarified?.license && !c.license) c.license = clarified.license
    if (clarified?.text && c.texts.length === 0) c.texts = [readFileSync(join(repo, clarified.text), 'utf8').trim()]
    const chosen = c.license && accepted(c.license)
    if (!c.license) problems.push(`${part}: ${c.name} ${c.version} declares no license`)
    else if (!chosen) problems.push(`${part}: ${c.name} ${c.version} is under ${c.license}, which is not in LICENSES of scripts/notices.mjs`)
    if (c.texts.length === 0) problems.push(`${part}: ${c.name} ${c.version} carries no license file (${c.source})`)
    c.under = chosen
    if (chosen && SOURCE_OFFER.some((id) => chosen.split(/\s+/).includes(id))) {
      if (!SOURCE[c.name]) problems.push(`${part}: ${c.name} ${c.version} is under ${chosen}, which asks that the source's address is given: add it to SOURCE in scripts/notices.mjs`)
      else c.offer = SOURCE[c.name](c.version)
    }
  }
  return components.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }))
}

/** A fence for `text`: longer than any run of ~ that starts one of its lines, at least three. */
const fence = (text) => '~'.repeat(Math.max(3, ...[...text.matchAll(/^(~+)/gm)].map((m) => m[1].length + 1)))
const cell = (s) => String(s).replaceAll('|', '\\|')

function render(parts, notices) {
  const texts = new Map()
  const textOf = (text, user) => {
    if (!texts.has(text)) texts.set(text, { n: texts.size + 1, users: [] })
    texts.get(text).users.push(user)
    return texts.get(text).n
  }
  const all = parts.flatMap((p) => p.components)
  const counts = new Map()
  for (const c of all) counts.set(c.under, (counts.get(c.under) ?? 0) + 1)
  const lines = [
    '# Third-party notices',
    '',
    'Pneuma Base is licensed under the MIT License (`LICENSE`). This file lists the work of others that this release carries, each with its license text. `scripts/notices.mjs` generates it when the release is built.',
    '',
    '## Summary',
    '',
    '| Used under | Components |',
    '| --- | ---: |',
    ...[...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([license, n]) => `| ${cell(license)} | ${n} |`),
    `| All | ${all.length} |`,
  ]
  for (const part of parts) {
    lines.push('', `## ${part.title}`, '', part.about, '', '| Component | Version | License | Used under | Source | License text |', '| --- | --- | --- | --- | --- | --- |')
    for (const c of part.components) {
      const refs = c.texts.map((t) => textOf(t, `${c.name} ${c.version}`)).map((n) => `[${n}](#text-${n})`)
      lines.push(`| ${cell(c.name)} | ${c.version} | ${cell(c.license)} | ${cell(c.under)} | ${c.offer ?? c.source} | ${refs.join(', ')} |`)
    }
    for (const c of part.components.filter((c) => c.offer)) lines.push('', `${c.name} ${c.version} is used under ${c.under}. Its source code is at ${c.offer}.`)
  }
  for (const file of notices) {
    const body = readFileSync(file, 'utf8').trim()
    const [, title = basename(dirname(file))] = /^# (.+)$/m.exec(body) ?? []
    lines.push('', `## ${title}`, '', `From \`${file.slice(repo.length)}\` in the repository.`, '', body.replace(/^# .+\n+/, '').replace(/^(#+) /gm, '$1## '))
  }
  lines.push('', '## License texts')
  for (const [text, { n, users }] of texts) {
    const f = fence(text)
    lines.push('', `### Text ${n}`, '', `<a id="text-${n}"></a>For ${users.join(', ')}.`, '', `${f}text`, text, f)
  }
  return `${lines.join('\n')}\n`
}

const { values } = parseArgs({ options: { out: { type: 'string' }, package: { type: 'string' }, node: { type: 'string' } } })
if (!values.out) {
  console.error('usage: node scripts/notices.mjs --out <file> [--package <dir>] [--node <path>]')
  process.exit(1)
}
try {
  const { components: pageComponents, notices } = await pages()
  const parts = [
    { title: 'The management pages', about: 'npm packages bundled into the management pages (`packages/viewer`).', components: check('pages', pageComponents) },
    { title: "Storage's programs", about: `Rust crates linked into ${PROGRAMS.map((p) => `\`${p}\``).join(' and ')}.`, components: check('storage', crates()) },
  ]
  if (values.package) {
    const inside = check('package', packaged(values.package))
    if (inside.length > 0) parts.push({ title: 'npm packages in the package', about: "npm packages bundled into the command line's package.", components: inside })
  }
  if (values.node) parts.push({ title: 'Node', about: 'The Node program in the app (`Contents/MacOS/node`). Its license text includes the licenses of the libraries Node bundles.', components: check('node', [nodeComponent(values.node)]) })
  if (problems.length > 0) throw new Error(`${problems.length} component(s) need a person's decision:\n${problems.map((p) => `  ${p}`).join('\n')}`)
  writeFileSync(values.out, render(parts, notices))
  console.error(`${values.out}: ${parts.map((p) => `${p.title} ${p.components.length}`).join(', ')}`)
} catch (error) {
  console.error(`scripts/notices.mjs: ${error.message}`)
  process.exit(1)
}
