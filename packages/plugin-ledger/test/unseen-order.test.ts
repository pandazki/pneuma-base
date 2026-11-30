// 未读 from the facts alone, in whatever order sync brings them: the same facts give the same rows.
import { ME } from '@pneuma-base/kernel'
import { describe, expect, it } from 'vitest'
import type { ActorRow } from '../src/model.js'
import { codex, enter, f, folded, id } from './support.js'

const owner = { kind: 'owner' as const, name: 'owner', grant: null }

describe('未读 with facts out of order', () => {
  it('an open synced in before the item it names counts once the item comes, in one batch or two', async () => {
    const facts = [f(2, { kind: 'opened', items: [id('i1')] }, { actor: owner, scene: 'me' }), f(1, enter('i1', 'a.md', 'a', { kind: 'made', basis: { items: [], outside: [] } }), { actor: codex })]
    for (const batch of [1, 2]) expect((await folded(facts, batch)).item('i1')?.fresh?.opened).toEqual([ME])
  })

  it('a check synced in late does not move the watermark back', async () => {
    const rows = await folded([f(4, { kind: 'checked' }, { actor: owner, scene: 'me' }), f(1, { kind: 'checked' }, { actor: owner, scene: 'me' })], 1)
    expect(rows.all<ActorRow>('actors').get(ME)?.checked).toBe('2026-11-25T00:00:04.000Z')
  })

  it('an item the watcher saw first is 未读 once the agent says it made it', async () => {
    const rows = await folded([
      { ...f(1, enter('i1', 'a.md', 'a', { kind: 'adopted' })), actor: owner, how: 'observed' },
      f(2, enter('i1', 'a.md', 'a', { kind: 'made', basis: { items: [], outside: [] } }), { actor: codex }),
    ])
    expect(rows.item('i1')?.fresh).toEqual({ at: '2026-11-25T00:00:02.000Z', opened: [] })
  })
})
