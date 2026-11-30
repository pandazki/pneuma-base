import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'

export const sha256 = (data: string) => createHash('sha256').update(data).digest('hex')
export const safeName = (name: string) => name.length > 0 && !name.startsWith('.') && !name.includes('/') && !name.includes('\\') &&
  Array.from(name).every(c => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)
export const missing = (error: unknown) => error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {}
}
export function field(data: Record<string, unknown>, name: string): string | undefined {
  const value = data[name]
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 4096) : undefined
}
export async function jsonFile(path: string, maxBytes: number): Promise<unknown> {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.size > maxBytes) return undefined
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    try { return JSON.parse(await file.readFile('utf8')) } finally { await file.close() }
  } catch (error) {
    if (missing(error)) return undefined
    throw error
  }
}

// A draft manifest or an optional piece of session context may be mid-write. Its bytes
// remain part of the work; the next change can supply its title or other metadata.
export async function optionalJson(path: string, maxBytes: number) {
  try { return await jsonFile(path, maxBytes) } catch (error) { if (error instanceof SyntaxError) return undefined; throw error }
}

export async function canonical(path: string): Promise<string | undefined> {
  try { return await realpath(path) } catch (error) { if (missing(error)) return undefined; throw error }
}

export const internalModes = new Set(['evolve', 'project-evolve', 'project-tidy', 'project-onboard'])
