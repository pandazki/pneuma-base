// Running the real `pneuma-base` command line from a test: where it is, a clean environment, and a
// time limit on every call. A call runs inside the test's process, on a thread of its own (host.ts),
// with no process start; a `pneuma-base` that cannot be run so is started as a process.
import { spawn } from 'node:child_process'
import { mkdtemp, realpath } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { MessageChannel, receiveMessageOnPort, Worker, type MessagePort } from 'node:worker_threads'
import type { Answer, Call, HostData } from './host.js'

/** What one call printed and how it ended. `json` is standard output parsed, when the call was given `--json`; otherwise null. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a test reads the shape it asked for; the command line's JSON has no single type
export type Result = { code: number; stdout: string; stderr: string; json: any }

export type CallOptions = {
  /** The working directory; the sandbox's `work` when not given. */
  cwd?: string
  /** Added to the call's environment. */
  env?: Record<string, string>
  /** Standard input; closed and empty when not given. */
  input?: string
}

export const DEFAULT_TIMEOUT = 60_000

/**
 * The `bin.js` of the command line: `cli` when given, else `$PNEUMA_BASE_CLI`, else the `pneuma-base`
 * package the plugin project depends on.
 */
export function findCli(cli?: string): string {
  const given = cli ?? process.env.PNEUMA_BASE_CLI
  if (given !== undefined && given !== '') return resolve(given)
  for (const from of [import.meta.url, pathToFileURL(join(process.cwd(), 'package.json')).href]) {
    let manifest: string
    try {
      manifest = createRequire(from).resolve('pneuma-base/package.json')
    } catch {
      continue
    }
    const bin = (JSON.parse(readFileSync(manifest, 'utf8')) as { bin?: string | Record<string, string> }).bin
    const entry = typeof bin === 'string' ? bin : bin?.['pneuma-base']
    if (entry !== undefined) return join(dirname(manifest), entry)
  }
  throw new Error('未找到 pneuma-base 命令行。可将其安装到插件项目（npm install <pneuma-base 包文件>），或将 PNEUMA_BASE_CLI 设为其 bin.js 的路径。')
}

/** A new empty directory under `$PNEUMA_BASE_TEST_TMP` or the system's temporary directory, by its real path. */
export async function tempDir(prefix: string): Promise<string> {
  return realpath(await mkdtemp(join(process.env.PNEUMA_BASE_TEST_TMP ?? tmpdir(), prefix)))
}

/** What a call may see of the test's environment. Nothing else passes, so no agent product's session variable ever does. */
const PASSED = ['PATH', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMROOT', 'LANG', 'LC_ALL', 'PNEUMA_BASE_LANG']

/** The environment of a call made in the temporary home `home`: the owner's, with `extra` added. */
export function cleanEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
  const passed = Object.fromEntries(PASSED.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name] as string]])))
  return { ...passed, HOME: home, USERPROFILE: home, PNEUMA_BASE_HOME: join(home, '.pneuma-base'), ...extra }
}

type RunOptions = { cwd: string; env: Record<string, string>; input?: string; timeout: number }

/** Runs `pneuma-base ...args` as `node <cli>` would, inside this process; rejects when it has not ended after `timeout` milliseconds. */
export async function runCli(cli: string, args: readonly string[], opts: RunOptions): Promise<Result> {
  const r = await commandLine(cli).run(args, opts)
  return r ?? runProcess(process.execPath, [cli, ...args], opts)
}

/** The plugins the command line knows: the export `name` of the module at `module`. */
type PluginsModule = { module: string; name: string }

/** What a call is given: its working directory, its whole environment, standard input, and whether a person confirms in person. */
export type Given = { cwd: string; env: Record<string, string>; input?: string | Uint8Array; confirm?: boolean; timeout: number }

