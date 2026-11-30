import { machinePluginSetting, pluginName } from '@pneuma-base/kernel'

export type Selection = {
  configured: boolean
  projects: string[]
  sessions: string[]
  projectTitles: Record<string, string>
  sessionTitles: Record<string, string>
  futureSince: string | null
}
export type SelectionChange =
  | { kind: 'project' | 'session'; id: string; enabled: boolean; title?: string }
  | { kind: 'future'; enabled: boolean }
  | { kind: 'dismiss' }

const empty = (): Selection => ({ configured: false, projects: [], sessions: [], projectTitles: {}, sessionTitles: {}, futureSince: null })

export const selectionSetting = (home: string, libraryId: string) => machinePluginSetting(home, pluginName('pneuma-skills'), libraryId)

function decode(data: unknown): Selection {
  if (data === null) return empty()
  const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(s => typeof s === 'string')
  if (!data || typeof data !== 'object' || !('projects' in data) || !strings(data.projects) ||
      !('sessions' in data) || !strings(data.sessions) || !('futureSince' in data) ||
      !(data.futureSince === null || (typeof data.futureSince === 'string' && Number.isFinite(Date.parse(data.futureSince))))) {
    throw new Error('Invalid Pneuma Skills collection preferences')
  }
  const titles = (value: unknown): Record<string, string> => value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).filter((s): s is [string, string] => typeof s[1] === 'string')) : {}
  return {
    configured: true, projects: data.projects, sessions: data.sessions, futureSince: data.futureSince,
    projectTitles: titles('projectTitles' in data && data.projectTitles), sessionTitles: titles('sessionTitles' in data && data.sessionTitles),
  }
}

export async function readSelection(home: string, libraryId: string): Promise<Selection> {
  return decode(await selectionSetting(home, libraryId).read())
}

export async function updateSelection(home: string, libraryId: string, change: SelectionChange): Promise<Selection> {
  return selectionSetting(home, libraryId).update(current => {
    const selection = decode(current)
    selection.configured = true
    if (change.kind === 'future') {
      selection.futureSince = change.enabled ? selection.futureSince ?? new Date().toISOString() : null
    } else if (change.kind !== 'dismiss') {
      const field = change.kind === 'project' ? 'projects' : 'sessions'
      const ids = new Set(selection[field])
      if (change.enabled) ids.add(change.id)
      else ids.delete(change.id)
      selection[field] = [...ids]
      const titles = change.kind === 'project' ? selection.projectTitles : selection.sessionTitles
      if (change.enabled && change.title) titles[change.id] = change.title
      if (!change.enabled) delete titles[change.id]
    }
    return selection
  })
}
