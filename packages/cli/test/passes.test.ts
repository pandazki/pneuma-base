// The named whole passes of the version and search plugins say how much they will do, report as they
// go and stop when asked, keeping what they did, like the ledger's.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { sandbox, tempDir, type Sandbox } from './helpers.js'

let sb: Sandbox
let lib: string

const ok = (args: string[], input?: string) => {
  const r = sb.run(args, input === undefined ? {} : { input })
  expect(r.code, `${args.join(' ')}\n${r.stdout}\n${r.stderr}`).toBe(0)
  return r
}

/** A library with the version and search plugins, 300 registered notes, and the first of them declared versioned: built once for the file. */
function library(): string {
  const lib = join(tempDir(), 'lib')
  ok(['init', lib])
  for (const plugin of ['version', 'search']) ok(['--library', lib, 'plugin', 'enable', plugin])
  ok(['--library', lib, '--as', 'claude-code', 'put', '-', '--to', 'notes/opener.md', '--generated'], 'the opener\n')
  for (let i = 0; i < 299; i++) writeFileSync(join(lib, 'notes', `n${i}.md`), `note ${i} word${i}\n`)
  for (let i = 0; i < 2; i++) ok(['--library', lib, '--as', 'claude-code', 'put', 'notes', '--generated'])
  ok(['--library', lib, '--as', 'claude-code', 'say', 'versioned', 'notes/opener.md'])
  return lib
}

/** Runs the command, asks it to stop as a person does once its first report is on standard error, and answers what it printed. */
async function stoppedAtFirstReport(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const child = sb.start(args)
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (b: Buffer) => (stdout += b.toString()))
  await new Promise<void>((done) => {
    child.stderr.on('data', (b: Buffer) => {
      const first = !stderr.includes('Ctrl-C')
      stderr += b.toString()
      if (first && stderr.includes('Ctrl-C')) child.kill('SIGINT')
    })
    child.on('close', () => done())
  })
  return { stdout, stderr }
}

beforeAll(() => {
  sb = sandbox()
  lib = library()
})

describe('a named whole pass of a plugin', () => {
  it('says how many it will read first, reports as it goes, and stops when asked, keeping what it did: check --deep over the versioned things, search rebuild over every registered thing', async () => {
    const rows = [
      { name: 'check --deep', args: ['--library', lib, '--as', 'claude-code', 'check', '--deep', '.'], total: 1, done: '1 / 1', stopped: '0 / 1' },
      { name: 'search rebuild', args: ['--library', lib, 'search', 'rebuild'], total: 300, done: '300 / 300', stopped: '100 / 300' },
    ]
    for (const row of rows) {
      const whole = ok(row.args)
      // How many first: the line before the pass's first report names the total.
      const lines = whole.stderr.split('\n')
      const firstReport = lines.findIndex((line) => new RegExp(`\\d+ / ${row.total}\\D`).test(line))
      expect(firstReport, row.name).toBeGreaterThan(0)
      expect(lines[firstReport - 1], row.name).toMatch(new RegExp(`\\D${row.total}\\D`))
      expect(whole.stderr, row.name).toContain(row.done)
      // The ledger's pass reports first; asked to stop there, the version plugin reads nothing and says so.
      const stopped = await stoppedAtFirstReport(row.args)
      expect(stopped.stdout, row.name).toContain(row.stopped)
    }
    // What search rebuild left is read at the next find.
    expect(ok(['--library', lib, 'search', 'status']).stdout).toContain('200')
  })
})
