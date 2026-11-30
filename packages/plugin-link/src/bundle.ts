// A link as the library holds it: its record read through storage, and every change made the way any
// item changes, through the kernel's put. A link's files are read out to a temporary folder, changed
// there, and the folder is put over the link, so every plugin hears it. A change that only replaces
// the record and adds files loses nothing but the record, which this plugin keeps as a fact first and
// then holds; one that replaces a summary or a snapshot needs a plugin that keeps replaced content (the
// ledger's history copies). A web page's own files (`page/`) are fetched again with every look, so
// replacing them loses nothing either. `node:fs` here touches only the temporary folder.
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { isFailure, type LibraryPath, type PluginContext, type PutResult } from '@pneuma-base/kernel'
import type { Look } from './look.js'
import { PAGE, parseRecord, RECORD, recordText, type LinkRecord } from './model.js'
import { tr } from './tr.js'

/** The record of the link at `path`; null when there is no link there. */
export async function recordAt(ctx: PluginContext, path: LibraryPath): Promise<LinkRecord | null> {
  const read = await ctx.tools.storage.read(posix.join(path, RECORD))
  if (isFailure(read) || read.data === null) return null
  return parseRecord(new TextDecoder().decode(read.data))
}

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

/** Copies the files of the link at `path` into `dir`, each checked against its sha256: their names, or null when it changed while it was read. */
async function readOut(ctx: PluginContext, path: LibraryPath, dir: string): Promise<string[] | null> {
  const answer = await ctx.tools.storage.content(path, { manifest: { limit: 10_000 } })
  if (isFailure(answer) || answer.kind !== 'dir' || answer.manifest?.more != null) return null
  const names: string[] = []
  for (const e of answer.manifest?.entries ?? []) {
    const to = join(dir, e.path)
    await mkdir(dirname(to), { recursive: true })
    const read = await ctx.tools.storage.read(posix.join(path, e.path), { to })
    if (isFailure(read) || sha256(await readFile(to)) !== e.fingerprint) return null
    names.push(e.path)
  }
  return names
}

/** The links this process is changing now without losing more than their record, which is kept: by library and path. */
const changing = new Set<string>()
const keyOf = (ctx: PluginContext, path: LibraryPath) => `${ctx.library.root}\0${path}`

/** Whether the put over `path` is this plugin's change that only replaces the record, already kept. */
export const keptAlready = (ctx: PluginContext, path: LibraryPath) => changing.has(keyOf(ctx, path))

/** A change to a link's files in the temporary folder that holds them: write a file, copy one in; `page`, the web page's own files a look fetched, each in place of the one there. */
export type Change = { write?: { name: string; text: string }[]; copy?: { name: string; from: string }[]; page?: Look['page'] }

/**
 * Puts the link at `path` with `record` and the change: a new link when nothing is there, else the one
 * there with its record replaced and the change made. `note`: what the put changed, for the records.
 */
export async function putLink(ctx: PluginContext, path: LibraryPath, record: LinkRecord, change: Change, note: string, existing: boolean): Promise<PutResult | string> {
  const dir = await mkdtemp(join(tmpdir(), 'pneuma-base-link-'))
  try {
    const out = join(dir, 'link')
    await mkdir(out)
    const names = existing ? await readOut(ctx, path, out) : []
    if (names === null) return tr`${path} 正在被修改，请稍后重试。`
    const old = names.includes(RECORD) ? await readFile(join(out, RECORD), 'utf8') : null
    const replaces = [...(change.write ?? []), ...(change.copy ?? [])].some((c) => names.includes(c.name))
    for (const w of [{ name: RECORD, text: recordText(record) }, ...(change.write ?? [])]) {
      await mkdir(dirname(join(out, w.name)), { recursive: true })
      await writeFile(join(out, w.name), w.text)
    }
    for (const c of change.copy ?? []) {
      await mkdir(dirname(join(out, c.name)), { recursive: true })
      await copyFile(c.from, join(out, c.name))
    }
    // Each of the page's files the look fetched takes the place of the one there; one it could not fetch stays.
    for (const [name, file] of Object.entries(change.page ?? {})) {
      for (const old of names.filter((n) => n.startsWith(`${PAGE}/${name}.`))) await rm(join(out, old), { force: true })
      await mkdir(join(out, PAGE), { recursive: true })
      await writeFile(join(out, PAGE, `${name}.${file.ext}`), file.data)
    }
    const key = keyOf(ctx, path)
    if (old !== null && !replaces) {
      await ctx.tools.storage.records.append([{ kind: 'record.replaced', at: ctx.now, by: ctx.actor.kind === 'owner' ? 'owner' : ctx.actor.name, path, record: parseRecord(old) ?? old }])
      changing.add(key)
    }
    return await ctx.tools.put({ kind: 'place', from: { kind: 'directory', path: out }, to: path, origin: { kind: 'imported', source: record.target, by: null }, note })
  } finally {
    changing.delete(keyOf(ctx, path))
    await rm(dir, { recursive: true, force: true })
  }
}
