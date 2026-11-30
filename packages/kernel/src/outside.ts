// A put's source outside the library: a file or a directory on this machine that is no library's, read
// here only for what storage cannot say of it (its kind, its size, a file's sha256 when a replacement
// must be decided). Nothing here reads or writes a library's folder or record area: that is storage's.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Fingerprint } from '@pneuma-base/sdk'
import { canonical } from './paths.js'

/** The size of the regular file at `path`; null when there is none. */
export async function outsideFile(path: string): Promise<{ path: string; size: number } | null> {
  const s = await stat(path).catch(() => null)
  return s?.isFile() ? { path: resolve(path), size: s.size } : null
}

/** The real path of the directory at `path`; null when there is none. */
export async function outsideDir(path: string): Promise<string | null> {
  const dir = canonical(resolve(path))
  return (await stat(dir).catch(() => null))?.isDirectory() ? dir : null
}

/** The sha256 of a file outside the library. */
export async function hashOutside(path: string): Promise<Fingerprint> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex') as Fingerprint
}

/**
 * A regular file outside the library, as the page reads one an item points at: its size, a state that
 * changes when it does, and a reader of ranges; null when there is none.
 */
export async function outsideReader(path: string): Promise<{ size: number; token: string; read(offset: number, length: number): Promise<Uint8Array | null> } | null> {
  const s = await stat(path).catch(() => null)
  if (!s?.isFile()) return null
  const read = async (offset: number, length: number) => {
    const handle = await open(path, 'r').catch(() => null)
    if (handle === null) return null
    try {
      const buffer = new Uint8Array(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      return buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  }
  return { size: s.size, token: `${s.size}:${s.mtimeMs}`, read }
}
