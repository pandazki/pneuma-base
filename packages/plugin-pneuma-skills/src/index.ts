import { fileURLToPath } from 'node:url'
import { CONTRACT, type Plugin } from '@pneuma-base/kernel'
import { collectionAsks } from './collect.js'
import { followMove, NAME } from './ingest.js'
import { presentation } from './presentation.js'
import { SOURCES, setupAsk, sourcePicker } from './source-picker.js'
import { sourceCommands } from './source-settings.js'
import { tr } from './tr.js'
export { watchSkillsLibrary } from './collect.js'

export const pneumaSkills: Plugin = {
  contract: CONTRACT, name: NAME, title: 'Pneuma Skills',
  summary: tr`按选择收录本机 Pneuma Skills 的作品和来源`,
  cognition: { title: 'Pneuma Skills', text: tr`## Pneuma Skills：会话作品

此资料库已启用**Pneuma Skills**插件。所有者在设置中选择要收录的项目或会话，也可开启新增会话的自动收录。条目记录模式和会话来源，可从来源继续原会话。` },
  statements: [], ownerCommands: sourceCommands,
  async onAsks(ctx) { return [...await setupAsk(ctx), ...await collectionAsks(ctx)] },
  storage: [{ dir: 'projects', kind: 'body' }, { dir: 'bindings', kind: 'body' }, { dir: 'places', kind: 'body' }],
  async onPut(req, ctx) {
    if (req.kind === 'move' && req.now.kind === 'bundle') await followMove(ctx, req.from, req.path)
    return null
  },
  async onArchive(req, ctx) {
    if (req.moved) await followMove(ctx, req.from, req.to)
    return null
  },
  ...presentation,
  ui: fileURLToPath(new URL('../ui/', import.meta.url)),
  views: [...presentation.views, SOURCES],
  onView: (req, ctx) => req.view === SOURCES.id ? sourcePicker(req, ctx) : presentation.onView(req, ctx),
}
