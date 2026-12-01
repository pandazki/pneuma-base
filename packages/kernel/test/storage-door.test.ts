// ARCHITECTURE.md「不变式」: nothing above storage reads or writes the library's folder and record area but through the
// kernel's door. The lint rule goes red on deliberate violations in the runtime sources of every
// package, the examples under plugins/ and the scaffold's templates included, and leaves alone the files
// eslint.config.js lists as touching only what is no library's, a package reading its own files, tests
// and scripts.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../..', import.meta.url))

async function doorFaults(code: string, file: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: root })
  const [result] = await eslint.lintText(code, { filePath: join(root, file) })
  return (result?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports' || m.ruleId === 'no-restricted-syntax').map((m) => m.message)
}

/** A source file of each package, and a new one, so the rule follows every file and not a list. */
const EVERY_PACKAGE = [
  'packages/kernel/src/start.ts',
  'packages/kernel/src/a-new-file.ts',
  'packages/plugin-ledger/src/sparse.ts',
  'packages/plugin-version/src/index.ts',
  'packages/plugin-version/src/a-new-file.ts',
  'packages/plugin-sync/src/index.ts',
  'packages/plugin-search/src/index.ts',
  'packages/plugin-deploy/src/index.ts',
  'packages/plugin-other/src/index.ts',
  'packages/sdk/src/kit/records.ts',
  'packages/sdk/src/kit/deploy/reconcile.ts',
  'packages/viewer/src/server/api.ts',
  'packages/viewer/src/server/agent.ts',
  'packages/cli/src/format.ts',
  'plugins/pulse/src/index.ts',
  'plugins/links/src/links.js',
  'plugins/another/src/index.ts',
  'packages/cli/templates/blank/src/index.ts',
  'packages/cli/templates/deploy/src/index.ts',
]

const WRITES = `import { writeFileSync } from 'node:fs'\nexport const f = writeFileSync\n`
const STAT = `import { stat } from 'node:fs/promises'\nexport const f = stat\n`

/** [what, code, file, how many faults]. */
const CASES: [what: string, code: string, file: string, faults: 0 | 1][] = [
  ...EVERY_PACKAGE.flatMap((file): [string, string, string, 0 | 1][] => [
    ['writes files itself', WRITES, file, 1],
    ['lists files itself', `import { readdir } from 'node:fs/promises'\nexport const f = readdir\n`, file, 1],
    ['takes the whole fs', `import * as fs from 'node:fs'\nexport const f = fs\n`, file, 1],
    ['reads its own file', `import { readFileSync } from 'node:fs'\nexport const text = readFileSync(new URL('./cognition.md', import.meta.url), 'utf8')\n`, file, 0],
    ['reads a library file', `import { readFileSync } from 'node:fs'\nexport const f = (ctx: { library: { root: string } }) => readFileSync(ctx.library.root + '/a.md')\n`, file, 1],
  ]),
  ...['packages/plugin-sync/src/index.ts', 'plugins/links/src/links.js', 'packages/cli/templates/blank/src/index.ts'].flatMap((file): [string, string, string, 0 | 1][] => [
    ['starts a program', `import { spawn } from 'node:child_process'\nexport const f = spawn\n`, file, 1],
    ['imports fs dynamically', `export const f = await import('node:fs')\n`, file, 1],
    ['takes fs as a builtin module', `export const f = process.getBuiltinModule('node:fs')\n`, file, 1],
  ]),
  ['the kernel’s machine files', `import { writeAtomic } from './machine-files.js'\nexport const f = writeAtomic\n`, 'packages/kernel/src/library.ts', 1],
  ['the kernel’s canonical', `import { canonical } from './paths.js'\nexport const f = canonical\n`, 'packages/kernel/src/viewer.ts', 1],
  ['a plugin importing another', `export * from '@pneuma-base/plugin-other'\n`, 'packages/plugin-ledger/src/views.ts', 1],
  ['the kernel importing a plugin', `export { ledger } from '@pneuma-base/plugin-ledger'\n`, 'packages/kernel/src/places.ts', 1],
  ['the sdk importing the kernel', `export { kernel } from '@pneuma-base/kernel'\n`, 'packages/sdk/src/kit/records.ts', 1],
  ['the server importing the kernel’s code', `import { ownerFace } from '@pneuma-base/kernel'\nexport const f = ownerFace\n`, 'packages/viewer/src/server/agent.ts', 1],
  ['the door itself', `import { spawn } from 'node:child_process'\nimport { existsSync } from 'node:fs'\nexport const f = [spawn, existsSync]\n`, 'packages/kernel/src/storage.ts', 0],
  ...[
    'packages/kernel/src/address.ts',
    'packages/kernel/src/secrets.ts',
    'packages/plugin-ledger/src/conversation.ts',
    'packages/sdk/src/kit/deploy/content.ts',
    'packages/plugin-deploy/src/targets.ts',
    'packages/sdk/src/testkit/sandbox.ts',
    'packages/viewer/src/server/files.ts',
    'packages/plugin-deploy/src/cloudflare.ts',
  ].map((file): [string, string, string, 0 | 1] => ['a listed file', STAT, file, 0]),
  ...['packages/cli/test/a.test.ts', 'packages/plugin-sync/test/story.test.ts', 'plugins/pulse/scripts/build.mjs', 'scripts/bench-line.mjs'].map((file): [string, string, string, 0 | 1] => ['a test or script', STAT, file, 0]),
]

