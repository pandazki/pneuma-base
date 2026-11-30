import { CONTRACT, type Plugin } from '@pneuma-base/kernel'
import { collectionAsks } from './collect.js'
import { followMove, NAME } from './ingest.js'
import { presentation } from './presentation.js'
import { tr } from './tr.js'
export { watchSkillsLibrary } from './collect.js'

export const pneumaSkills: Plugin = {
  contract: CONTRACT, name: NAME, title: 'Pneuma Skills',
  summary: tr`自动收录本机 Pneuma Skills 的作品和来源`,
  cognition: { title: 'Pneuma Skills', text: tr`## Pneuma Skills：会话作品

此资料库已启用**Pneuma Skills**插件。打开资料库时，会自动保存本机 Pneuma Skills 会话中的作品。条目记录模式和会话来源，可从来源继续原会话。` },
  statements: [], ownerCommands: [],
  onAsks: collectionAsks,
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
}
