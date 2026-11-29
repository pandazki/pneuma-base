// The command line's input and output (`Io`): a process's own channels, or the same in memory for a
// program that runs the command line inside itself, such as a test.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import type { Env, Pass } from '@pneuma-base/kernel'
import { tr } from './tr.js'

export type Io = {
  env: Env
  cwd: string
  /** The command line's entry file as it was started, which a launcher this call writes runs. */
  program: string
  out(text: string): void
  err(text: string): void
  readStdin(): Promise<Uint8Array>
  /** Standard input line by line, as it arrives, until it ends: a long-running command's channel, such as mcp's. */
  readLines(): AsyncIterable<string>
  /** A value given besides the arguments: standard input, less one final newline; in a terminal, typed without echo. Null when none was given. */
  readSecret(question: string): Promise<string | null>
  confirm(question: string): Promise<boolean>
  /** Resolves when the person stops a long-running command, such as view, with Ctrl+C. */
  untilStopped(): Promise<void>
  openBrowser(url: string): void
  /** The channel of a named whole pass the command may run: its reports on standard error; the first Ctrl+C stops it after the step under way. */
  pass?(): Pass
}

/** Each report on its own line of standard error, the first with how to stop; Ctrl+C (`interrupted`) is heard only once a pass has reported. */
function terminalPass(err: (text: string) => void, interrupted: (stop: () => void) => void): Pass {
  let stop = false
  let heard = false
  return {
    report(p) {
      const first = !heard
      if (first) {
        heard = true
        interrupted(() => {
          stop = true
        })
      }
      err(`${p.text}${first ? tr`（按 Ctrl-C 停止）` : ''}`)
    },
    stopped: () => stop,
  }
}

/** A secret given on standard input that is not a terminal: all of it, less one final newline. */
const secretOf = (input: Uint8Array): string => Buffer.from(input).toString('utf8').replace(/\r?\n$/, '')

async function readStdin(): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

/** What the person types in the terminal after `question`, shown as nothing; null when they stop with Ctrl+C or Ctrl+D. */
function hiddenAnswer(question: string): Promise<string | null> {
  const stdin = process.stdin
  return new Promise((resolve) => {
    let typed: string[] = []
    const finish = (answer: string | null) => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
      process.stderr.write('\n')
      resolve(answer)
    }
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish(typed.join(''))
        if (ch === '\u0003' || ch === '\u0004') return finish(null)
        typed = ch === '\u007f' || ch === '\b' ? typed.slice(0, -1) : [...typed, ch]
      }
    }
    process.stderr.write(question)
    stdin.setEncoding('utf8')
    stdin.setRawMode(true)
    stdin.on('data', onData)
    stdin.resume()
  })
}

export function processIo(): Io {
  const err = (text: string) => void process.stderr.write(`${text}\n`)
  return {
    env: process.env,
    cwd: process.cwd(),
    program: process.argv[1] ?? '',
    out: (text) => void process.stdout.write(`${text}\n`),
    err,
    readStdin,
    // Iterated from the start: readline's iterator, made later, would miss the lines and the end that came before.
    readLines: () => {
      const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]()
      return { [Symbol.asyncIterator]: () => lines }
    },
    readSecret: async (question) => (process.stdin.isTTY ? hiddenAnswer(question) : secretOf(await readStdin())),
    // Input that ends before an answer (Ctrl+D) is no confirmation, as any answer but yes is.
    confirm: async (question) => {
      if (!process.stdin.isTTY) return false
      const rl = createInterface({ input: process.stdin, output: process.stderr })
      const answer = await rl.question(tr`${question} 输入 yes 确认：`).catch(() => {
        process.stderr.write('\n')
        return null
      })
      rl.close()
      return answer?.trim() === 'yes'
    },
    untilStopped: () =>
      new Promise((resolve) => {
        process.once('SIGINT', () => resolve())
        process.once('SIGTERM', () => resolve())
      }),
    openBrowser: (url) => {
      const [command, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]]
      spawn(command as string, args as string[], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref()
    },
    pass: () => terminalPass(err, (stop) => process.once('SIGINT', stop)),
  }
}

/**
 * A process's channels in memory, to run the command line inside another program, such as a test,
 * without starting a process: `env`, `cwd` and `input` stand for the environment, the working
 * directory and standard input. Standard input is not a terminal, so nothing is confirmed in person
 * and a secret is read from it, as in a process given a pipe. No page is opened, and nobody presses
 * Ctrl+C. `printed()` is what the call wrote to standard output and standard error.
 */
export function memoryIo(opts: { env: Env; cwd: string; program: string; input?: string | Uint8Array }): { io: Io; printed(): { stdout: string; stderr: string } } {
  const stdout: string[] = []
  const stderr: string[] = []
  const input = typeof opts.input === 'string' ? Buffer.from(opts.input) : (opts.input ?? new Uint8Array())
  const err = (text: string) => void stderr.push(`${text}\n`)
  const io: Io = {
    env: opts.env,
    cwd: opts.cwd,
    program: opts.program,
    out: (text) => void stdout.push(`${text}\n`),
    err,
    readStdin: async () => input,
    // As readline gives them: split at each newline, a last line without one included.
    readLines: () => {
      const text = Buffer.from(input).toString('utf8')
      const lines = text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/)
      return (async function* () {
        yield* lines
      })()
    },
    readSecret: async () => secretOf(input),
    confirm: async () => false,
    untilStopped: () => new Promise(() => undefined),
    openBrowser: () => undefined,
    pass: () => terminalPass(err, () => undefined),
  }
  return { io, printed: () => ({ stdout: stdout.join(''), stderr: stderr.join('') }) }
}
