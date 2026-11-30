// One look at a link's target, outside the library: a web page fetched once, or the first level of a
// folder on this machine. Nothing is copied: the look keeps a state to compare the next one with, a
// title, and what it saw. A folder inside the library, or one that holds it, is no target.
import { createHash } from 'node:crypto'
import { readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { instant, PNEUMA_BASE_VERSION, type Instant, type ProbeResult } from '@pneuma-base/kernel'
import type { Seen } from './model.js'
import { tr } from './tr.js'

/** How long a web look waits, and how much of a page it reads. */
const WEB_WAIT_MS = 15_000
const WEB_BYTES = 2_000_000
/** How many entries of a folder's first level its state counts by name, size and time; the rest only by number. */
const FOLDER_ENTRIES = 200

/** A link's target: what is looked at, and whose look: `web`, `folder`, or another plugin's (`<plugin>.<name>`). */
export type Target = { kind: string; target: string }
export type Look = { seen: Seen; title: string | null }

/**
 * What a target the caller wrote names: an http or https address, or a folder on this machine
 * (absolute, `~/`, or relative to `cwd`, where the caller works), by its real path. Null for anything
 * else; a string for a folder that is the library's, or holds it.
 */
export async function targetOf(input: string, root: string, cwd: string): Promise<Target | string | null> {
  const text = input.trim()
  if (/^https?:\/\//i.test(text)) {
    try {
      return { kind: 'web', target: new URL(text).href }
    } catch {
      return null
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return null
  const real = await realpath(local(text, cwd)).catch(() => null)
  if (real === null || !(await stat(real)).isDirectory()) return null
  const library = await realpath(root).catch(() => root)
  const within = (inner: string, outer: string) => {
    const rel = relative(outer, inner)
    return !isAbsolute(rel) && rel.split(sep)[0] !== '..'
  }
  if (within(real, library) || within(library, real)) return tr`${real} 是资料库本身、资料库中的目录或包含资料库的目录，不能作为链接的目标。资料库中的内容直接查看即可。`
  return { kind: 'folder', target: real }
}

/** The regular file `input` names on this machine (absolute, `~/`, or relative to `cwd`, where the caller works); null when there is none. */
export async function localFile(input: string, cwd: string): Promise<string | null> {
  const path = local(input.trim(), cwd)
  return (await stat(path).catch(() => null))?.isFile() ? path : null
}

const local = (text: string, cwd: string) => (text === '~' || text.startsWith('~/') ? resolve(homedir(), text.slice(2)) : isAbsolute(text) ? text : resolve(cwd, text))

export const failed = (problem: string): Look => ({ seen: { at: instant(Date.now()), state: null, problem }, title: null })

/** At most `limit` bytes of a response's body. */
async function bodyOf(res: Response, limit: number): Promise<Uint8Array> {
  if (res.body === null) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = res.body.getReader()
  while (size < limit) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
  }
  await reader.cancel().catch(() => undefined)
  return Buffer.concat(chunks).subarray(0, limit)
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decoded = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })

/** A page's title: its og:title, else its <title>; null when it has neither. */
function titleOf(html: string): string | null {
  const og = /<meta[^>]+property=["']og:title["'][^>]*>/i.exec(html)?.[0]
  const content = og === undefined ? undefined : /content=["']([^"']*)["']/i.exec(og)?.[1]
  const title = content ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
  const clean = title === undefined ? '' : decoded(title).replace(/\s+/g, ' ').trim()
  return clean === '' ? null : clean
}

/** The text a page shows: its markup, scripts and styles left out, its spaces made one. What changes on every request (scripts, tokens in markup) does not count. */
const textOf = (html: string) =>
  decoded(html.replace(/<(script|style|noscript|template)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')

export async function lookWeb(url: string): Promise<Look> {
  let res: Response
  try {
    res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(WEB_WAIT_MS), headers: { 'user-agent': `PneumaBase/${PNEUMA_BASE_VERSION}`, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } })
  } catch (e) {
    const cause = (e as { cause?: { code?: string } }).cause?.code
    return failed((e as Error).name === 'TimeoutError' ? tr`${WEB_WAIT_MS / 1000} 秒内未响应` : cause ? tr`无法连接（${cause}）` : tr`无法连接`)
  }
  const type = res.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
  const base = { status: res.status, url: res.url, ...(type === '' ? {} : { type }) }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined)
    return { seen: { at: instant(Date.now()), state: null, problem: `HTTP ${res.status}`, ...base }, title: null }
  }
  const body = await bodyOf(res, WEB_BYTES)
  const html = /html|xml/.test(type) || type === '' ? new TextDecoder().decode(body) : null
  const etag = res.headers.get('etag')
  const modified = res.headers.get('last-modified')
  const state = etag ? `etag:${etag}` : modified ? `modified:${modified}` : `text:${sha256(html === null ? body : textOf(html))}`
  return { seen: { at: instant(Date.now()), state, ...base }, title: html === null ? null : titleOf(html) }
}

