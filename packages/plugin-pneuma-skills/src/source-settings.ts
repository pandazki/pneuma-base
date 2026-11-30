import { homedir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { defineCommand, formOf, LOCALE, type Action, type OwnerCommand } from '@pneuma-base/kernel'
import { updateSelection } from './preferences.js'
import { listSkillsProjects, resolveSelectableSession } from './source.js'
import { tr } from './tr.js'

type SessionChoice = NonNullable<Awaited<ReturnType<typeof resolveSelectableSession>>>
const created = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'medium' })

export function sessionRow(s: SessionChoice) {
  const context = [s.mode, ...(s.birth === null ? [] : [created.format(s.birth)])].join(' · ')
  const unnamed = s.title === s.mode || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s.title)
  const title = unnamed ? context : s.title
  const note = [unnamed ? '' : context, s.description && s.description !== title ? s.description : ''].filter(Boolean).join(' · ')
  return { kind: 'session' as const, id: s.id, title, note }
}

const kindOptions = [
  { value: 'project', label: tr`项目` }, { value: 'session', label: tr`会话` }, { value: 'future', label: tr`新增会话` },
]
const setSource = defineCommand({
  name: 'pneuma-skills source set', summary: tr`设置本机在此资料库收录的 Pneuma Skills 来源`,
  params: { flags: [
    { name: 'kind', hint: tr`来源类型`, kind: 'value', required: true, options: kindOptions },
    { name: 'enabled', hint: tr`收录`, kind: 'value', required: true, options: [{ value: 'on', label: tr`开启` }, { value: 'off', label: tr`关闭` }] },
    { name: 'id', hint: tr`来源标识`, kind: 'value' },
  ] },
  destructive: false, ownerOnly: true, askable: false, setup: true,
  act: { kind: 'set', name: tr`Pneuma Skills 收录范围` },
  async run({ kind, enabled, id: requested }, ctx) {
    const on = enabled === 'on'
    const save = (change: Parameters<typeof updateSelection>[2]) => updateSelection(ctx.home, ctx.library.config.id, change)
    if (kind === 'future' && !requested) {
      await save({ kind, enabled: on })
      return { outcome: 'done', text: on ? tr`已开启其他新会话的自动收录。` : tr`已关闭其他新会话的自动收录。` }
    }
    if ((kind !== 'project' && kind !== 'session') || !requested) return { outcome: 'refused', reason: 'invalid-source', text: tr`请提供项目或会话的来源标识。新增会话开关无需标识。` }
    // UI calls use file URLs so braces in a project path cannot become form placeholders.
    let id = requested
    if (kind === 'project' && id.startsWith('file:')) {
      try { id = fileURLToPath(id) } catch { return { outcome: 'refused', reason: 'invalid-source', text: tr`项目路径无效。` } }
    }
    if (!on) {
      await save({ kind, id, enabled: false })
      return { outcome: 'done', text: tr`已停止关注此来源。已收录的作品保留在资料库中。` }
    }
    const home = homedir()
    let title: string | undefined
    if (kind === 'project') title = (await listSkillsProjects(home)).find(project => project.id === id)?.title
    else {
      const session = await resolveSelectableSession(home, id)
      if (session) title = sessionRow(session).title
    }
    if (!title) return { outcome: 'refused', reason: 'unknown-source', text: tr`本机的 Pneuma Skills 记录中没有此来源。请刷新来源列表。` }
    await save({ kind, id, enabled: true, title })
    return { outcome: 'done', text: kind === 'project' ? tr`已关注项目「${title}」。已有和新增会话的作品都会收录。` : tr`已选择会话「${title}」，有作品时会收录并跟随更新。` }
  },
})

const dismiss = defineCommand({
  name: 'pneuma-skills source dismiss', summary: tr`关闭首次收录提示`, params: {},
  destructive: false, ownerOnly: true, askable: false, setup: true,
  async run(_, ctx) {
    await updateSelection(ctx.home, ctx.library.config.id, { kind: 'dismiss' })
    return { outcome: 'done', text: tr`可随时在设置中的 Pneuma Skills 选择收录来源。` }
  },
})

export const sourceCommands: OwnerCommand[] = [setSource, dismiss]
export const dismissAction: Action = { ...formOf(dismiss), tone: 'default', label: tr`稍后设置`, confirm: null }

export function sourceToggle(kind: 'project' | 'session' | 'future', id: string | null, on: boolean) {
  const label = kind === 'project' ? on ? tr`停止关注项目` : tr`关注项目`
    : kind === 'session' ? on ? tr`停止单独收录` : tr`收录会话` : on ? tr`关闭自动收录` : tr`开启自动收录`
  const value = kind === 'project' && id ? pathToFileURL(id).href : id ?? false
  const action: Action = { ...formOf(setSource, { fixed: { kind, id: value, enabled: on ? 'off' : 'on' } }), label, tone: 'default', confirm: null }
  return { on, action }
}
