// What a link is in the library: an item whose content stays where it is, a web page or a folder on
// this machine. One directory item named `<名称>.link`, holding the record `link.json` that the plugin
// writes, a web page's own preview picture and icon as it names them (`page/`, fetched with each look),
// the summary an agent writes (`summary.md`) and the snapshots it picks (`snapshots/`).
import type { Instant, LibraryPath } from '@pneuma-base/kernel'

export const SUFFIX = '.link'
export const RECORD = 'link.json'
export const SUMMARY = 'summary.md'
export const SNAPSHOTS = 'snapshots'
/** A web page's own files: `picture.<ext>` and `icon.<ext>`. */
export const PAGE = 'page'


/**
 * What one look at the target found. `state`: what the target is now, compared with the next look:
 * a web page's ETag or Last-Modified, else the sha256 of its text; a folder's first level. Null when the
 * look failed, and `problem` says why. The rest is what the look saw, for people.
 */
export type Seen = {
  at: Instant
  state: string | null
  problem?: string
  /** A web page: the status, the address after redirects, the media type; its description of itself and its site's name, when it gives them. */
  status?: number
  url?: string
  type?: string
  about?: string
  site?: string
  /** A folder: how many entries its first level holds. */
  entries?: number
  /** What another plugin's look saw, for people. */
  facts?: Readonly<Record<string, string | number>>
}

/**
 * `kind`: whose look keeps the link: `web`, `folder`, or another plugin's (`<plugin>.<name>`).
 * `summary`: when the summary was written, and the state of the target it was written against.
 */
export type LinkRecord = { format: 1; kind: string; target: string; title: string; seen: Seen; summary: { at: Instant; state: string | null } | null }

export const isLinkPath = (path: string) => path.endsWith(SUFFIX) && path.length > SUFFIX.length && !path.endsWith(`/${SUFFIX}`)

/** The path a link takes: the one given, with `.link` added when it has none. */
export const linkPath = (path: LibraryPath) => (isLinkPath(path) ? path : (`${path}${SUFFIX}` as LibraryPath))

/** Whether the summary was written against a state other than the one seen last. */
export const summaryStale = (r: LinkRecord) => r.summary !== null && r.seen.state !== null && r.summary.state !== r.seen.state

export function parseRecord(text: string): LinkRecord | null {
  let r: unknown
  try {
    r = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof r !== 'object' || r === null) return null
  const o = r as Partial<LinkRecord>
  if (o.format !== 1 || typeof o.kind !== 'string' || typeof o.target !== 'string' || typeof o.title !== 'string') return null
  if (typeof o.seen !== 'object' || o.seen === null || typeof o.seen.at !== 'string') return null
  return { format: 1, kind: o.kind, target: o.target, title: o.title, seen: o.seen, summary: o.summary ?? null }
}

export const recordText = (r: LinkRecord) => `${JSON.stringify(r, null, 2)}\n`