/**
 * A folder's first level, from the system: its entries' names, and the size and time of the first
 * FOLDER_ENTRIES by name. What changes deeper down is not seen.
 */
export async function lookFolder(dir: string): Promise<Look> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => null)
  if (entries === null) return failed(tr`无法读取该文件夹`)
  const names = entries.map((e) => `${e.name}${e.isDirectory() ? '/' : ''}`).sort()
  const shown = await Promise.all(
    names.slice(0, FOLDER_ENTRIES).map(async (name) => {
      const s = await stat(resolve(dir, name)).catch(() => null)
      return s === null ? name : `${name}\t${s.isDirectory() ? '' : s.size}\t${Math.round(s.mtimeMs)}`
    }),
  )
  const state = `level:${sha256([...shown, ...names.slice(FOLDER_ENTRIES)].join('\n'))}`
  return { seen: { at: instant(Date.now()), state, entries: names.length }, title: basename(dir) }
}

export type FolderEntry = { name: string; dir: boolean; size: number | null; modified: Instant | null }

/** How many entries of one level of a folder link's target a page lists. */
export const LISTED = 200

/**
 * One level of a folder link's target, read only: `sub`, a folder in it named by its parts, or the
 * target itself. The first LISTED entries by name, folders first, and how many there are. Null when it
 * cannot be read, or `sub` leads outside the target.
 */
export async function folderLevel(target: string, sub: string): Promise<{ entries: FolderEntry[]; total: number } | null> {
  const parts = sub === '' ? [] : sub.split('/')
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null
  const root = await realpath(target).catch(() => null)
  const dir = root === null ? null : await realpath(join(root, ...parts)).catch(() => null)
  if (root === null || dir === null || (dir !== root && !dir.startsWith(`${root}${sep}`))) return null
  const all = await readdir(dir, { withFileTypes: true }).catch(() => null)
  if (all === null) return null
  const sorted = all.filter((e) => !e.name.startsWith('.')).sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
  const entries = await Promise.all(
    sorted.slice(0, LISTED).map(async (e): Promise<FolderEntry> => {
      const s = await stat(join(dir, e.name)).catch(() => null)
      return { name: e.name, dir: e.isDirectory(), size: s === null || e.isDirectory() ? null : s.size, modified: s === null ? null : instant(s.mtimeMs) }
    }),
  )
  return { entries, total: sorted.length }
}

/** How long a probe waits for a web page. */
const REACH_WAIT_MS = 10_000

/**
 * Whether a link's target can be reached now, as lightly as it can be told: a web page by one request
 * whose body is not read (HEAD, or GET where HEAD is refused); a folder by the system's answer for it.
 * Only a folder that is gone is gone for good; one on a disk that is not connected, and every web
 * failure, may pass.
 */
export async function reach(t: Target): Promise<ProbeResult> {
  if (t.kind === 'folder') {
    const s = await stat(t.target).catch((e: NodeJS.ErrnoException) => e)
    if (!(s instanceof Error)) return s.isDirectory() ? { ok: true } : { ok: false, problem: tr`目标不是文件夹`, lasting: true }
    if (s.code !== 'ENOENT') return { ok: false, problem: tr`无法读取该文件夹` }
    const volume = /^\/Volumes\/[^/]+/.exec(t.target)?.[0]
    if (volume !== undefined && (await stat(volume).catch(() => null)) === null) return { ok: false, problem: tr`所在的磁盘未连接` }
    return { ok: false, problem: tr`目标不存在`, lasting: true }
  }
  const ask = async (method: 'HEAD' | 'GET') => {
    const res = await fetch(t.target, { method, redirect: 'follow', signal: AbortSignal.timeout(REACH_WAIT_MS), headers: { 'user-agent': `PneumaBase/${PNEUMA_BASE_VERSION}` } })
    await res.body?.cancel().catch(() => undefined)
    return res.status
  }
  try {
    let status = await ask('HEAD')
    if (status === 405 || status === 501) status = await ask('GET')
    return status < 400 ? { ok: true } : { ok: false, problem: `HTTP ${status}` }
  } catch (e) {
    const cause = (e as { cause?: { code?: string } }).cause?.code
    return { ok: false, problem: (e as Error).name === 'TimeoutError' ? tr`${REACH_WAIT_MS / 1000} 秒内未响应` : cause ? tr`无法连接（${cause}）` : tr`无法连接` }
  }
}

/**
 * The regular file `file` names inside a folder link's target, by its real path; null when it names
 * none, or leads outside the target.
 */
export async function insideTarget(target: string, file: string): Promise<string | null> {
  const parts = file.split('/')
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null
  const root = await realpath(target).catch(() => null)
  const at = root === null ? null : await realpath(join(root, ...parts)).catch(() => null)
  if (root === null || at === null || !at.startsWith(`${root}${sep}`)) return null
  return (await stat(at).catch(() => null))?.isFile() ? at : null
}
