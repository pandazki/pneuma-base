// The owner as the pages of this machine show them: a name in place of 我 and a picture in place of
// the line avatar. It is the person at this machine, so it is kept under $PNEUMA_BASE_HOME/owner/ and
// travels with no library; agents still read 所有者.
import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { alone, writeAtomic } from './machine-files.js'
import { tr } from './tr.js'

/** `avatar`: the picture's file under the owner's folder and a version that changes with it, for the page's address. */
export type OwnerProfile = { name: string | null; avatar: { file: string; type: string; version: string } | null }

/** The pictures a page draws as they are, by extension; a vector picture is not taken, being able to carry script. */
const PICTURES: Readonly<Record<string, string>> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const AVATAR_BYTES = 5 * 1024 * 1024
export const OWNER_NAME_MAX = 40

/** A name's characters as people count them, code points, so a character beyond U+FFFF is never cut in two. */
export const characters = (text: string): string[] => Array.from(text)

const folder = (home: string) => join(home, 'owner')
const profileFile = (home: string) => join(folder(home), 'profile.json')

/** The newest picture: a replaced one is only removed once its successor is in place. */
async function avatarOf(home: string): Promise<OwnerProfile['avatar']> {
  const names = await readdir(folder(home)).catch(() => [] as string[])
  let newest: { avatar: NonNullable<OwnerProfile['avatar']>; at: number } | null = null
  for (const name of names) {
    const type = PICTURES[extname(name).toLowerCase()]
    if (!name.startsWith('avatar.') || type === undefined) continue
    const s = await stat(join(folder(home), name)).catch(() => null)
    if (s?.isFile() && (newest === null || s.mtimeMs > newest.at)) newest = { avatar: { file: join(folder(home), name), type, version: `${Math.round(s.mtimeMs)}-${s.size}` }, at: s.mtimeMs }
  }
  return newest?.avatar ?? null
}

/** The owner as this machine's pages show them; a profile that cannot be read or parsed is the default, so no page fails on it. */
export async function ownerProfile(home: string): Promise<OwnerProfile> {
  const data: unknown = await readFile(profileFile(home), 'utf8').then(JSON.parse).catch(() => null)
  const name = typeof data === 'object' && data !== null && 'name' in data && typeof data.name === 'string' && data.name.trim() !== '' ? characters(data.name.trim()).slice(0, OWNER_NAME_MAX).join('') : null
  return { name, avatar: await avatarOf(home) }
}

/** Names the owner, or with null goes back to 我. */
export async function setOwnerName(home: string, name: string | null): Promise<void> {
  const dir = folder(home)
  await alone(join(dir, 'profile.lock'), () => writeAtomic(profileFile(home), JSON.stringify({ name }) + '\n', dir))
}

/** Keeps a copy of a picture of this machine as the owner's, or with null goes back to the line avatar. */
export async function setOwnerAvatar(home: string, picture: string | null): Promise<void> {
  const dir = folder(home)
  const ext = picture === null ? null : extname(picture).toLowerCase()
  if (ext !== null && PICTURES[ext] === undefined) throw new Error(tr`头像须为 PNG、JPEG、GIF 或 WebP 图片。`)
  const bytes = picture === null ? null : await pictureBytes(picture)
  await alone(join(dir, 'profile.lock'), async () => {
    // The new picture first: a write that fails leaves the old one.
    if (bytes !== null) await writeAtomic(join(dir, `avatar${ext}`), bytes, dir)
    for (const name of await readdir(dir).catch(() => [] as string[])) if (name.startsWith('avatar.') && name !== `avatar${ext}`) await rm(join(dir, name), { force: true })
  })
}

/** A picture's bytes, read only once its size is known to be within the limit. */
async function pictureBytes(picture: string): Promise<Buffer> {
  const s = await stat(picture)
  if (!s.isFile()) throw new Error(tr`头像须为 PNG、JPEG、GIF 或 WebP 图片。`)
  if (s.size > AVATAR_BYTES) throw new Error(tr`头像不能超过 5 MB。`)
  return readFile(picture)
}
