// A put holds the places it changes from before the write until every plugin's onPut is done, so
// whoever looks meanwhile sees them held, not as items nobody registered or items gone; once the put
// is over, nothing is held. (This replaces the kernel's own marks of puts in progress.)
import { describe, expect, it } from 'vitest'
import { agentFace, isDescribed, type Looked } from '../src/index.js'
import { storageOf } from '../src/storage.js'
import { fixture, plugin } from './support.js'

const imported = { kind: 'imported', source: null, by: null } as const

describe('a put holds what it changes while its plugins run', () => {
  it('marks the place held during onPut, and not after, also when a plugin fails', async () => {
    let during: Looked | null = null
    const f = await fixture([
      plugin('watcher', {
        contract: 2,
        onPut: async (req, ctx) => {
          during = await ctx.tools.storage.look([{ place: req.path, token: 'v0;stale' }])
          return null
        },
      }),
    ])
    await agentFace.put({ kind: 'place', from: { kind: 'stdin', content: Buffer.from('a') }, to: 'a.md', origin: imported }, f.ctx)
    expect(during).not.toBeNull()
    expect((during as unknown as Looked).held).toEqual(['a.md'])
    const [after] = await storageOf(f.root).glance(['a.md'])
    expect(after && isDescribed(after) && after.held).toBeFalsy()

    const g = await fixture([plugin('broken', { contract: 2, onPut: async () => Promise.reject(new Error('no')) })])
    await agentFace.put({ kind: 'place', from: { kind: 'stdin', content: Buffer.from('a') }, to: 'a.md', origin: imported }, g.ctx)
    const held = await storageOf(g.root).hold(['a.md'], 1000)
    expect('hold' in held, 'a plugin failed').toBe(true)
  })
})
