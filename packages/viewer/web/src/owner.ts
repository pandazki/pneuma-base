// The person at this machine as its pages show them (设置 › 名称和头像): a name in place of 我 and a picture
// in place of the line avatar. The state brings it; every mark and every cell that names this person, by
// their key, reads it.
import type { ActorId } from '@pneuma-base/kernel'
import { useSyncExternalStore } from 'react'

/** `id`: the person's key (`ActorId`); `avatar`: the picture's address, or null for the line avatar. */
export type Owner = { id: ActorId | null; name: string | null; avatar: string | null }

let owner: Owner = { id: null, name: null, avatar: null }
const listeners = new Set<() => void>()

/** The owner as the state says them; the picture by its address, which changes with it. */
export function knowOwner(next: Owner): void {
  if (next.id === owner.id && next.name === owner.name && next.avatar === owner.avatar) return
  owner = next
  for (const listen of listeners) listen()
}

const subscribe = (listen: () => void) => {
  listeners.add(listen)
  return () => listeners.delete(listen)
}

export const useOwner = (): Owner => useSyncExternalStore(subscribe, () => owner)

/** Whether a mark of the owner is the person at this machine: theirs, or one drawn before marks had keys. */
export const isMe = (me: Owner, id: ActorId | undefined) => id === undefined || me.id === null || id === me.id
