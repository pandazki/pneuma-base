// The owner as this machine's pages show them, read from $PNEUMA_BASE_HOME/owner/: a profile that
// cannot be parsed is the default, a name is counted in characters, and a new picture replaces the old
// one only once it is in place.
import { mkdirSync, readdirSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ownerFace, ownerProfile, type MachineContext, type OwnerCall } from '../src/index.js'
import { owner, session, tempDir } from './support.js'

function machine(home: string): OwnerCall {
  const ctx: MachineContext = { library: null, actor: owner, session, now: new Date().toISOString() as MachineContext['now'], home }
  return { ctx, table: new Map(), env: {}, viaGrant: false, confirm: async () => true }
}

const set = (home: string, flags: Record<string, string>) => ownerFace.dispatch(machine(home), 'profile set', { positional: [], flags: Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, [v]])) })

describe('the owner profile', () => {
  it('reads as no name and no picture when profile.json is cut short or is not JSON', async () => {
    const home = tempDir('pb-k-home-')
    mkdirSync(join(home, 'owner'))
    for (const text of ['{"name":"熊', '\u0000\u0001', '']) {
      writeFileSync(join(home, 'owner', 'profile.json'), text)
      expect(await ownerProfile(home)).toEqual({ name: null, avatar: null })
    }
  })

  it('counts a name in characters: one of 40 ending beyond U+FFFF is kept whole, and a longer one written by hand is cut at 40', async () => {
    const home = tempDir('pb-k-home-')
    const forty = `${'名'.repeat(39)}𠀀`
    expect(await set(home, { name: forty })).toMatchObject({ outcome: 'done' })
    expect((await ownerProfile(home)).name).toBe(forty)
    expect(await set(home, { name: `${forty}𠀀` })).toMatchObject({ outcome: 'refused', reason: 'usage' })
    writeFileSync(join(home, 'owner', 'profile.json'), JSON.stringify({ name: '𠀀'.repeat(41) }))
    expect((await ownerProfile(home)).name).toBe('𠀀'.repeat(40))
  })

  it('keeps a new picture in place of the old one, and refuses one over 5 MB by its size, keeping the old', async () => {
    const home = tempDir('pb-k-home-')
    const outside = tempDir('pb-k-out-')
    const picture = (name: string) => {
      writeFileSync(join(outside, name), 'x')
      return join(outside, name)
    }
    expect(await set(home, { avatar: picture('me.png') })).toMatchObject({ outcome: 'done' })
    expect(await set(home, { avatar: picture('me.jpg') })).toMatchObject({ outcome: 'done' })
    expect((await ownerProfile(home)).avatar).toMatchObject({ type: 'image/jpeg' })
    expect(readdirSync(join(home, 'owner')).filter((n) => n.startsWith('avatar.'))).toEqual(['avatar.jpg'])

    const large = picture('large.gif')
    truncateSync(large, 5 * 1024 * 1024 + 1)
    expect(await set(home, { avatar: large })).toMatchObject({ outcome: 'refused', text: '头像不能超过 5 MB。' })
    expect((await ownerProfile(home)).avatar).toMatchObject({ type: 'image/jpeg' })
  })
})
