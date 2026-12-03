// Checks the three files a release publishes the way someone who downloads them gets them, in a
// temporary HOME, before they are uploaded (the Full workflow's package job, or a developer's Mac):
//   pneuma-base-<version>.tgz          installed into a fresh prefix with no registry; then init, put,
//                                      show home and --help on a new library
//   Pneuma-Base-<version>-arm64.zip    unpacked: it holds its Node, storage's two programs for arm64, the
//                                      built command line, the desk panel's bundle of the Pneuma Skills
//                                      plugin and THIRD-PARTY-NOTICES.md
//   pneuma-base-sdk-<version>.tgz      its version
// and that every version inside agrees. Needs macOS (ditto, lipo, plutil) and npm.
// usage: node scripts/check-release.mjs <zip> <command line's tgz> <sdk's tgz>   (any order)
import { execFileSync, spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const KINDS = { zip: /^Pneuma-Base-(.+)-arm64\.zip$/, sdk: /^pneuma-base-sdk-(.+)\.tgz$/, cli: /^pneuma-base-(\d.*)\.tgz$/ }
const files = {}
for (const arg of process.argv.slice(2)) {
  const kind = Object.keys(KINDS).find((k) => KINDS[k].test(basename(arg)))
  if (kind === undefined || files[kind]) usage(`${arg}: not one of the three files, or given twice`)
  files[kind] = resolve(arg)
}
for (const kind of Object.keys(KINDS)) if (!files[kind]) usage(`no ${kind} file given`)

function usage(why) {
  console.error(`${why}\nusage: node scripts/check-release.mjs <Pneuma-Base-<version>-arm64.zip> <pneuma-base-<version>.tgz> <pneuma-base-sdk-<version>.tgz>`)
  process.exit(1)
}

const root = mkdtempSync(join(tmpdir(), 'check-release-'))
const home = join(root, 'home')
mkdirSync(home)
// Only what the commands need: no agent session of the machine that runs this, and no registry.
const env = {
  PATH: process.env.PATH,
  HOME: home,
  PNEUMA_BASE_HOME: join(root, 'pneuma-base-home'),
  TMPDIR: tmpdir(),
  npm_config_cache: join(root, 'npm-cache'),
  npm_config_registry: 'http://127.0.0.1:9/',
  npm_config_offline: 'true',
  npm_config_audit: 'false',
  npm_config_fund: 'false',
  npm_config_update_notifier: 'false',
}
const failures = []
const versions = {}
function ok(what, passed, detail = '') {
  console.log(`${passed ? 'ok  ' : 'FAIL'} ${what}${detail && !passed ? `: ${detail}` : ''}`)
  if (!passed) failures.push(what)
  return passed
}
function run(what, program, args) {
  const r = spawnSync(program, args, { env, cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 })
  ok(what, r.status === 0 && r.stdout.trim() !== '', `exit ${r.status ?? r.signal}\n${r.stdout}${r.stderr}`.trim())
}
const executable = (file) => {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}
const arm64 = (file) => executable(file) && execFileSync('lipo', ['-archs', file], { encoding: 'utf8' }).trim().split(' ').includes('arm64')
const versionOf = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
/** The versions of this repository's packages inside a package's node_modules/@pneuma-base/. */
function bundledVersions(label, dir) {
  const scope = join(dir, 'node_modules/@pneuma-base')
  for (const name of existsSync(scope) ? readdirSync(scope) : []) versions[`${label} @pneuma-base/${name}`] = versionOf(join(scope, name))
}

try {
  for (const kind of Object.keys(KINDS)) versions[`${basename(files[kind])} (name)`] = KINDS[kind].exec(basename(files[kind]))[1]

  // The command line's package, as `npm install --global <tgz>` gets it.
  const prefix = join(root, 'prefix')
  run('the command line installs from its package file with no registry', 'npm', ['install', '--global', '--prefix', prefix, files.cli])
  const installed = join(prefix, 'lib/node_modules/pneuma-base')
  const bin = join(prefix, 'bin/pneuma-base')
  const library = join(root, 'library')
  const note = join(root, 'note.md')
  writeFileSync(note, '# A note\n\nChecked before the release.\n')
  run('init makes a library', bin, ['init', library])
  run('put imports a file', bin, ['put', note, '--to', 'inbox/note.md', '--imported', '--library', library])
  run('show home prints Home', bin, ['show', 'home', '--library', library])
  run('--help prints the commands', bin, ['--help', '--library', library])
  ok("the command line's package holds THIRD-PARTY-NOTICES.md", existsSync(join(installed, 'THIRD-PARTY-NOTICES.md')))
  versions['command line package.json'] = versionOf(installed)
  bundledVersions('command line', installed)
  const sdk = join(installed, 'node_modules/@pneuma-base/sdk/dist/index.js')
  versions['PNEUMA_BASE_VERSION'] = (await import(pathToFileURL(sdk).href)).PNEUMA_BASE_VERSION

  // The app, as unpacking the zip in Finder gets it.
  const unpacked = join(root, 'app')
  execFileSync('ditto', ['-x', '-k', files.zip, unpacked])
  const contents = join(unpacked, 'Pneuma Base.app/Contents')
  const cli = join(contents, 'Resources/cli')
  const kbin = join(cli, 'node_modules/@pneuma-base/kernel/bin')
  ok('the app holds its Node, for arm64', arm64(join(contents, 'MacOS/node')))
  for (const program of ['pneuma-base-core', 'pneuma-base-contract']) ok(`the app holds storage's ${program}, for arm64`, arm64(join(kbin, program)))
  ok("storage's programs say darwin-arm64", existsSync(join(kbin, 'platform')) && readFileSync(join(kbin, 'platform'), 'utf8').trim() === 'darwin-arm64')
  ok('the app holds the built command line', existsSync(join(cli, 'dist/bin.js')))
  ok("the app holds the Pneuma Skills plugin's desk panel bundle, for arm64", arm64(join(cli, 'node_modules/@pneuma-base/plugin-pneuma-skills/ui/SkillsDesk.bundle/Contents/MacOS/SkillsDesk')))
  const notices = join(contents, 'Resources/THIRD-PARTY-NOTICES.md')
  ok("the app holds THIRD-PARTY-NOTICES.md, with its Node's license", existsSync(notices) && readFileSync(notices, 'utf8').includes('| Node.js |'))
  versions['app Info.plist'] = execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(contents, 'Info.plist')], { encoding: 'utf8' }).trim()
  versions['app command line package.json'] = versionOf(cli)
  bundledVersions('app command line', cli)

  // The sdk's package.
  const sdkDir = join(root, 'sdk')
  mkdirSync(sdkDir)
  execFileSync('tar', ['-xzf', files.sdk, '-C', sdkDir])
  versions['sdk package.json'] = versionOf(join(sdkDir, 'package'))

  const distinct = new Set(Object.values(versions))
  ok(`every version inside is ${[...distinct].join(', ')}`, distinct.size === 1, Object.entries(versions).map(([where, v]) => `  ${where}: ${v}`).join('\n'))
} catch (error) {
  ok('the check ran to its end', false, error.message)
}

if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed; the files are in ${root}`)
  process.exit(1)
}
rmSync(root, { recursive: true, force: true })
console.log(`release check: the three files of ${Object.values(versions)[0]} pass`)
