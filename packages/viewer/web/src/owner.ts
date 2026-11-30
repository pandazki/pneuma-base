// The owner as this machine's pages show them (设置 › 名称和头像): a name in place of 我 and a picture in
// place of the line avatar. The state brings it; every mark and every cell that names the owner reads it.
import { useSyncExternalStore } from 'react'

/** `avatar`: the picture's address, or null for the line avatar. */
export type Owner = { name: string | null; avatar: string | null }

let owner: Owner = { name: null, avatar: null }
const listeners = new Set<() => void>()

/** The owner as the state says them; the picture by its address, which changes with it. */
export function knowOwner(next: Owner): void {
  if (next.name === owner.name && next.avatar === owner.avatar) return
  owner = next
  for (const listen of listeners) listen()
}

const subscribe = (listen: () => void) => {
  listeners.add(listen)
  return () => listeners.delete(listen)
}

export const useOwner = (): Owner => useSyncExternalStore(subscribe, () => owner)
