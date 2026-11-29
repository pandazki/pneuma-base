// Drives the real built command line in this process, as packages/cli/test does: temp libraries, temp home.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { commandLine } from '../../sdk/dist/testkit/run.js'

const CLI = commandLine(fileURLToPath(new URL('../../cli/dist/bin.js', import.meta.url)))

export function tempDir(prefix = 'pb-sync-'): string {
  return realpathSync(mkdtempSync(join(process.env.PNEUMA_BASE_TEST_TMP ?? tmpdir(), prefix)))
}

export type Run = { code: number; stdout: string; stderr: string; json: () => any }

/**
 * One machine: a temp home, and the real `pneuma-base` run with no agent session variable unless
 * `env` adds one. `confirm`: the person confirms a destructive command in person.
 */
export function machine() {
  const home = tempDir('pb-sync-home-')
  const run = (args: string[], opts: { env?: Record<string, string>; input?: string; cwd?: string; confirm?: boolean } = {}): Run => {
    const env = { PATH: process.env.PATH ?? '', HOME: home, PNEUMA_BASE_HOME: join(home, '.pneuma-base'), ...opts.env }
    const r = CLI.runSync(args, { cwd: opts.cwd ?? home, env, input: opts.input ?? '', confirm: opts.confirm ?? false, timeout: 60_000 })
    if (r === null) throw new Error('the built command line cannot run in this process: run pnpm build')
    return { code: r.code, stdout: r.stdout, stderr: r.stderr, json: () => JSON.parse(r.stdout) }
  }
  return { home, run }
}

export function ok(r: Run): Run {
  if (r.code !== 0) throw new Error(`exit ${r.code}\n${r.stdout}\n${r.stderr}`)
  return r
}

export function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

export const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8')

/**
 * The things under `root` and their text, a library's or a target's: every file but the library's
 * record area and description and the target's own folder. A directory thing's marker is one of them.
 */
export function contents(root: string): Map<string, string> {
  const out = new Map<string, string>()
  const skip = new Set(['.pneuma-base', 'PNEUMA-BASE.md', '.pneuma-sync'])
  const walk = (rel: string) => {
    for (const e of readdirSync(rel === '' ? root : join(root, rel), { withFileTypes: true })) {
      const path = rel === '' ? e.name : `${rel}/${e.name}`
      if (skip.has(path)) continue
      if (e.isDirectory()) walk(path)
      else if (e.isFile()) out.set(path, readFileSync(join(root, path), 'utf8'))
    }
  }
  walk('')
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : 1)))
}

/** Every fact of a record place of the library at `root`, in whatever layout storage or an earlier version wrote it. */
export function factsOf(root: string, place: string): Record<string, unknown>[] {
  const dir = join(root, '.pneuma-base', place, 'facts')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((n) => n.endsWith('.jsonl'))
    .flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter((l) => l.trim() !== ''))
    .map((l) => JSON.parse(l) as Record<string, unknown>)
}

/** What a plugin asked of storage while `PNEUMA_BASE_TOOL_LOG` named `file`: the kernel's log, one call a line. */
export function toolCalls(file: string): { plugin: string; area: string; tool: string; place?: string; entries?: number }[] {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l))
}
