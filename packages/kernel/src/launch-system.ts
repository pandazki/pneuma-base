import { execFile, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { homeOf, type Env } from './products.js'
import { tr } from './tr.js'

export type Command = { program: string; args: readonly string[]; cwd?: string; env: Env }
type Result = { outcome: 'ok' | 'not-started' | 'unknown'; stdout: string }

export function runLocal({ program, args, cwd, env }: Command): Promise<Result> {
  return new Promise((resolve) => {
    execFile(program, [...args], { cwd, env, timeout: 5_000, maxBuffer: 256 * 1024 }, (error, stdout) => {
      const outcome = error === null ? 'ok' : error.code === 'ENOENT' || error.code === 'EACCES' ? 'not-started' : 'unknown'
      resolve({ outcome, stdout })
    })
  })
}

export async function directory(path: string): Promise<string | null> {
  if (!isAbsolute(path) || path.includes('\0')) return null
  try {
    return (await stat(path)).isDirectory() ? await realpath(path) : null
  } catch {
    return null
  }
}

async function executable(path: string): Promise<string | null> {
  try {
    await access(path, constants.X_OK)
    return (await stat(path)).isFile() ? path : null
  } catch {
    return null
  }
}

async function programOf(program: string, env: Env): Promise<string | null> {
  const home = homeOf(env)
  const paths = [...new Set([...(env.PATH ?? '').split(delimiter), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'].filter(isAbsolute))]
  if (program === 'orca' && process.platform === 'darwin') {
    paths.push('/Applications/Orca.app/Contents/Resources/bin', join(home, 'Applications/Orca.app/Contents/Resources/bin'))
  }
  for (const path of paths) {
    const found = await executable(join(path, program))
    if (found !== null) return found
  }
  return null
}

async function bundleOf(bundle: string, env: Env): Promise<boolean> {
  if (process.platform !== 'darwin') return false
  const search = await runLocal({ program: '/usr/bin/mdfind', args: [`kMDItemCFBundleIdentifier == '${bundle}'`], env })
  if (search.outcome === 'ok' && search.stdout.trim()) return true
  for (const dir of ['/Applications', '/System/Applications', '/System/Applications/Utilities', join(homeOf(env), 'Applications')]) {
    const apps = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.app'))
    for (const app of apps) {
      const result = await runLocal({ program: '/usr/bin/plutil', args: ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(dir, app, 'Contents/Info.plist')], env })
      if (result.outcome === 'ok' && result.stdout.trim() === bundle) return true
    }
  }
  return false
}

function detached({ program, args, cwd, env }: Command): Promise<Result> {
  return new Promise((resolve) => {
    const child = spawn(program, [...args], { cwd, env, detached: true, stdio: 'ignore' })
    child.once('error', () => resolve({ outcome: 'not-started', stdout: '' }))
    child.once('spawn', () => {
      child.unref()
      resolve({ outcome: 'ok', stdout: '' })
    })
  })
}

export type LaunchSystem = {
  platform: NodeJS.Platform
  machine: string
  program(name: string, env: Env): Promise<string | null>
  bundle(id: string, env: Env): Promise<boolean>
  query(command: Command): Promise<Result>
  run(command: Command): Promise<Result>
  detach(command: Command): Promise<Result>
}

export const localLaunchSystem: LaunchSystem = {
  platform: process.platform,
  machine: hostname(),
  program: programOf,
  bundle: bundleOf,
  query: runLocal,
  run: runLocal,
  detach: detached,
}

const REQUEST_SECONDS = 300
const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"

export async function terminalHelper(home: string, command: Command, overrides: Env): Promise<string> {
  const root = join(home, 'launch', 'terminal')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const deadline = Date.now() - REQUEST_SECONDS * 1_000
  const entries = await readdir(root, { withFileTypes: true })
  await Promise.all(entries.filter((entry) => entry.isDirectory() && entry.name.startsWith('request-')).map(async ({ name }) => {
    const old = join(root, name)
    const created = await stat(old).catch(() => null)
    if (created !== null && created.mtimeMs <= deadline) await rm(old, { recursive: true, force: true }).catch(() => undefined)
  }))
  const dir = await mkdtemp(join(root, 'request-'))
  const path = join(dir, 'launch.command')
  try {
    const exports = Object.entries(overrides).flatMap(([name, value]) => value === undefined ? [`unset ${name}`] : [`export ${name}=${quote(value)}`])
    const cwd = command.cwd === undefined ? [] : [`cd ${quote(command.cwd)} || exit 1`]
    const argv = [command.program, ...command.args].map(quote).join(' ')
    const claim = quote(join(dir, 'started'))
    const timeout = Math.floor(Date.now() / 1_000) + REQUEST_SECONDS
    const failure = quote(tr`会话客户端退出。请查看上方输出。`)
    const lines = [
      '#!/bin/sh',
      `/bin/mkdir -- ${claim} 2>/dev/null || exit 1`,
      `/bin/rm -f -- ${quote(path)} || exit 1`,
      `/bin/rmdir -- ${claim} ${quote(dir)} 2>/dev/null`,
      `[ "$(/bin/date +%s)" -le ${timeout} ] || exit 1`,
      ...exports, ...cwd, argv,
      'status=$?',
      `if [ "$status" -ne 0 ]; then printf '%s (%s)\\n' ${failure} "$status" >&2; fi`,
      'exit "$status"', '',
    ]
    await writeFile(path, lines.join('\n'), { mode: 0o700, flag: 'wx' })
    return path
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}

export const terminalCall = (path: string): string => `/bin/sh ${quote(path)}`
export const removeTerminalHelper = (path: string) => rm(dirname(path), { recursive: true, force: true })