describe('the storage door', () => {
  it('flags a runtime file of any package that reaches the file system or a program itself, or the helpers that did, and allows the door, the listed files, a package’s own files, tests and scripts', async () => {
    for (const [what, code, file, faults] of CASES) {
      const found = await doorFaults(code, file)
      expect(found, `${what}: ${file}`).toHaveLength(faults)
      if (code === WRITES) expect(found[0], file).toContain('storage door')
    }
  })

  it('leaves the Mac app no look at a library but through storage: each line that reaches files itself reaches what is no library’s', () => {
    const sources = join(root, 'app/Sources/PneumaBase')
    const reaches = /FileManager\.default\.\w+\(|\bfm\.\w+\(|getxattr\(|listxattr\(|contentsOf:|FileHandle\(for|opendir\(|downloadAddress\(of:/
    const mayReach: [file: string, line: RegExp][] = [
      // The app's own Node and command line, its preferences and log under $PNEUMA_BASE_HOME/app.
      ['Config.swift', /atPath: (node|cli)\)|Data\(contentsOf: url\(config\)\)|at: config\.appDir|FileHandle\(forWritingTo: url\)/],
      // The link to the launcher in a folder on PATH.
      ['Settings.swift', /./],
      // The destination the save panel chose for a download, which the panel asked to replace.
      ['MainWindow.swift', /Bundle\.main|removeItem\(at: url\)/],
      // A file dropped from outside, before it comes in.
      ['App.swift', /getxattr\(url\.path|downloadAddress\(of: url\)/],
      // The provider's input.
      ['Watcher.swift', /input\.write\(contentsOf:/],
      // Opening a conversation again: its .command file in the app's temporary folder, whether the
      // session's directory and its transcript are there; the applications 打开方式 names; whether a
      // path a page shows in Finder is there; whether the folder a presented item points at, outside
      // the library, is there and no package.
      ['Files.swift', /contentsOf: commandFile|atPath: run\.cwd|atPath: reveal|fm\.(createDirectory|contentsOfDirectory)\(at: dir|fm\.removeItem\(at: old\)|ofItemAtPath: file\.path|displayName\(atPath: \$0\.path\)|atPath: asked\.path|atPath: folder\.path/],
      // The app's catalogs in its bundle, and the machine's language file under $PNEUMA_BASE_HOME.
      ['Language.swift', /Data\(contentsOf: \$0\)|createDirectory\(at: config\.home/],
      // The agents' icons in the app's bundle, which the desktop panel draws; the folder under the
      // system's temporary folder where it writes the clipboard's text or picture before it comes in.
      ['DeskPanel.swift', /Bundle\.main\.url\(forResource: name, withExtension: "svg", subdirectory: "agents"\)|createDirectory\(at: folder, withIntermediateDirectories/],
      // A folder copied, outside the library: its first entries, for the desktop panel's card of it.
      ['DeskClip.swift', /enumerator\(at: folder,/],
      // Whether a plugin's compiled preview for the desktop panel is in its ui folder, under the app or $PNEUMA_BASE_HOME.
      ['PluginPreview.swift', /fileExists\(atPath: \$0\)/],
      // The thumbnails' cache under $PNEUMA_BASE_HOME/app/cache; the library's files reach the system's thumbnail service by their fs.path.
      ['Thumbnails.swift', /at: root,|at: library,|removeItem\(at: entry\)|createDirectory\(at: dir|contentsOf: cached|ofItemAtPath: cached\.path/],
    ]
    const direct = readdirSync(sources).flatMap((file) =>
      readFileSync(join(sources, file), 'utf8')
        .split('\n')
        .map((line, i) => ({ at: `${file}:${i + 1}`, file, line: line.trim() }))
        .filter(({ file, line }) => !line.startsWith('//') && reaches.test(line) && !mayReach.some(([f, ok]) => f === file && ok.test(line))),
    )
    expect(direct.map(({ at, line }) => `${at} ${line}`)).toEqual([])
  })
})
