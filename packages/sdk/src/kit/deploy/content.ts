// What a deploy plugin reads of an item in the library, through storage: its files as a site serves
// them, copied out to a directory outside the library, and what identifies its content. A bundle's
// files are the pages of its manifest, which storage computes by the content rule (no marker, nothing
// the ignore rules cover, nothing a `.gitignore` in it leaves out); nothing walks it. When the plugin
// presenting a bundle says its site is a directory of it (`ItemSite`), the site is that directory's
// files. `node:fs` here touches only the stage folder, in the plugin's cache.
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { isFailure, type ContentAnswer, type Manifest, type Place, type PluginStorage, type StorageFailure } from '../../storage.js'
import type { Fingerprint, ItemSite, LibraryPath } from '../../types.js'
import type { SiteFile } from './target.js'
import { tr } from '../../tr.js'

/** An item as storage holds it: a file, or a bundle (a directory with the marker). */
export type ItemKind = 'file' | 'bundle'

/** The most files storage counts as one item's content, as the kernel asks it: past it, `too_many`. */
const ITEM_FILES = 5000
/** As many manifest entries as one answer gives: a bundle's whole manifest, in one page. */
const MANIFEST_PAGE = 10_000

/** Why an item's content is not copied out now, as a sentence for people: it has more files than one item takes, or it changed while it was read. */
export class NotStaged extends Error {}

export const changing = (path: LibraryPath) => new NotStaged(tr`${path} 正在修改，未发布`)

/** A failed answer about an item's content, as what to throw. */
function failed(path: LibraryPath, answer: StorageFailure): Error {
  if (answer.reason === 'too_many') return new NotStaged(tr`${path} 至少有 ${answer.at_least ?? ITEM_FILES + 1} 个文件，超过单个条目的上限 ${ITEM_FILES} 个，未发布`)
  return new Error(tr`无法读取 ${path}：${answer.reason}`)
}

/** An item's content files, by their path in the site (sorted by its UTF-8 bytes), with their place and fingerprint; and the content's fingerprint. */
type Listing = { files: (Manifest['entries'][number] & { place: Place })[]; fingerprint: Fingerprint }

/**
 * A file is its own one entry; a bundle's entries are its manifest's, every page taken of the same
 * content; with a site directory, the entries under it, by their path in it, and a fingerprint of those alone.
 */
async function listing(storage: PluginStorage, path: LibraryPath, kind: ItemKind, site: ItemSite | null): Promise<Listing> {
  if (kind === 'file') {
    const answer = await storage.content(path)
    if (isFailure(answer)) throw failed(path, answer)
    if (answer.kind !== 'file') throw changing(path)
    return { files: [{ path: posix.basename(path), place: path, fingerprint: answer.fingerprint, size: answer.size }], fingerprint: answer.fingerprint }
  }
  if (site?.kind === 'none') throw new NotStaged(site.why)
  const out: Listing['files'] = []
  let first: Fingerprint | null = null
  let after: string | undefined
  do {
    const answer: ContentAnswer | StorageFailure = await storage.content(path, { manifest: { limit: MANIFEST_PAGE, ...(after === undefined ? {} : { after }) } })
    if (isFailure(answer)) throw failed(path, answer)
    if (answer.kind !== 'dir' || answer.manifest === undefined || (first !== null && answer.fingerprint !== first)) throw changing(path)
    first = answer.fingerprint
    out.push(...answer.manifest.entries.map((e) => ({ ...e, place: `${path}/${e.path}` })))
    after = answer.manifest.more?.after
  } while (after !== undefined)
  if (site === null) return { files: out, fingerprint: first }
  const prefix = `${site.dir.replace(/\/+$/, '')}/`
  const files = out.filter((e) => e.path.startsWith(prefix)).map((e) => ({ ...e, path: e.path.slice(prefix.length) }))
  if (files.length === 0) throw new NotStaged(tr`${path} 中没有 ${site.dir}，未发布`)
  const hash = createHash('sha256')
  for (const f of files) hash.update(`${f.path}\0${f.fingerprint}\n`)
  return { files, fingerprint: hash.digest('hex') as Fingerprint }
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** An item's content copied out: the directory, its files as `identify` and `publish` take them (sorted by the UTF-8 bytes of their paths), and its fingerprint. */
type Staged = { dir: string; files: SiteFile[]; fingerprint: Fingerprint }

/**
 * Copies an item's site to a new directory under `root`, outside the library (a single file keeps
 * its name), runs `body` on it, and removes the directory, also when `body` throws. Each file is read
 * into it and checked against the fingerprint its manifest entry gives; a file that differs changed
 * while it was read, and `body` does not run. A bundle with more files than one item takes is refused,
 * and so is one whose presenting plugin says it is no site.
 */
export async function withStaged<T>(storage: PluginStorage, path: LibraryPath, kind: ItemKind, site: ItemSite | null, root: string, body: (staged: Staged) => Promise<T>): Promise<T> {
  const dir = join(root, randomUUID())
  try {
    await mkdir(dir, { recursive: true })
    const listed = await listing(storage, path, kind, site)
    const files: SiteFile[] = []
    for (const f of listed.files) {
      const abs = join(dir, ...f.path.split('/'))
      await mkdir(dirname(abs), { recursive: true })
      const read = await storage.read(f.place, { to: abs })
      if (isFailure(read)) throw new Error(tr`无法读取 ${f.place}：${read.reason}`)
      if ((await sha256Of(abs)) !== f.fingerprint) throw changing(path)
      files.push({ path: f.path, abs })
    }
    return await body({ dir, files, fingerprint: listed.fingerprint })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The fingerprint storage gives of an item's content, read now, or of its site directory's files: null
 * when nothing can be read there. A bundle with more files than one item takes is refused, and so is one
 * that is no site.
 */
export async function fingerprintOf(storage: PluginStorage, path: LibraryPath, site: ItemSite | null): Promise<Fingerprint | null> {
  if (site !== null) return (await listing(storage, path, 'bundle', site)).fingerprint
  const answer = await storage.content(path)
  if (isFailure(answer) && answer.reason === 'too_many') throw failed(path, answer)
  return isFailure(answer) ? null : answer.fingerprint
}
