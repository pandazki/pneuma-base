// A Call parsed from JSON, or what is wrong with it: at the viewer's POST /api/call, and for the
// actions a view's blocks carry (blocks.ts).
import { isOriginRef, OWNER_VIAS } from '@pneuma-base/sdk'
import type { Call, Instant, LibraryPath, Origin, OwnerArgs, OwnerVia, PutRequest } from '@pneuma-base/sdk'

type Raw = Record<string, unknown>

/** A JSON object: not null, not an array. The kernel's one check of untrusted JSON for it. */
export const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)
export const isString = (v: unknown): v is string => typeof v === 'string'
const isStringOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string'
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString)
const isRecordOf = <T>(v: unknown, item: (x: unknown) => x is T): v is Record<string, T> => isObject(v) && Object.values(v).every(item)

class Malformed extends Error {}
const need = (ok: boolean, what: string): void => {
  if (!ok) throw new Malformed(what)
}

function origin(raw: unknown): Origin<string> {
  need(isObject(raw), 'origin is not an object')
  const o = raw as Raw
  if (o.kind === 'imported') {
    need(isStringOrNull(o.source) && isStringOrNull(o.by), 'imported origin needs source and by, each a string or null')
    need(o.via === undefined || (o.by === 'owner' && OWNER_VIAS.includes(o.via as OwnerVia)), 'imported origin has via only with by owner, one of upload, paste and clipboard')
    return { kind: 'imported', source: o.source as string | null, by: o.by as string | null, ...(o.via === undefined ? {} : { via: o.via as OwnerVia }) }
  }
  need(o.kind === 'generated' && isStrings(o.from) && isStrings(o.outside), 'origin is neither imported nor generated')
  return { kind: 'generated', from: o.from as string[], outside: o.outside as string[] }
}

/** Only a file can be placed from the page; standard input belongs to the command line. */
function putRequest(r: Raw): PutRequest {
  const refs = r.references
  if (refs !== undefined && (!Array.isArray(refs) || refs.length > 64 || !refs.every(isOriginRef) || !isObject(r.origin) || r.origin.kind !== 'generated')) {
    throw new Malformed('Invalid references for the generated origin')
  }
  const evidence = refs === undefined ? {} : { references: refs }
  if (r.kind === 'register') {
    need(isString(r.path), 'register needs a path')
    return { kind: 'register', path: r.path as string, origin: origin(r.origin), ...evidence }
  }
  if (r.kind === 'move') {
    need(isString(r.from) && isString(r.to), 'move needs from and to')
    return { kind: 'move', from: r.from as string, to: r.to as string }
  }
  need(r.kind === 'place' && isString(r.to), 'put is neither register, move nor place')
  const from = r.from
  need(isObject(from) && from.kind === 'file' && isString(from.path), 'place from the page takes a file path')
  return { kind: 'place', from: { kind: 'file', path: (from as Raw).path as string }, to: r.to as string, origin: origin(r.origin), ...evidence }
}

function agentCall(verb: unknown, r: Raw): Call {
  switch (verb) {
    case 'put':
      return { face: 'agent', verb, request: putRequest(r) }
    case 'find':
      need(isStringOrNull(r.text) && (r.match === 'terms' || r.match === 'words') && isRecordOf(r.filters, isString), 'find needs text, match and filters')
      need(typeof r.includeArchived === 'boolean' && typeof r.skipOwnSession === 'boolean', 'find needs includeArchived and skipOwnSession')
      return { face: 'agent', verb, request: { text: r.text as string | null, match: r.match as 'terms' | 'words', filters: r.filters as Record<string, string>, includeArchived: r.includeArchived as boolean, skipOwnSession: r.skipOwnSession as boolean } }
    case 'inspect': {
      need(isString(r.target), 'inspect needs a target')
      const c = r.content
      const content = c === undefined ? undefined : isObject(c) && isStringOrNull(c.file) && (c.fetch === undefined || typeof c.fetch === 'boolean') ? { file: c.file as string | null, ...(c.fetch === true ? { fetch: true } : {}) } : null
      need(content !== null, 'inspect content needs file, a string or null, and fetch, a boolean')
      return { face: 'agent', verb, request: { target: r.target as string, ...(content ? { content } : {}) } }
    }
    case 'say':
      need(isString(r.kind) && isStringOrNull(r.about) && isStringOrNull(r.text) && isRecordOf(r.args, isStrings), 'say needs kind, about, text and args')
      return { face: 'agent', verb, request: { kind: r.kind as string, about: r.about as string | null, text: r.text as string | null, args: r.args as Record<string, string[]> } }
    case 'check': {
      need((r.since === null || isString(r.since)) && typeof r.includeArchived === 'boolean', 'check needs since and includeArchived')
      const since = r.since === null || r.since === 'last' ? r.since : Number.isNaN(Date.parse(r.since as string)) ? undefined : (new Date(r.since as string).toISOString() as Instant)
      need(since !== undefined, 'check since is neither last nor a time')
      const deep = r.deep === undefined ? undefined : isObject(r.deep) && (r.deep.dir === null || isString(r.deep.dir)) ? { dir: r.deep.dir as LibraryPath | null } : null
      need(deep !== null, 'check deep needs dir, a library path or null')
      return { face: 'agent', verb, request: { since: since as Instant | 'last' | null, includeArchived: r.includeArchived as boolean, ...(deep ? { deep } : {}) } }
    }
    case 'archive':
      need((r.kind === 'archive' || r.kind === 'unarchive') && isString(r.path), 'archive needs kind and path')
      return { face: 'agent', verb, request: { kind: r.kind as 'archive' | 'unarchive', path: r.path as string } }
    case 'ask':
      if (r.kind === 'withdraw') {
        need(isString(r.id), 'withdrawing needs an id')
        return { face: 'agent', verb, request: { kind: 'withdraw', id: r.id as string } }
      }
      need(r.kind === 'ask' && isString(r.why) && isString(r.command), 'ask needs why and command')
      return { face: 'agent', verb, request: { kind: 'ask', why: r.why as string, command: r.command as string, args: ownerArgs(r.args) } }
    default:
      throw new Malformed('not a verb of the agent face')
  }
}

function ownerArgs(raw: unknown): OwnerArgs {
  need(isObject(raw), 'owner args is not an object')
  const a = raw as Raw
  need(isStrings(a.positional) && isRecordOf(a.flags, (v): v is string[] | true => v === true || isStrings(v)), 'owner args needs positional and flags')
  return { positional: a.positional as string[], flags: a.flags as OwnerArgs['flags'] }
}

/** The call the page sent, or a sentence saying what is wrong with it. */
export function parseCall(raw: unknown): Call | string {
  try {
    need(isObject(raw), 'call is not an object')
    const c = raw as Raw
    if (c.face === 'owner') {
      need(isString(c.command), 'owner call needs a command')
      need(c.stdin === undefined || isString(c.stdin), 'owner call stdin is not a string')
      return { face: 'owner', command: c.command as string, args: ownerArgs(c.args), ...(c.stdin === undefined ? {} : { stdin: c.stdin as string }) }
    }
    need(c.face === 'agent' && isObject(c.request), 'call is neither an agent nor an owner call')
    return agentCall(c.verb, c.request as Raw)
  } catch (error) {
    if (error instanceof Malformed) return error.message
    throw error
  }
}
