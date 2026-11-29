// Drives the real built `pneuma-base` with a temp PNEUMA_BASE_HOME, in this process as the command
// line's own tests do. The command line is reached by its path, not imported: a plugin package
// imports only the kernel.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { commandLine, type CommandLine } from '../../sdk/dist/testkit/run.js'

const BIN = fileURLToPath(new URL('../../cli/dist/bin.js', import.meta.url))
const CLI = commandLine(BIN)
/** The real command line with the test-only plugins `recorder` and `thrower` added to its table. */
const CLI_WITH_TEST_PLUGINS = commandLine(BIN, { module: new URL('../../cli/test/fixtures/with-test-plugins.ts', import.meta.url).href, name: 'table' })

export function tempDir(prefix = 'pb-v-'): string {
  return realpathSync(mkdtempSync(join(process.env.PNEUMA_BASE_TEST_TMP ?? tmpdir(), prefix)))
}

export type Run = { code: number; stdout: string; stderr: string; json: () => any }
type Opts = { cwd?: string; env?: Record<string, string>; input?: string | Buffer }

export type Sandbox = {
  home: string
  run(args: string[], opts?: Opts): Run
  runWithTestPlugins(args: string[], opts?: Opts): Run
}

/** The environment holds no agent session variable unless `env` adds one. */
export function sandbox(): Sandbox {
  const home = tempDir('pb-v-home-')
  const runSync = (cli: CommandLine, args: string[], opts: Opts = {}): Run => {
    const env = { PATH: process.env.PATH ?? '', HOME: home, PNEUMA_BASE_HOME: join(home, '.pneuma-base'), ...opts.env }
    const r = cli.runSync(args, { cwd: opts.cwd ?? home, env, input: opts.input ?? '', timeout: 60_000 })
    if (r === null) throw new Error('the built command line cannot run in this process: run pnpm build')
    return { code: r.code, stdout: r.stdout, stderr: r.stderr, json: () => JSON.parse(r.stdout) }
  }
  return { home, run: (args, opts) => runSync(CLI, args, opts), runWithTestPlugins: (args, opts) => runSync(CLI_WITH_TEST_PLUGINS, args, opts) }
}

export function writeTree(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
}

/** Every regular file under `root` by '/'-separated relative path, with its text; names in `skip` left out at any depth. */
export function readTree(root: string, skip: string[] = []): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (rel: string) => {
    for (const entry of readdirSync(rel === '' ? root : join(root, rel), { withFileTypes: true })) {
      if (skip.includes(entry.name)) continue
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) out[path] = readFileSync(join(root, path), 'utf8')
    }
  }
  walk('')
  return out
}
