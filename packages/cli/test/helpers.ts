import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { commandLine, type CommandLine, type Result } from '../../sdk/dist/testkit/run.js'

const BIN = fileURLToPath(new URL('../dist/bin.js', import.meta.url))
/** The command line, run in this process as `node bin.js` runs it in its own; with the test-only plugins `recorder`, `thrower`, `pager` and `asker` added to its table. */
export const CLI = commandLine(BIN)
const CLI_WITH_TEST_PLUGINS = commandLine(BIN, { module: new URL('./fixtures/with-test-plugins.ts', import.meta.url).href, name: 'table' })

/** A feed's groups and the groups under them, such as the activity page's days and each day's scenes. */
export const feedGroupsIn = (groups: readonly any[]): any[] => groups.flatMap((g) => [g, ...feedGroupsIn(g.groups ?? [])])

/** Every row of a feed, its groups' and theirs. */
export const feedRowsIn = (groups: readonly any[]): any[] => feedGroupsIn(groups).flatMap((g) => g.rows)

/**
 * Every fact a plugin's records hold, as written: every .jsonl file under its facts/, in the dated
 * layout storage writes (STORAGE.md「放记录的地方：操作」) and the layout by scene, which it reads as well.
 */
export function factsOf(lib: string, plugin = 'ledger'): any[] {
  const dir = join(lib, '.pneuma-base', plugin, 'facts')
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.jsonl') && !e.name.startsWith('.tmp-'))
    .flatMap((e) => readFileSync(join(e.parentPath, e.name), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)))
}

export function tempDir(prefix = 'pb-'): string {
  return realpathSync(mkdtempSync(join(process.env.PNEUMA_BASE_TEST_TMP ?? tmpdir(), prefix)))
}

export type Run = { code: number; stdout: string; stderr: string; json: () => any }

export type Sandbox = {
  home: string
  /** Runs the built `pneuma-base` in this process. The environment holds no agent session variable unless `env` adds one. */
  run(args: string[], opts?: { cwd?: string; env?: Record<string, string>; input?: string | Buffer }): Run
  /** Same as `run`, with the test-only plugins added to the built-in table. */
  runWithTestPlugins(args: string[], opts?: { cwd?: string; env?: Record<string, string>; input?: string | Buffer }): Run
  /** Same as `run`, without holding up this thread: for a test that runs it beside processes it started. */
  runBeside(args: string[]): Promise<Run>
  /** Starts the built `pneuma-base` as a process of its own without waiting for it. */
  start(args: string[]): ChildProcessWithoutNullStreams
}

export function sandbox(): Sandbox {
  const home = tempDir('pb-home-')
  const env = (extra: Record<string, string> = {}) => ({ PATH: process.env.PATH ?? '', HOME: home, PNEUMA_BASE_HOME: join(home, '.pneuma-base'), PNEUMA_BASE_LANG: process.env.PNEUMA_BASE_LANG ?? 'zh', ...extra })
  const ran = (r: Result | null): Run => {
    if (r === null) throw new Error('the built command line cannot run in this process: run pnpm build')
    return { code: r.code, stdout: r.stdout, stderr: r.stderr, json: () => JSON.parse(r.stdout) }
  }
  const runSync = (cli: CommandLine, args: string[], opts: { cwd?: string; env?: Record<string, string>; input?: string | Buffer } = {}): Run =>
    ran(cli.runSync(args, { cwd: opts.cwd ?? home, env: env(opts.env), input: opts.input ?? '', timeout: 60_000 }))
  return {
    home,
    run: (args, opts) => runSync(CLI, args, opts),
    runWithTestPlugins: (args, opts) => runSync(CLI_WITH_TEST_PLUGINS, args, opts),
    runBeside: async (args) => ran(await CLI.run(args, { cwd: home, env: env(), timeout: 60_000 })),
    start: (args) => spawn(process.execPath, [BIN, ...args], { cwd: home, env: env() }),
  }
}