/**
 * The command line run inside the test's process, on a thread of its own, as `node <cli>` runs it in a
 * process of its own: what it printed and its exit code, without a process start. One thread per
 * command line and plugin table serves every call. `null` from a call: this `pneuma-base` cannot be
 * run so (one older than this kit, or a `cli` with no `main.js` beside it); start it as a process.
 */
export type CommandLine = {
  run(args: readonly string[], given: Given): Promise<Result | null>
  /** The same, waiting: for a test that reads each answer before it goes on, written without `await`. */
  runSync(args: readonly string[], given: Given): Result | null
}

const lines = new Map<string, CommandLine>()

export function commandLine(cli: string, plugins?: PluginsModule): CommandLine {
  const main = join(dirname(cli), 'main.js')
  const table = plugins ?? { module: pathToFileURL(join(dirname(cli), 'plugins.js')).href, name: 'builtinPlugins' }
  const key = `${cli}\0${table.module}\0${table.name}`
  const known = lines.get(key)
  if (known !== undefined) return known
  const usable = existsSync(main)
  let thread: Worker | null = null
  const host = (): Worker => {
    if (thread !== null) return thread
    const data: HostData = { main: pathToFileURL(main).href, plugins: table, program: cli }
    const fresh = new Worker(new URL('./host.js', import.meta.url), { workerData: data })
    fresh.unref()
    fresh.once('exit', () => {
      if (thread === fresh) thread = null
    })
    thread = fresh
    return fresh
  }
  const send = (args: readonly string[], given: Given, done: Int32Array | null): MessagePort => {
    const { port1, port2 } = new MessageChannel()
    const call: Call = { args: [...args], env: given.env, cwd: given.cwd, input: given.input ?? '', confirm: given.confirm ?? false, reply: port2, done }
    host().postMessage(call, [port2])
    return port1
  }
  const result = (a: Answer, args: readonly string[]): Result | null =>
    'unsupported' in a ? null : { ...a, json: args.includes('--json') ? parseJson(a.stdout) : null }
  const overtime = (args: readonly string[], timeout: number) => {
    void thread?.terminate()
    thread = null
    return new Error(`pneuma-base ${args.join(' ')} 运行超过 ${timeout / 1000} 秒未结束，已终止。`)
  }
  const line: CommandLine = {
    run(args, given) {
      if (!usable) return Promise.resolve(null)
      const port = send(args, given, null)
      return new Promise((done, fail) => {
        const timer = setTimeout(() => {
          port.close()
          fail(overtime(args, given.timeout))
        }, given.timeout)
        port.once('message', (a: Answer) => {
          clearTimeout(timer)
          port.close()
          done(result(a, args))
        })
      })
    },
    runSync(args, given) {
      if (!usable) return null
      const done = new Int32Array(new SharedArrayBuffer(4))
      const port = send(args, given, done)
      const waited = Atomics.wait(done, 0, 0, given.timeout)
      const message = receiveMessageOnPort(port)
      port.close()
      if (waited === 'timed-out' || message === undefined) throw overtime(args, given.timeout)
      return result(message.message as Answer, args)
    },
  }
  lines.set(key, line)
  return line
}

/** Runs `command ...args` with standard input closed after `opts.input`; rejects when it has not ended after `timeout` milliseconds, and stops it. */
export function runProcess(command: string, args: readonly string[], opts: RunOptions): Promise<Result> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: opts.cwd, env: opts.env, stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      fail(new Error(`${command === process.execPath ? 'pneuma-base' : command} ${args.slice(command === process.execPath ? 1 : 0).join(' ')} 运行超过 ${opts.timeout / 1000} 秒未结束，已终止。`))
    }, opts.timeout)
    child.on('error', (error) => {
      clearTimeout(timer)
      fail(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const stdout = Buffer.concat(out).toString('utf8')
      done({ code: code ?? -1, stdout, stderr: Buffer.concat(err).toString('utf8'), json: args.includes('--json') ? parseJson(stdout) : null })
    })
    child.stdin.end(opts.input ?? '')
  })
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
