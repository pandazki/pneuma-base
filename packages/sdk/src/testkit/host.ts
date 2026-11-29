// The thread a test runs the command line on, inside its own process (run.ts, `commandLine`). It loads
// the command line once and runs each call it is sent with that call's arguments, environment, working
// directory and standard input, as `node bin.js` would in a process of its own, and answers what the
// call printed and its exit code. A thread of its own keeps the command line's modules, and the home
// directory it sees, apart from the test's.
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import { parentPort, workerData, type MessagePort } from 'node:worker_threads'

export type HostData = { main: string; plugins: { module: string; name: string }; program: string }
export type Call = { args: string[]; env: Record<string, string>; cwd: string; input: string | Uint8Array; confirm: boolean; reply: MessagePort; done: Int32Array | null }
export type Answer = { code: number; stdout: string; stderr: string } | { unsupported: true }

type Printed = { stdout: string; stderr: string }
type Io = Record<string, unknown>
type Cli = {
  main(argv: string[], plugins: unknown, io: Io): Promise<number>
  endCall?(): void
  memoryIo?(opts: { env: Record<string, string>; cwd: string; program: string; input: string | Uint8Array }): { io: Io; printed(): Printed }
}

const data = workerData as HostData

// A process's home is its HOME: whatever reads it here (a plugin looking in the owner's home) reads the call's.
let home: string | null = null
const ownHome = os.homedir
os.homedir = () => home ?? ownHome()
syncBuiltinESMExports()

const cli = (await import(data.main)) as Cli
const plugins = ((await import(data.plugins.module)) as Record<string, unknown>)[data.plugins.name]

/** The calls under way and what each printed so far, so an error nothing caught ends them as it would end a process. */
const running = new Map<Call, () => Printed>()

const answer = (call: Call, a: Answer) => {
  running.delete(call)
  call.reply.postMessage(a)
  call.reply.close()
  if (call.done !== null) {
    Atomics.store(call.done, 0, 1)
    Atomics.notify(call.done, 0)
  }
}

const crash = (error: unknown) => {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error)
  for (const [call, printed] of running) {
    const p = printed()
    answer(call, { code: 1, stdout: p.stdout, stderr: `${p.stderr}${text}\n` })
  }
}
process.on('uncaughtException', crash)
process.on('unhandledRejection', crash)

async function run(call: Call): Promise<void> {
  if (cli.memoryIo === undefined) return answer(call, { unsupported: true })
  home = call.env.HOME ?? null
  const { io, printed } = cli.memoryIo({ env: call.env, cwd: call.cwd, program: data.program, input: call.input })
  running.set(call, printed)
  const code = await cli.main(call.args, plugins, call.confirm ? { ...io, confirm: async () => true } : io)
  cli.endCall?.()
  if (running.has(call)) answer(call, { code, ...printed() })
}

// One call at a time: what the command line keeps for the process it runs in (the home, the
// environment) is each call's own while it runs. A test of processes at the same moment starts processes.
let queue = Promise.resolve()
parentPort?.on('message', (call: Call) => {
  queue = queue.then(() => run(call)).catch((error: unknown) => {
    running.set(call, () => ({ stdout: '', stderr: '' }))
    crash(error)
  })
})
