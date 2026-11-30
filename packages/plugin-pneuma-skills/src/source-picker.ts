import { homedir } from 'node:os'
import { basename } from 'node:path'
import { pageOfList, pagingOf, rowsOf, type Block, type Link, type ListItem, type PluginAsk, type PluginContext, type ViewAnswer, type ViewDecl, type ViewRequest } from '@pneuma-base/kernel'
import { readSelection, type Selection } from './preferences.js'
import { listSelectableSessions, listSkillsProjects, selectionSessionLabel, selectionSessionProject } from './source.js'
import { dismissAction, sessionRow, sourceToggle } from './source-settings.js'
import { tr } from './tr.js'

export const SOURCES: ViewDecl = {
  id: 'pneuma-skills.sources', title: 'Pneuma Skills', ownerOnly: true, with: 'settings', nav: true, icon: 'layers',
  filters: [{ name: 'q', label: tr`搜索项目或会话`, default: '', as: 'search' }],
}
const link = (params: Record<string, string> = {}): Link => ({ view: SOURCES.id, params, target: 'main' })

export async function setupAsk(ctx: PluginContext): Promise<PluginAsk[]> {
  if (ctx.actor.kind !== 'owner' || (await readSelection(ctx.home, ctx.library.config.id)).configured) return []
  const title = tr`选择要收录的项目或会话`
  return [{ key: 'skills-source-setup', about: null, name: { text: 'Pneuma Skills', icon: 'layers' }, open: { label: title, link: link() },
    text: title, why: tr`尚未开启收录。可为此资料库选择本机的 Pneuma Skills 作品。`, actions: [dismissAction] }]
}

type SourceRow = { kind: 'project' | 'session'; id: string; title: string; note: string; covered?: boolean }

function selectedRows(selection: Selection): SourceRow[] {
  return [
    ...selection.projects.map((id): SourceRow => ({ kind: 'project', id, title: selection.projectTitles[id] ?? basename(id), note: id })),
    ...selection.sessions.map((id): SourceRow => ({ kind: 'session', id, title: selection.sessionTitles[id] ?? selectionSessionLabel(id),
      note: selectionSessionProject(id) ?? tr`独立会话` })),
  ]
}

function listBlock(rows: SourceRow[], selection: Selection, req: ViewRequest, empty: string): Block {
  const selectedProjects = new Set(selection.projects)
  const selectedSessions = new Set(selection.sessions)
  const query = req.params.q?.trim().toLocaleLowerCase()
  const matches = query ? rows.filter(row => (row.title + ' ' + row.note).toLocaleLowerCase().includes(query)) : rows
  const size = rowsOf(req)
  const page = pageOfList(matches, req.params, size)
  if (!page.rows.length && !req.params.after) return { kind: 'empty', title: query ? tr`没有匹配的来源` : empty, hint: null }
  const items: ListItem[] = page.rows.map(row => {
    const project = row.kind === 'project'
    const on = (project ? selectedProjects : selectedSessions).has(row.id)
    return { cell: { text: row.title, icon: project ? 'folder' : 'message-square-plus',
      ...(project ? { link: link({ project: row.id }) } : {}),
      ...(row.covered ? { tag: { text: tr`随项目收录`, tone: 'good' } } : {}) }, note: row.note, actions: [],
      ...(!row.covered || on ? { toggle: sourceToggle(row.kind, row.id, on) } : {}) }
  })
  return { kind: 'list', items, page: pagingOf({ view: SOURCES.id, params: req.params, rows: size, shown: items.length, next: page.next, total: matches.length }) }
}

export async function sourcePicker(req: ViewRequest, ctx: PluginContext): Promise<ViewAnswer> {
  const selection = await readSelection(ctx.home, ctx.library.config.id)
  const home = homedir()
  const { project, group } = req.params
  if (project) {
    const found = (await listSkillsProjects(home)).find(p => p.id === project)
    if (!found) return { title: tr`项目不可用`, subtitle: project, blocks: [{ kind: 'list', items: [{ cell: { text: tr`管理已选来源`, link: link({ group: 'selected' }) }, note: null, actions: [] }] }] }
    const followed = selection.projects.includes(project)
    const sessions = await listSelectableSessions(home, project)
    const rows = sessions.map((s): SourceRow => ({ ...sessionRow(s), covered: followed }))
    return { title: found.title, subtitle: null, trail: [{ label: SOURCES.title, link: link() }, { label: found.title, link: link({ project }) }],
      blocks: [{ kind: 'list', items: [{ cell: { text: tr`关注整个项目`, icon: 'folder' }, note: tr`收录此项目已有和新增会话中的作品。`, actions: [], toggle: sourceToggle('project', project, followed) }] },
        listBlock(rows, selection, req, tr`此项目暂无可选会话`)] }
  }
  const key = group === 'quick' || group === 'selected' ? group : 'projects'
  const tabs = [{ key: 'projects', label: tr`项目`, link: link() }, { key: 'quick', label: tr`独立会话`, link: link({ group: 'quick' }) },
    { key: 'selected', label: tr`已选来源`, link: link({ group: 'selected' }) }]
  const notes = {
    projects: tr`关注项目可收录其中已有和新增会话的作品。打开项目可单独选择会话。`,
    quick: tr`仅收录选中会话的作品，并跟随后续修改。`,
    selected: tr`停止关注后，已收录的作品保留在资料库中。`,
  }
  let list: Block
  try {
    const rows: SourceRow[] = key === 'selected' ? selectedRows(selection) : key === 'quick'
      ? (await listSelectableSessions(home, null)).map(sessionRow)
      : (await listSkillsProjects(home)).map(p => ({ ...p, kind: 'project', note: p.id }))
    const empty = key === 'selected' ? tr`尚未选择来源` : key === 'quick' ? tr`暂无独立会话` : tr`暂无已登记的项目`
    list = listBlock(rows, selection, req, empty)
  } catch (error) {
    list = { kind: 'empty', title: tr`无法读取本机的 Pneuma Skills 来源`, hint: error instanceof Error ? error.message : String(error) }
  }
  return { title: SOURCES.title, subtitle: tr`此资料库在本机的收录范围`, blocks: [
    { kind: 'list', items: [{ cell: { text: tr`自动收录其他新会话`, icon: 'refresh-cw' }, note: tr`开启后收录本机此后新建会话的作品，包括未关注项目和独立会话。历史会话需单独选择。`,
      actions: [], toggle: sourceToggle('future', null, selection.futureSince !== null) }] },
    { kind: 'view-tabs', label: tr`收录来源`, selected: key, tabs },
    { kind: 'text', tone: 'neutral', text: notes[key] }, list,
  ] }
}
