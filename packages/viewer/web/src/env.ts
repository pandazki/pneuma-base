// What blocks can do besides showing themselves, given by the shell around them.
import type { Action, Link } from '@pneuma-base/kernel'
import { createContext, useContext } from 'react'

/** What an action came to: the tone and the line the notice showed. */
export type Done = { tone: 'good' | 'warn' | 'bad'; text: string }

/**
 * What a block can do besides showing itself: follow a link, start an action, set a parameter of the
 * view it is in, and know what the panel shows. `values` fills an action's inputs before the person
 * sees them, as a plugin's own page asks; with `filled` they are the person's answer, typed in place,
 * and the action runs without its dialog unless it asks to be confirmed; `confirmed`: the person confirmed
 * it where it was chosen (a menu's second click), so nothing asks again. `newTab` opens a panel link
 * in a tab of its own, as ⌘-click and a middle click ask. `onAction` comes to what the action
 * answered, or null when the person cancelled its dialog.
 */
export type BlockEnv = {
  /** An optional counterpart identifies the same content in the opposite pane. */
  onLink(link: Link, newTab?: boolean, counterpart?: Link | null): void
  onAction(action: Action, values?: Record<string, string>, filled?: boolean, confirmed?: boolean): Promise<Done | null>
  onParam(name: string, value: string): void
  /** Turns a long list to the page `link` names, in place of the one shown: in the main panel, or in the panel's front tab. */
  onPage(link: Link): void
  selected(link: Link | null): boolean
  /** Shows a file of the library in the main panel, in place of its page; the page's back comes back to it. */
  preview(path: string): void
  /** The file shown in the main panel in place of its page, if one is. */
  previewing: string | null
  /** Changes whenever the library changed, so blocks that load on their own load again. */
  tick: number
  /** How a table of files shows them here: a list, or icons; the panel always lists. */
  look: 'list' | 'icons'
  /** Where the blocks stand: the main area's page, or a panel (the item panel, the menu bar's). */
  where: 'page' | 'panel'
  /** The library's folder on the server's machine, for a path to copy; null when unknown. */
  root: string | null
  /** The row a link followed from outside the page named (`Link.over.row`), and when: a list shows it as the open one until a row of its own is chosen after. */
  landed?: { key: string; at: number } | null
}

export const BlockEnvContext = createContext<BlockEnv | null>(null)

export function useEnv(): BlockEnv {
  const env = useContext(BlockEnvContext)
  if (!env) throw new Error('blocks rendered outside BlockEnvContext')
  return env
}
