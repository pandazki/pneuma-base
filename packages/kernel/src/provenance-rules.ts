import type { ProvenanceArg, ProvenanceOpenRule } from '@pneuma-base/sdk'

export const OPEN_NAMESPACE = /^(?=.{1,128}$)[a-z][a-z0-9.-]*(?:\/[a-z][a-z0-9.-]*)+$/
export const OPEN_TARGET = /^[a-z][a-z0-9-]{0,40}$/
const BUNDLE = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+){1,12}$/
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const INTERPRETER = /^(?:a?sh|bash|dash|fish|ksh|zsh|csh|tcsh|cmd|powershell|pwsh|env|osascript|node(?:js)?|bun|deno|python[0-9.]*|ruby|perl|php)(?:\.exe)?$/i
const UNSAFE_PROTOCOL = /^(?:file|javascript|data|shell|x-apple\.systempreferences):$/i
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,255}$/

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null
}

function validArgs(value: unknown, slot: 'native-id' | 'prompt'): value is ProvenanceArg[] {
  if (!Array.isArray(value) || !value.length || value.length > 20) return false
  let count = 0
  for (const [index, arg] of value.entries()) {
    if (typeof arg === 'string' && arg.length <= 256 && [...arg].every((character) => character >= ' ' && character !== '\u007f')) continue
    const data = asRecord(arg)
    if (data === null || data.slot !== slot) return false
    if (data.prefix !== undefined && (typeof data.prefix !== 'string' || !/^--[a-z][a-z0-9-]*=$/.test(data.prefix))) return false
    if (slot === 'prompt' && data.prefix === undefined && value[index - 1] !== '--') return false
    count++
  }
  return count === 1
}

function validUrlPrefix(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 512 || !value.endsWith('/') || /[\s\\]/.test(value)) return false
  try {
    const url = new URL(value)
    return !UNSAFE_PROTOCOL.test(url.protocol) && url.hostname !== '' && !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
}

export function provenanceRule(value: unknown): value is ProvenanceOpenRule {
  const rule = asRecord(value)
  if (rule === null || rule.schema !== 1 || typeof rule.namespace !== 'string' || !OPEN_NAMESPACE.test(rule.namespace)) return false
  if (typeof rule.target !== 'string' || !OPEN_TARGET.test(rule.target) || typeof rule.label !== 'string' || !rule.label.trim() || rule.label.length > 120) return false
  if ((rule.operation !== 'open' && rule.operation !== 'resume-exact') || (rule.idFormat !== 'uuid' && rule.idFormat !== 'token')) return false
  const launch = asRecord(rule.launch)
  if (launch === null) return false
  if (launch.kind === 'desktop' || launch.kind === 'orca') {
    const client = launch.kind === 'desktop' ? launch.client : launch.agent
    const claude = launch.kind === 'desktop' ? 'claude-code' : 'claude'
    const matches = (client === 'codex' && rule.namespace === 'codex/thread') || (client === claude && rule.namespace === 'claude-code/session')
    return matches && rule.idFormat === 'uuid' && rule.operation === 'resume-exact'
  }
  if (launch.kind === 'url') {
    return typeof launch.bundle === 'string' && BUNDLE.test(launch.bundle) && validUrlPrefix(launch.prefix)
      && (launch.scopeQuery === undefined || (typeof launch.scopeQuery === 'string' && OPEN_TARGET.test(launch.scopeQuery)))
  }
  return launch.kind === 'cli' && typeof launch.program === 'string' && PROGRAM.test(launch.program) && !INTERPRETER.test(launch.program) && validArgs(launch.args, 'native-id') && (launch.start === undefined || validArgs(launch.start, 'prompt'))
}

export const validOpenId = (id: string, format: ProvenanceOpenRule['idFormat']) => (format === 'uuid' ? UUID : TOKEN).test(id) && id !== '.' && id !== '..'

export function targetForRule(name: string, rule: ProvenanceOpenRule): string {
  if (name === 'cursor' && rule.namespace === 'cursor/chat' && rule.target === 'cli') return 'cursor-cli'
  if (name === 'codex-opener' && rule.namespace === 'codex/thread' && (rule.target === 'cli' || rule.target === 'desktop')) return `codex-${rule.target}`
  if (name === 'claude-code-opener' && rule.namespace === 'claude-code/session') {
    if (rule.target === 'cli') return 'claude-code-cli'
    if (rule.target === 'desktop') return 'claude-desktop'
  }
  if (name === 'orca' && rule.launch.kind === 'orca') return rule.launch.agent === 'claude' ? 'orca-claude-code' : 'orca-codex'
  return `${name}.${rule.target}`
}
